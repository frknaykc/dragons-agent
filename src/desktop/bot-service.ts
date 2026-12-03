import { randomUUID } from "node:crypto";
import { lstat, mkdir, open, rename, rm } from "node:fs/promises";
import { join } from "node:path";
import { redactStoredText } from "../runtime-redaction.js";
import { DEFAULT_MAX_PROJECT_SKILL_FILE_BYTES, DEFAULT_MAX_SKILL_BODY_CHARS, isSafeSkillId, readProjectSkill, readSkill, type SkillReference } from "../skills.js";
import type { DragonsRuntime, RuntimeSession } from "../runtime.js";
import type { SessionStore } from "../session-store.js";

export type DesktopBot = {
  id: string;
  name: string;
  description: string;
  /** Local presentation icon only; never a URL, path or runtime instruction. */
  avatar?: "bot" | "code" | "research" | "write" | "spark";
  category: "Coding" | "Research" | "Personal" | "Custom";
  provider: string;
  model: string;
  instructions: string;
  skills: { id: string; scope: "USER" | "PROJECT" }[];
  createdAt: string;
  updatedAt: string;
};
export type DesktopBotInput = Omit<DesktopBot, "id" | "createdAt" | "updatedAt">;
const ID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const MAX_BYTES = 512_000;
const MAX_BOTS = 32;

function text(value: unknown, limit: number, empty = false): value is string {
  if (typeof value !== "string" || value.length > limit || (!empty && !value.trim()) || /[\u0000-\u0008\u000b-\u001f\u007f]/.test(value)) return false;
  return redactStoredText(value) === value && !value.includes("[REDACTED]");
}

export function validDesktopBotInput(input: unknown): input is DesktopBotInput {
  if (!input || typeof input !== "object" || Array.isArray(input)) return false;
  const value = input as Record<string, unknown>;
  return Object.keys(value).filter((key) => key !== "avatar").sort().join(",") === "category,description,instructions,model,name,provider,skills"
    && (!Object.hasOwn(value, "avatar") || (typeof value.avatar === "string" && ["bot", "code", "research", "write", "spark"].includes(value.avatar)))
    && text(value.name, 80) && !/[\r\n]/.test(value.name)
    && text(value.description, 500, true) && text(value.instructions, 8_000, true)
    && typeof value.category === "string" && ["Coding", "Research", "Personal", "Custom"].includes(value.category)
    && text(value.provider, 63) && /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,62}$/.test(value.provider)
    && text(value.model, 256) && !/[\r\n]/.test(value.model)
    && Array.isArray(value.skills) && value.skills.length <= 8
    && value.skills.every((skill: unknown) => {
      if (!skill || typeof skill !== "object" || Array.isArray(skill)) return false;
      const item = skill as Record<string, unknown>;
      return Object.keys(item).sort().join(",") === "id,scope" && typeof item.id === "string" && isSafeSkillId(item.id)
        && (item.scope === "USER" || item.scope === "PROJECT");
    }) && new Set(value.skills.map((skill: { id: string; scope: string }) => `${skill.scope}:${skill.id}`)).size === value.skills.length;
}

function validRecord(value: unknown): value is DesktopBot {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const { id, createdAt, updatedAt, ...input } = value as Record<string, unknown>;
  return typeof id === "string" && ID.test(id)
    && typeof createdAt === "string" && Number.isFinite(Date.parse(createdAt))
    && typeof updatedAt === "string" && Number.isFinite(Date.parse(updatedAt)) && validDesktopBotInput(input);
}

