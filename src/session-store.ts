import { commitProjectAssignment, forgetProjectAssignment, serializeSession, sessionProjectLabel } from "./session-project-memberships.js";
import { constants } from "node:fs";
import { lstat, open, opendir, realpath } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { chmod, mkdir, readFile, readdir, rename, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { compactContextText } from "./context-budget.js";
import { isSkillReference, type SkillReference } from "./skills.js";
import { isSkillLearningSessionCommit, type SkillLearningSessionCommit } from "./skill-learning-session.js";
import { createLearningSessionOwner, type LearningSessionOwner } from "./session-learning-owner.js";
import { createSnapshotSessionOwner, type SnapshotSessionOwner } from "./session-snapshot-owner.js";
import { validateSessionSnapshotHistory, type SessionSnapshotHistory } from "./session-snapshot-contracts.js";
import { validateSessionMessageMetadata, validateSessionTitleProvenance, type SessionMessageMetadata, type SessionTitleProvenance } from "./chat-presentation-contracts.js";
import { isDragonsPlan, type DragonsPlan } from "./plan.js";
import { joinPlatformPath } from "./platform-path.js";
import { DEFAULT_PROVIDER_IDS, type ProviderId } from "./provider/registry.js";

export type SessionProvider = ProviderId;

export type SessionMessage = SessionMessageMetadata & {
  role: "user" | "assistant";
  content: string;
  createdAt: string;
};

export type SessionToolObservation = { name: string; output: string; ok: boolean; createdAt: string };
export type SessionSearchSnapshot = { sessions: DragonsSession[]; limited: boolean };

export type SessionContinuation = {
  responseId: string;
  providerState?: Record<string, unknown>;
};

export type SessionOrganization = {
  pinned?: boolean;
  color?: "default" | "red" | "orange" | "green" | "blue" | "violet";
  icon?: "chat" | "code" | "book" | "star" | "folder";
  /** An organizational label, not a workspace switch or authority grant. */
  project?: { name: string; folder: string } | null;
};

export function isSessionOrganization(value: unknown): value is SessionOrganization {
  if (!isRecord(value) || Object.keys(value).some((key) => !["pinned", "color", "icon", "project"].includes(key))) return false;
  if (value.pinned !== undefined && typeof value.pinned !== "boolean") return false;
  if (value.color !== undefined && !["default", "red", "orange", "green", "blue", "violet"].includes(value.color as string)) return false;
  if (value.icon !== undefined && !["chat", "code", "book", "star", "folder"].includes(value.icon as string)) return false;
  if (value.project !== undefined && value.project !== null) {
    const project = value.project;
    if (!isRecord(project) || Object.keys(project).sort().join(",") !== "folder,name"
      || typeof project.name !== "string" || !project.name.trim() || project.name !== project.name.trim() || project.name.length > 64 || /[\p{C}]/u.test(project.name)
      || typeof project.folder !== "string" || project.folder.length > 512 || /[\\:\p{C}]/u.test(project.folder)
      || (project.folder !== "" && project.folder.split("/").some((part) => !part || part.startsWith(".")))) return false;
  }
  return !containsProviderCredentials(value);
}

export type DragonsSession = {
  version: 1;
  id: string;
  createdAt: string;
  updatedAt: string;
  workingDirectory: string;
  provider: SessionProvider;
  model: string;
  messages: SessionMessage[];
  /** Presentation metadata only; never included in model instructions or authorization. */
  desktop?: { title: string; tags: string[]; organization?: SessionOrganization; titleProvenance?: SessionTitleProvenance };
  continuation?: SessionContinuation;
  /** Browser disclosure discarded opaque provider state; only this identity may recover from messages. */
  browserReadRecovery?: { provider: SessionProvider; model: string };
  /** App-owned bounded observations; never tool arguments or provider state. */
  toolHistory?: SessionToolObservation[];
  /** Skill activation intent only; bodies are never persisted with the transcript. */
  skills?: SkillReference[];
  /** Inert optional commit envelope; validation alone never authenticates a learning receipt. */
  skillLearning?: SkillLearningSessionCommit;
  /** Inert copied history, never continuation, learning proof or active messages. */
  snapshotHistory?: SessionSnapshotHistory;
  /** Bounded app-owned task state, never provider continuation or transcript content. */
  plan?: DragonsPlan;
};

export type DragonsSessionDirectoryOptions = {
  platform?: NodeJS.Platform;
  homeDirectory?: string;
  xdgConfigHome?: string;
  appData?: string;
};

export type SessionStoreOptions = {
  now?: () => Date;
  createId?: () => string;
  trackProjectMembership?: boolean;
  /** Session files fail closed unless their provider is registered for this process. */
  providerIds?: readonly ProviderId[];
};

export type SessionStore = {
  create(metadata: Pick<DragonsSession, "workingDirectory" | "provider" | "model">): Promise<DragonsSession>;
  load(id: string): Promise<DragonsSession | undefined>;
  save(session: DragonsSession): Promise<void>;
  /** Atomically read, validate, and replace one session while holding its durable exclusive lock. */
  mutate?(id: string, operation: (session: DragonsSession) => DragonsSession | Promise<DragonsSession>, projectAssignment?: boolean): Promise<DragonsSession | undefined>;
  /** Exclusive foreground execution lease; independent of short session mutations. */
  acquireExecution?(id: string): Promise<() => Promise<void>>;
  list(): Promise<DragonsSession[]>;
  /** Non-mutating bounded scan, restricted to this store and canonical workspace. */
  searchSnapshot?(workspace: string, signal?: AbortSignal): Promise<SessionSearchSnapshot>;
  /** Execution/completion- and mutation-guarded; absent is success, invalid/busy/I/O failure is false. */
  delete(id: string): Promise<boolean>;
  /** Scoped, execution/mutation-locked deletion for explicit Desktop management. */
  removeOwned?(id: string, workspace: string): Promise<boolean>;
};

/** Keeps the newest transcript entries and labels structural compaction honestly. */
export function compactSessionMessages(messages: readonly SessionMessage[], maxCharacters: number): SessionMessage[] {
  if (!Number.isSafeInteger(maxCharacters) || maxCharacters < 1) throw new Error("Session context budget must be a positive integer.");
  let remaining = maxCharacters;
  const retained: SessionMessage[] = [];
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index]!;
    if (remaining <= 0) break;
    const content = compactContextText(message.content, remaining);
    retained.unshift({ ...message, content });
    remaining -= content.length;
  }
  if (retained.length === messages.length) return retained;
  const reference = retained[0] ?? messages[messages.length - 1]!;
  return [{ role: "assistant", createdAt: reference.createdAt, content: "[Earlier conversation compacted; retained recent messages below.]" }, ...retained];
}

