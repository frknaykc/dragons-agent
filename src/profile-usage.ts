import { createHash, randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { lstat, mkdir, open, realpath, rename, unlink } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import type { DragonsSession } from "./session-store.js";
import { redactStoredText } from "./runtime-redaction.js";
import { StoreMutationBusyError, withStoreMutationLock } from "./store-mutation-lock.js";

/** Only normalized, explicitly reported totals. Response IDs live for this run only. */
export function collectResponseUsage() {
  const seen = new Set<string>();
  let sum: number | null = null;
  return {
    observe(id: string, total?: number) {
      if (seen.has(id)) return;
      seen.add(id);
      if (count(total) && Number.isSafeInteger((sum ?? 0) + total)) sum = (sum ?? 0) + total;
    },
    total: () => sum,
  };
}
export const count = (n: unknown): n is number => typeof n === "number" && Number.isSafeInteger(n) && n >= 0;
export const iso = (s: unknown): s is string => typeof s === "string" && s.length === 24 && Number.isFinite(Date.parse(s)) && new Date(s).toISOString() === s;
export const digest = (...values: string[]) => createHash("sha256").update(JSON.stringify(values)).digest("hex");
export const alias = (kind: string, key: string) => `${kind} · ${key.slice(0, 12).toUpperCase()}`;
export function safeName(s: unknown): s is string {
  return typeof s === "string" && !/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}/i.test(s) && /^[\p{L}\p{N}][\p{L}\p{N} ._+()-]{0,63}$/u.test(s) && redactStoredText(s) === s;
}
export type UsageEvent = { id: string; at: string; session: string } & (
  | { kind: "run"; model: string; project: string | null; tokens: number | null; used: number; maximum: number }
  | { kind: "bot"; bot: string }
);
export type UsageRun = { key: string; at: string; sessionId: string; provider: string; model: string; workspace: string;
  project?: { folder: string; name: string } | null; tokens: number | null; used: number; maximum: number };