/** Host-owned profile storage. READ never creates files; exclusive mutations fail closed. */
export function createDesktopBotService(options: {
  directory: string;
  workingDirectory: string;
  skillsDirectory: string;
  sessions: SessionStore;
  runtime: DragonsRuntime;
  recordStart?: (id: string, name: string, sessionId: string, at: string) => Promise<void>;
}) {
  let closed = false;
  let pending: Promise<unknown> = Promise.resolve();
  const assertOpen = () => { if (closed) throw new Error("Bot service closed."); };
  async function directory(create: boolean) {
    assertOpen();
    if (create) await mkdir(options.directory, { recursive: true, mode: 0o700 });
    try {
      const info = await lstat(options.directory);
      if (!info.isDirectory() || info.isSymbolicLink()) throw new Error("Unsafe bot directory.");
      return true;
    } catch (error) { if (!create && (error as NodeJS.ErrnoException).code === "ENOENT") return false; throw error; }
  }
  async function list(): Promise<DesktopBot[]> {
    if (!await directory(false)) return [];
    const path = join(options.directory, "bots.json");
    let handle;
    try {
      const named = await lstat(path);
      if (!named.isFile() || named.isSymbolicLink() || named.nlink !== 1 || named.size > MAX_BYTES) throw new Error("Unsafe bot data.");
      handle = await open(path, "r");
      const info = await handle.stat();
      if (info.dev !== named.dev || info.ino !== named.ino || info.nlink !== 1 || info.size > MAX_BYTES) throw new Error("Bot data changed.");
      const bytes = Buffer.alloc(MAX_BYTES + 1);
      let length = 0;
      while (length < bytes.length) {
        const read = await handle.read(bytes, length, bytes.length - length, length);
        if (!read.bytesRead) break;
        length += read.bytesRead;
      }
      if (length > MAX_BYTES) throw new Error("Bot data too large.");
      const value = JSON.parse(bytes.toString("utf8", 0, length)) as unknown;
      if (!Array.isArray(value) || value.length > MAX_BOTS || !value.every(validRecord)
        || new Set(value.map((item) => item.id)).size !== value.length) throw new Error("Invalid bot data.");
      assertOpen();
      return value;
    } catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return []; throw error; }
    finally { await handle?.close(); }
  }
  async function mutate<T>(operation: (bots: DesktopBot[]) => T): Promise<T> {
    await directory(true);
    const lockPath = join(options.directory, ".bots.lock");
    try { await lstat(lockPath); throw new Error("Bot storage is busy."); }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
    const lock = await open(lockPath, "wx", 0o600);
    const identity = await lock.stat();
    const temp = join(options.directory, `.${randomUUID()}.tmp`);
    try {
      const bots = await list();
      assertOpen();
      const result = operation(bots);
      const content = JSON.stringify(bots);
      if (Buffer.byteLength(content) > MAX_BYTES) throw new Error("Bot storage limit reached.");
      const file = await open(temp, "wx", 0o600);
      try { await file.writeFile(content); await file.sync(); } finally { await file.close(); }
      assertOpen();
      await rename(temp, join(options.directory, "bots.json"));
      return result;
    } finally {
      await rm(temp, { force: true });
      await lock.close();
      const current = await lstat(lockPath).catch(() => undefined);
      if (current && !current.isSymbolicLink() && current.dev === identity.dev && current.ino === identity.ino) await rm(lockPath);
    }
  }
  function queued<T>(operation: () => Promise<T>): Promise<T> {
    assertOpen();
    const result = pending.then(() => { assertOpen(); return operation(); });
    pending = result.catch(() => undefined);
    return result;
  }
  return {
    list,
    save(input: DesktopBotInput, id?: string): Promise<DesktopBot> {
      if (!validDesktopBotInput(input) || (id !== undefined && !ID.test(id))) return Promise.reject(new Error("Invalid bot definition."));
      // Copy before awaiting: the caller cannot mutate validated input during admission.
      const copy = structuredClone(input);
      return queued(() => mutate((bots) => {
        const index = id === undefined ? -1 : bots.findIndex((bot) => bot.id === id);
        if (id !== undefined && index === -1) throw new Error("Bot not found.");
        if (index === -1 && bots.length >= MAX_BOTS) throw new Error("Bot limit reached.");
        if (!options.runtime.providers().some((provider) => provider.id === copy.provider)) throw new Error("Bot provider unavailable.");
        const now = new Date().toISOString();
        const bot = { ...copy, id: id ?? randomUUID(), createdAt: bots[index]?.createdAt ?? now, updatedAt: now };
        if (index === -1) bots.push(bot); else bots[index] = bot;
        return bot;
      }));
    },
    remove(id: string): Promise<boolean> {
      if (!ID.test(id)) return Promise.reject(new Error("Invalid bot ID."));
      return queued(() => mutate((bots) => {
        const index = bots.findIndex((bot) => bot.id === id);
        if (index < 0) return false;
        bots.splice(index, 1); return true;
      }));
    },
    start(id: string): Promise<{ session: RuntimeSession; bot: DesktopBot }> {
      if (!ID.test(id)) return Promise.reject(new Error("Invalid bot ID."));
      return queued(async () => {
        const bot = (await list()).find((item) => item.id === id);
        if (!bot) throw new Error("Bot not found.");
        const skills: SkillReference[] = [];
        for (const reference of bot.skills) {
          const skill = reference.scope === "PROJECT" ? await readProjectSkill(options.workingDirectory, reference.id)
            : await readSkill(options.skillsDirectory, reference.id, {
              maximumFileBytes: DEFAULT_MAX_PROJECT_SKILL_FILE_BYTES, maximumBodyCharacters: DEFAULT_MAX_SKILL_BODY_CHARS,
            });
          skills.push({ id: skill.id, scope: skill.scope, digest: skill.digest, order: skills.length + 1 });
        }
        assertOpen();
        if (!options.sessions.mutate) throw new Error("Atomic session store required.");
        const session = await options.runtime.createSession({ provider: bot.provider, model: bot.model });
        try {
          assertOpen();
          await options.sessions.mutate(session.id, (record) => {
            assertOpen();
            if (record.workingDirectory !== options.workingDirectory || record.messages.length || record.continuation) throw new Error("Invalid new bot session.");
            return { ...record, skills };
          });
          assertOpen();
          const resumed = await options.runtime.resumeSession(session.id);
          assertOpen();
          try { await options.recordStart?.(bot.id, bot.name, resumed.id, new Date().toISOString()); } catch { /* Best effort after successful resume. */ }
          return { session: resumed, bot };
        } catch (error) { await options.sessions.delete(session.id); throw error; }
      });
    },
    async close() { closed = true; await pending; },
  };
}