const SESSION_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** One identity for authorization, lock names and paths, including case-insensitive volumes. */
export function isSessionId(value: unknown): value is string {
  return typeof value === "string" && value.length === 36 && SESSION_ID_PATTERN.test(value);
}
const FORBIDDEN_PROVIDER_STATE_KEY = /(?:api[_-]?key|private[_-]?key|(?:access|refresh|id)?[_-]?token|authorization|credentials?|password|secret|cookie|bearer)/i;
const CREDENTIAL_VALUE_PATTERN = /(?:\b(?:sk-[a-z0-9_-]{12,}|AIza[a-z0-9_-]{12,}|gh[pousr]_[a-z0-9_-]{12,}|github_pat_[a-z0-9_-]{12,}|eyJ[a-z0-9_-]{8,}\.[a-z0-9_-]{8,}\.[a-z0-9_-]{8,})\b|-----BEGIN(?: [A-Z0-9]+)* PRIVATE KEY-----|\bbearer\s+[a-z0-9._~+\/-]{8,}|\b(?:api[_ -]?key|(?:access|refresh|id)?[_ -]?token|authorization|credentials?|password|secret|cookie)\s*(?:=|:)\s*["']?[a-z0-9._~+\/-]{8,}|[?&](?:api[_-]?key|(?:access|refresh|id)?[_-]?token|authorization|credentials?|password|secret|cookie)=[^&\s]{8,})/i;

export function getDragonsSessionDirectory(options: DragonsSessionDirectoryOptions = {}): string {
  const platform = options.platform ?? process.platform;
  const homeDirectory = options.homeDirectory ?? process.env.HOME ?? process.env.USERPROFILE;
  if (!homeDirectory) throw new Error("Unable to determine a home directory for Dragons sessions.");
  if (platform === "darwin") return joinPlatformPath(platform, homeDirectory, "Library", "Application Support", "Dragons Agent", "sessions");
  if (platform === "win32") return joinPlatformPath(platform, options.appData ?? process.env.APPDATA ?? homeDirectory, "Dragons Agent", "sessions");
  return joinPlatformPath(platform, options.xdgConfigHome ?? process.env.XDG_CONFIG_HOME ?? joinPlatformPath(platform, homeDirectory, ".config"), "dragons-agent", "sessions");
}

function sessionPath(directory: string, id: string): string {
  if (!isSessionId(id)) throw new Error("Invalid Dragons session ID.");
  return join(directory, `${id}.json`);
}

function sessionLockPath(directory: string, id: string, purpose: "mutation" | "execution" | "completion"): string {
  if (!isSessionId(id)) throw new Error("Invalid Dragons session ID.");
  return join(directory, `.${id}${purpose === "execution" ? ".execution" : purpose === "completion" ? ".learning-completion" : ""}.lock`);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

async function acquireSessionLock(directory: string, id: string, purpose: "mutation" | "execution" = "mutation"): Promise<() => Promise<void>> {
  const path = sessionLockPath(directory, id, purpose);
  await mkdir(directory, { recursive: true, mode: 0o700 });
  await chmod(directory, 0o700);
  const token = randomUUID();
  try {
    await writeFile(path, JSON.stringify({ version: 1, pid: process.pid, token }), { encoding: "utf8", mode: 0o600, flag: "wx" });
  } catch {
    // Reclaiming a stale path needs a compare-and-delete primitive Node does not expose.
    // Fail closed instead of risking deletion of a newly acquired cross-process claim.
    throw new Error("Dragons session is busy.");
  }
  return async () => {
    try {
      const lock = JSON.parse(await readFile(path, "utf8")) as unknown;
      if (isRecord(lock) && lock.token === token) await rm(path, { force: true });
    } catch { /* A lost or replaced lock must not remove another owner's claim. */ }
  };
}

async function acquireSessionExecution(directory: string, id: string): Promise<() => Promise<void>> {
  const release = await acquireSessionLock(directory, id, "execution");
  try {
    await lstat(sessionLockPath(directory, id, "completion"));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return release;
    await release(); throw error;
  }
  await release();
  throw new Error("Dragons session is busy finalizing learning.");
}

function containsProviderCredentials(value: unknown): boolean {
  if (typeof value === "string") return CREDENTIAL_VALUE_PATTERN.test(value);
  if (Array.isArray(value)) return value.some(containsProviderCredentials);
  if (!isRecord(value)) return false;
  return Object.entries(value).some(([key, nested]) => (
    FORBIDDEN_PROVIDER_STATE_KEY.test(key) || containsProviderCredentials(nested)
  ));
}

function isSessionMessage(value: unknown): value is SessionMessage {
  if (!isRecord(value) || (value.role !== "user" && value.role !== "assistant")
    || typeof value.content !== "string" || typeof value.createdAt !== "string") return false;
  try {
    validateSessionMessageMetadata({
      ...(Object.hasOwn(value, "id") ? { id: value.id } : {}),
      ...(Object.hasOwn(value, "timeProvenance") ? { timeProvenance: value.timeProvenance } : {}),
    }, value.role, value.createdAt);
    return true;
  } catch { return false; }
}

function parseSession(value: unknown, providers: ReadonlySet<SessionProvider>): DragonsSession | undefined {
  if (!isRecord(value)
    || value.version !== 1
    || !isSessionId(value.id)
    || typeof value.createdAt !== "string"
    || typeof value.updatedAt !== "string"
    || typeof value.workingDirectory !== "string"
    || !providers.has(value.provider as SessionProvider)
    || typeof value.model !== "string"
    || !Array.isArray(value.messages)
    || !value.messages.every(isSessionMessage)) return undefined;

  const messageIds = value.messages.flatMap((message) => message.id === undefined ? [] : [message.id]);
  if (new Set(messageIds).size !== messageIds.length) return undefined;

  if (value.toolHistory !== undefined && (!Array.isArray(value.toolHistory) || value.toolHistory.length > 100
    || !value.toolHistory.every((item) => isRecord(item) && typeof item.name === "string" && item.name.length <= 128
      && typeof item.output === "string" && item.output.length <= 2000 && typeof item.ok === "boolean" && typeof item.createdAt === "string"))) return undefined;
  const continuation = value.continuation;
  const recovery = value.browserReadRecovery;
  if (recovery !== undefined && (continuation !== undefined || !isRecord(recovery)
    || Object.keys(recovery).length !== 2 || recovery.provider !== value.provider || recovery.model !== value.model)) return undefined;
  if (continuation !== undefined) {
    if (!isRecord(continuation)
      || typeof continuation.responseId !== "string"
      || !continuation.responseId
      || continuation.responseId.length > 512
      || containsProviderCredentials(continuation.responseId)) return undefined;
    if (continuation.providerState !== undefined && (!isRecord(continuation.providerState) || containsProviderCredentials(continuation.providerState))) {
      return undefined;
    }
  }
  if (value.skills !== undefined && (!Array.isArray(value.skills) || !value.skills.every(isSkillReference))) return undefined;
  if (value.skillLearning !== undefined && !isSkillLearningSessionCommit(value.skillLearning, value.id)) return undefined;
  if (Object.hasOwn(value, "snapshotHistory")) {
    try { validateSessionSnapshotHistory(value.snapshotHistory); } catch { return undefined; }
  }
  if (value.plan !== undefined && !isDragonsPlan(value.plan)) return undefined;
  if (value.desktop !== undefined) {
    const metadata = value.desktop;
    if (!isRecord(metadata) || Object.keys(metadata).some((key) => !["tags", "title", "organization", "titleProvenance"].includes(key))
      || (metadata.organization !== undefined && !isSessionOrganization(metadata.organization))
      || typeof metadata.title !== "string" || metadata.title.length > 100 || /[\p{C}]/u.test(metadata.title)
      || !Array.isArray(metadata.tags) || metadata.tags.length > 8
      || !metadata.tags.every((tag) => typeof tag === "string" && /^[\p{L}\p{N}_-]{1,24}$/u.test(tag))
      || containsProviderCredentials(metadata)) return undefined;
    if (Object.hasOwn(metadata, "titleProvenance")) {
      try { validateSessionTitleProvenance(metadata.titleProvenance); } catch { return undefined; }
    }
  }

  if (Object.hasOwn(value,"projectMembership")) { const { projectMembership: _diskOnly, ...body } = value; return body as DragonsSession; }
  return value as DragonsSession;
}

/** Project metadata only. A caller reading an old file must bind its id to its filename.
 * Never dereference the saved working directory or folder when projecting membership. */
export function savedProjectMembership(value: unknown, id: string, providers: ReadonlySet<SessionProvider>) {
  const session = parseSession(value, providers);
  const project = session?.desktop?.organization?.project;
  return session?.id === id && project ? { workspace: session.workingDirectory, project } : undefined;
}

async function writeSession(filePath: string, session: DragonsSession, track = false, previousProject = false): Promise<void> {
  const directory = dirname(filePath);
  await mkdir(directory, { recursive: true, mode: 0o700 });
  await chmod(directory, 0o700);
  const temporaryPath = `${filePath}.${randomUUID()}.tmp`;
  try {
    await writeFile(temporaryPath, serializeSession(directory, session), { encoding: "utf8", mode: 0o600, flag: "wx" });
    await chmod(temporaryPath, 0o600);
    const label = track ? sessionProjectLabel(directory,session) : null;
    const commit = () => rename(temporaryPath,filePath);
    if (label) await commitProjectAssignment(directory,session.id,label,commit);
    else { await commit(); if (previousProject) await forgetProjectAssignment(directory,session.id).catch(() => {}); }
  } finally {
    await rm(temporaryPath, { force: true });
  }
}

const learningOwners = new WeakMap<SessionStore, LearningSessionOwner>();
const snapshotOwners = new WeakMap<SessionStore, SnapshotSessionOwner>();
const prefixLeases = new WeakMap<SessionStore, (id: string) => Promise<() => Promise<void>>>();
/** Host-only prefix publication fence; never available for wrapper/custom stores. */
export function prefixSessionLease(store: SessionStore) { return prefixLeases.get(store); }
/** Exact built-in identity; source inspection must not acquire learning/execution leases. */
export function snapshotSessionOwner(store: SessionStore): SnapshotSessionOwner | undefined { return snapshotOwners.get(store); }
/** Exact built-in store identity only; wrappers/custom stores never acquire this capability. */
export function learningSessionOwner(store: SessionStore): LearningSessionOwner | undefined { return learningOwners.get(store); }

export function createSessionStore(directory: string, options: SessionStoreOptions = {}): SessionStore {
  const now = options.now ?? (() => new Date());
  const createId = options.createId ?? randomUUID;
  const providers = new Set<SessionProvider>(options.providerIds ?? DEFAULT_PROVIDER_IDS);

  async function deleteSession(id: string, owner?: { workspace: string }): Promise<boolean> {
    const path = sessionPath(directory, id); // Validate before any filesystem operation.
    try { await lstat(directory); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      if (owner !== undefined) throw new Error("Session unavailable.");
      return true; // Preserve idempotent deletion without creating an absent store/lock.
    }
    // One lock order for every deletion entrypoint. Never call another deletion
    // method while holding these locks, or bypass the learning completion fence.
    const releaseExecution = await acquireSessionExecution(directory, id);
    try {
      const releaseMutation = await acquireSessionLock(directory, id);
      try {
        if (owner !== undefined) {
          const current = await store.load(id);
          if (!current || current.workingDirectory !== owner.workspace) throw new Error("Session unavailable.");
        }
        await rm(path, { force: owner === undefined });
        // Deletion already committed; an unbound catalog slot cannot expose a project.
        await forgetProjectAssignment(directory,id).catch(() => {});
        return true;
      } finally { await releaseMutation(); }
    } finally { await releaseExecution(); }
  }

  const store: SessionStore = {
    async create(metadata): Promise<DragonsSession> {
      const timestamp = now().toISOString();
      const session: DragonsSession = {
        version: 1,
        id: createId(),
        createdAt: timestamp,
        updatedAt: timestamp,
        workingDirectory: metadata.workingDirectory,
        provider: metadata.provider,
        model: metadata.model,
        messages: [],
      };
      if (!parseSession(session, providers)) throw new Error("Unable to create a valid Dragons session.");
      await writeSession(sessionPath(directory, session.id), session);
      return session;
    },

    async load(id): Promise<DragonsSession | undefined> {
      let filePath: string;
      try {
        filePath = sessionPath(directory, id);
      } catch {
        return undefined;
      }
      try {
        const session = parseSession(JSON.parse(await readFile(filePath, "utf8")) as unknown, providers);
        return session?.id === id ? session : undefined;
      } catch {
        return undefined;
      }
    },

    async save(session): Promise<void> {
      if (!parseSession(session, providers)) throw new Error("Refusing to save an invalid or credential-bearing Dragons session.");
      await writeSession(sessionPath(directory, session.id), session, options.trackProjectMembership);
    },

    acquireExecution(id) {
      return acquireSessionExecution(directory, id);
    },

    async mutate(id, operation, projectAssignment = false): Promise<DragonsSession | undefined> {
      const release = await acquireSessionLock(directory, id);
      try {
        const current = await this.load(id);
        if (!current) return undefined;
        const next = await operation(structuredClone(current));
        if (next.id !== id || !parseSession(next, providers)) throw new Error("Refusing to save an invalid or credential-bearing Dragons session.");
        const track = options.trackProjectMembership && (projectAssignment || sessionProjectLabel(directory,current) !== sessionProjectLabel(directory,next));
        await writeSession(sessionPath(directory, id), next, track, !!current.desktop?.organization?.project && !next.desktop?.organization?.project);
        return structuredClone(next);
      } finally {
        await release();
      }
    },

    async searchSnapshot(workspace, signal): Promise<SessionSearchSnapshot> {
      const sessions: DragonsSession[] = [];
      signal?.throwIfAborted();
      const scope = await realpath(workspace);
      let scanned = 0;
      let bytes = 0;
      let limited = false;
      signal?.throwIfAborted();
      let directoryHandle;
      try { directoryHandle = await opendir(directory); }
      catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") return { sessions, limited };
        throw new Error("Session search is unavailable.");
      }
      for await (const entry of directoryHandle) {
        signal?.throwIfAborted();
        if (++scanned > 1000) { limited = true; break; }
        if (!entry.isFile() || !entry.name.endsWith(".json") || !isSessionId(entry.name.slice(0, -5))) continue;
        let handle;
        try {
          handle = await open(join(directory, entry.name), constants.O_RDONLY | constants.O_NOFOLLOW);
          const stat = await handle.stat();
          if (!stat.isFile() || stat.size > 1_048_576) { limited = true; continue; }
          if (bytes + stat.size > 8_388_608) { limited = true; break; }
          // Fixed buffer also bounds concurrent file growth.
          const buffer = Buffer.alloc(stat.size + 1);
          const read = await handle.read(buffer, 0, buffer.length, 0);
          bytes += read.bytesRead;
          if (read.bytesRead !== stat.size) { limited = true; continue; }
          const session = parseSession(JSON.parse(buffer.subarray(0, read.bytesRead).toString("utf8")), providers);
          if (!session || session.id !== entry.name.slice(0, -5) || await realpath(session.workingDirectory) !== scope) continue;
          sessions.push(session);
        } catch { /* Invalid, deleted, symlinked, or inaccessible records are excluded. */ }
        finally { await handle?.close(); }
      }
      signal?.throwIfAborted();
      return { sessions, limited };
    },

    async list(): Promise<DragonsSession[]> {
      let entries;
      try {
        entries = await readdir(directory, { withFileTypes: true });
      } catch (error: unknown) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
        throw new Error("Unable to list Dragons sessions.");
      }
      const sessions = await Promise.all(entries
        .filter((entry) => entry.isFile() && entry.name.endsWith(".json"))
        .map(async (entry) => this.load(entry.name.slice(0, -".json".length))));
      return sessions
        .filter((session): session is DragonsSession => Boolean(session))
        .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt));
    },

    async removeOwned(id, workspace): Promise<boolean> {
      return deleteSession(id, { workspace });
    },

    async delete(id): Promise<boolean> {
      try {
        return await deleteSession(id);
      } catch {
        return false;
      }
    },
  };
  learningOwners.set(store, createLearningSessionOwner(directory, value => parseSession(value, providers),
    id => acquireSessionLock(directory, id), id => sessionPath(directory, id), id => acquireSessionExecution(directory, id),
    id => sessionLockPath(directory, id, "completion")));
  snapshotOwners.set(store, createSnapshotSessionOwner(directory, value => parseSession(value, providers), id => sessionPath(directory, id)));
  prefixLeases.set(store, async id => {
    const execution = await acquireSessionExecution(directory, id);
    try {
      const mutation = await acquireSessionLock(directory, id);
      return async () => { try { await mutation(); } finally { await execution(); } };
    } catch (error) { await execution(); throw error; }
  });
  return store;
}