export function contextSize(session: DragonsSession) {
  return session.messages.reduce((sum, m) => sum + m.content.length, 0) + (session.continuation ? JSON.stringify(session.continuation).length : 0);
}
export function measuredRun(key: string, session: DragonsSession, tokens: number | null, maximum: number): UsageRun {
  return { key, at: session.updatedAt, sessionId: session.id, provider: session.provider, model: session.model, workspace: session.workingDirectory,
    project: session.desktop?.organization?.project, tokens, used: contextSize(session), maximum };
}
const hex = (s: unknown) => typeof s === "string" && /^[0-9a-f]{64}$/.test(s);
export const displayLabel = (s: unknown): s is string => typeof s === "string" && s.length <= 144 && s.split(" · ").every(safeName);
const BYTES = 2 * 1024 * 1024;
const LIMIT = 3072;
const fileName = "usage-statistics-v1.json";
function invalid(): never { throw new Error("Invalid profile usage metadata."); }
function validEvent(e: UsageEvent) {
  if (!e || !iso(e.at) || !hex(e.id) || !hex(e.session)) return false;
  if (e.kind === "bot") return displayLabel(e.bot) && Object.keys(e).length === 5;
  return e.kind === "run" && displayLabel(e.model) && (e.project === null || displayLabel(e.project)) && (e.tokens === null || count(e.tokens))
    && count(e.used) && count(e.maximum) && e.maximum > 0 && Object.keys(e).length === 9;
}
const missing = (error: unknown) => (error as NodeJS.ErrnoException)?.code === "ENOENT";
/** Reject linked ancestors before even testing a leaf. Never enumerate the profile's parent. */
export async function checkedDirectory(directory: string): Promise<boolean> {
  if (resolve(directory) !== directory) invalid();
  const parent = dirname(directory);
  if (directory !== parent && !await checkedDirectory(parent)) return false;
  try {
    const stat = await lstat(directory); if (!stat.isDirectory() || stat.isSymbolicLink()) invalid(); return true;
  } catch (error) { if (missing(error)) return false; throw error; }
}
// The cutoff is a replay barrier: after eviction older events can never re-enter.
type Ledger = { version: 1; cutoff: string | null; events: UsageEvent[] };
const order = (e: UsageEvent) => `${e.at}:${e.id}`;
export function createProfileUsage(directory: string) {
  const path = join(directory, fileName);
  const key = (kind: string, ...parts: string[]) => digest(directory, kind, ...parts);
  const sessionKey = (id: string) => key("session", id);
  async function read(): Promise<Ledger> {
    const empty: Ledger = { version: 1, cutoff: null, events: [] };
    if (!await checkedDirectory(directory)) return empty;
    const named = await lstat(path).catch(e => { if (missing(e)) return null; throw e; });
    if (!named) return empty;
    if (!named.isFile() || named.nlink !== 1 || named.size > BYTES) invalid();
    const file = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
    try {
      const stat = await file.stat(); if (stat.dev !== named.dev || stat.ino !== named.ino || stat.nlink !== 1 || stat.size !== named.size) invalid();
      const buf = Buffer.alloc(stat.size + 1); let offset = 0;
      while (offset < buf.length) { const { bytesRead } = await file.read(buf, offset, buf.length - offset, offset); if (!bytesRead) break; offset += bytesRead; }
      if (offset !== named.size || await realpath(directory) !== directory) invalid();
      const after = await file.stat();
      if (after.size !== stat.size || after.mtimeMs !== stat.mtimeMs || after.nlink !== 1) invalid();
      const ledger: Ledger = JSON.parse(buf.toString("utf8", 0, offset));
      if (!ledger || Object.keys(ledger).length !== 3 || ledger.version !== 1 || !(ledger.cutoff === null || (typeof ledger.cutoff === "string" && iso(ledger.cutoff.slice(0,24)) && /^:[0-9a-f]{64}$/.test(ledger.cutoff.slice(24))))
        || !Array.isArray(ledger.events) || ledger.events.length > LIMIT || !ledger.events.every(validEvent)
        || new Set(ledger.events.map(e => e.id)).size !== ledger.events.length) invalid();
      return ledger;
    } finally { await file.close(); }
  }
  async function append(event: UsageEvent) {
    if (!validEvent(event)) invalid();
    if (!await checkedDirectory(directory)) await mkdir(directory, { recursive: true, mode: 0o700 });
    if (!await checkedDirectory(directory)) invalid();
    for (let attempt = 0; ; attempt++) {
      try {
        await withStoreMutationLock(directory, ".usage-statistics.lock", async () => {
          const ledger = await read();
          if ((ledger.cutoff && order(event) <= ledger.cutoff) || ledger.events.some(e => e.id === event.id)) return;
          ledger.events.push(event);
          let bytes = JSON.stringify(ledger);
          if (ledger.events.length > LIMIT || Buffer.byteLength(bytes) > BYTES) {
            ledger.events.sort((a, b) => order(a) < order(b) ? -1 : 1);
            do {
              ledger.cutoff = order(ledger.events.shift()!);
              bytes = JSON.stringify(ledger);
            } while (ledger.events.length > LIMIT || Buffer.byteLength(bytes) > BYTES);
          }
          const temp = join(directory, `.usage-${randomUUID()}.tmp`);
          const file = await open(temp, "wx", 0o600);
          try {
            try { await file.writeFile(bytes); await file.sync(); } finally { await file.close(); }
            if (await realpath(directory) !== directory) invalid();
            await rename(temp, path);
          } finally { await unlink(temp).catch(e => { if (!missing(e)) throw e; }); }
        }); return;
      } catch (error) { if (!(error instanceof StoreMutationBusyError) || attempt >= 8) throw error; await delay(10 + attempt * 5); }
    }
  }
  const projectLabel = (workspace: string, project: { name: string; folder: string }) =>
    alias(safeName(project.name) ? project.name : "Project", key("project", workspace, project.folder));
  return { read, sessionKey, projectLabel,
    async recordRun(r: UsageRun) {
      const project = r.project ? projectLabel(r.workspace, r.project) : null;
      const model = safeName(r.provider) && safeName(r.model) ? `${r.provider} · ${r.model}` : alias("Model", key("model", r.provider, r.model));
      await append({ kind: "run", at: r.at, id: key("run", r.sessionId, r.key), session: sessionKey(r.sessionId), model, project, tokens: r.tokens, used: r.used, maximum: r.maximum });
    },
    async recordBot(id: string, name: string, sessionId: string, at: string) {
      await append({ kind: "bot", at, id: key("bot-start", sessionId), session: sessionKey(sessionId), bot: alias(safeName(name) ? name : "Bot", key("bot", id)) });
    },
  };
}
export type ProfileUsage = ReturnType<typeof createProfileUsage>;
