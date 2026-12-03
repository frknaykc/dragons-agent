import { createHash, randomUUID } from "node:crypto";
import { constants, type Stats } from "node:fs";
import { lstat, mkdir, open, opendir, rename, unlink } from "node:fs/promises";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { withStoreMutationLock } from "./store-mutation-lock.js";
import { SkillLearningContractError, validateSkillLearningRequest, type SkillLearningErrorCode, type SkillLearningStoreState, type SkillLearningSuggestion, type SkillLearningTarget } from "./skill-learning-contracts.js";

export const DAY = 86_400_000;
export function learningFail(code: SkillLearningErrorCode): never { throw new SkillLearningContractError(code); }
export const sha256 = (value: string | Buffer): string => createHash("sha256").update(value).digest("hex");
export const targetKey = (t: SkillLearningTarget): string => JSON.stringify([t.scope, t.workspace, t.id, t.digest]);
export const suggestionKey = (s: SkillLearningSuggestion): string => JSON.stringify([targetKey(s.target), s.kind, s.reason, s.other && targetKey(s.other)]);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const HEX = /^[a-f0-9]{64}$/;
const pin = { generation: "00000000-0000-4000-8000-000000000001", snapshot: "00000000-0000-4000-8000-000000000001" };
export type LearningControl = { version: 1; revision: string; enabled: boolean; epoch: string; workspaceSalt: string };
export type LearningEvidence = {
  version: 2; revision: string; workspaceSaltId: string; lastCommittedAt: string | null;
  observations: { commitId: string; committedAt: string; target: SkillLearningTarget }[];
  dedupe: { commitId: string; committedAt: string }[];
  dismissals: { suggestion: SkillLearningSuggestion; dismissedAt: string; expiresAt: string }[];
};
function exact(value: unknown, keys: string[]): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value) || Object.keys(value).sort().join(",") !== keys.sort().join(",")) learningFail("CORRUPT_STATE");
  return value as Record<string, unknown>;
}
function token(value: unknown, regex: RegExp, length: number): string {
  if (typeof value !== "string" || value.length !== length || !regex.test(value)) learningFail("CORRUPT_STATE");
  return value;
}
export function learningTimestamp(value: unknown): string {
  const text = token(value, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/, 24);
  if (!Number.isFinite(Date.parse(text)) || new Date(text).toISOString() !== text) learningFail("CORRUPT_STATE");
  return text;
}
export function learningTarget(value: unknown): SkillLearningTarget {
  return learningSuggestion({ target: value, kind: "maintenance", reason: "no_observation", other: null }).target;
}
export function learningSuggestion(value: unknown): SkillLearningSuggestion {
  try {
    const request = validateSkillLearningRequest({ action: "dismiss", expected: pin, confirmed: true, suggestion: value });
    if (request.action !== "dismiss") return learningFail("CORRUPT_STATE");
    return request.suggestion;
  } catch { return learningFail("CORRUPT_STATE"); }
}
export function parseLearningControl(value: unknown): LearningControl {
  const data = exact(value, ["version", "revision", "enabled", "epoch", "workspaceSalt"]);
  if (data.version !== 1 || typeof data.enabled !== "boolean") learningFail("CORRUPT_STATE");
  return { version: 1, revision: token(data.revision, UUID, 36), enabled: data.enabled, epoch: token(data.epoch, UUID, 36), workspaceSalt: token(data.workspaceSalt, HEX, 64) };
}
function array<T>(value: unknown, maximum: number, parse: (v: unknown) => T): T[] {
  if (!Array.isArray(value) || value.length > maximum) learningFail("CORRUPT_STATE");
  return value.map(parse);
}
export function parseLearningEvidence(value: unknown): LearningEvidence {
  const data = exact(value, ["version", "revision", "workspaceSaltId", "lastCommittedAt", "observations", "dedupe", "dismissals"]);
  if (data.version !== 2) learningFail("CORRUPT_STATE");
  const lastCommittedAt = data.lastCommittedAt === null ? null : learningTimestamp(data.lastCommittedAt);
  const commit = (v: unknown) => {
    const d = exact(v, ["commitId", "committedAt"]);
    const committedAt = learningTimestamp(d.committedAt);
    if (lastCommittedAt === null || committedAt > lastCommittedAt) learningFail("CORRUPT_STATE");
    return { commitId: token(d.commitId, UUID, 36), committedAt };
  };
  const observations = array(data.observations, 4096, v => {
    const d = exact(v, ["commitId", "committedAt", "target"]);
    return { ...commit({ commitId: d.commitId, committedAt: d.committedAt }), target: learningTarget(d.target) };
  });
  const dedupe = array(data.dedupe, 1024, commit);
  const dismissals = array(data.dismissals, 256, v => {
    const d = exact(v, ["suggestion", "dismissedAt", "expiresAt"]);
    const dismissedAt = learningTimestamp(d.dismissedAt); const expiresAt = learningTimestamp(d.expiresAt);
    if (Date.parse(expiresAt) - Date.parse(dismissedAt) !== 180 * DAY) learningFail("CORRUPT_STATE");
    return { suggestion: learningSuggestion(d.suggestion), dismissedAt, expiresAt };
  });
  if (new Set(observations.map(o => `${o.commitId}:${targetKey(o.target)}`)).size !== observations.length
    || new Set(observations.map(o => targetKey(o.target))).size > 256
    || new Set(dedupe.map(d => d.commitId)).size !== dedupe.length
    || new Set(dismissals.map(d => suggestionKey(d.suggestion))).size !== dismissals.length) learningFail("CORRUPT_STATE");
  const times = new Map<string, string>(); const counts = new Map<string, number>();
  for (const o of observations) {
    if (times.has(o.commitId) && times.get(o.commitId) !== o.committedAt) learningFail("CORRUPT_STATE");
    times.set(o.commitId, o.committedAt); counts.set(o.commitId, (counts.get(o.commitId) ?? 0) + 1);
    if (counts.get(o.commitId)! > 128) learningFail("CORRUPT_STATE");
  }
  for (const d of dedupe) if (times.get(d.commitId) !== d.committedAt) learningFail("CORRUPT_STATE");
  return { version: 2, revision: token(data.revision, UUID, 36), workspaceSaltId: token(data.workspaceSaltId, HEX, 64), lastCommittedAt, observations, dedupe, dismissals };
}
export function emptyLearningEvidence(control: LearningControl): LearningEvidence {
  return { version: 2, revision: randomUUID(), workspaceSaltId: sha256(control.workspaceSalt), lastCommittedAt: null, observations: [], dedupe: [], dismissals: [] };
}
function parseLegacy(value: unknown): true {
  const data = exact(value, ["version", "records"]);
  if (data.version !== 1) learningFail("CORRUPT_STATE");
  const identities = array(data.records, 256, v => {
    const d = exact(v, ["id", "scope", "digest", "count", "firstUsedAt", "lastUsedAt"]);
    const t = learningTarget({ id: d.id, scope: d.scope, digest: d.digest, workspace: d.scope === "USER" ? null : "0".repeat(64) });
    if (typeof d.count !== "number" || !Number.isSafeInteger(d.count) || d.count < 1 || d.count > 1_000_000
      || learningTimestamp(d.firstUsedAt) > learningTimestamp(d.lastUsedAt)) learningFail("CORRUPT_STATE");
    return `${t.scope}:${t.id}`;
  });
  if (new Set(identities).size !== identities.length) learningFail("CORRUPT_STATE");
  return true;
}
export function retainedEvidence(e: LearningEvidence, now: number): LearningEvidence {
  return { ...e, observations: e.observations.filter(o => now - Date.parse(o.committedAt) < 365 * DAY),
    dedupe: e.dedupe.filter(d => now - Date.parse(d.committedAt) <= 30 * DAY),
    dismissals: e.dismissals.filter(d => Date.parse(d.expiresAt) > now) };
}
const names = { control: "skill-learning-control.json", evidence: "skill-learning.json", legacy: "skill-curator.json" } as const;
type LeafName = keyof typeof names;
type Leaf = { stamp: string; state: SkillLearningStoreState; value: unknown };
type DirectoryIdentity = { path: string; dev: number; ino: number };
export type LearningSnapshot = {
  directories: DirectoryIdentity[]; rootExists: boolean; fingerprint: string;
  leaves: Record<LeafName, Leaf>; state: SkillLearningStoreState;
  control: LearningControl | null; evidence: LearningEvidence | null;
};
const missing = (e: unknown): boolean => (e as NodeJS.ErrnoException)?.code === "ENOENT";
const stamp = (s: Stats): string => JSON.stringify([s.dev, s.ino, s.mode, s.nlink, s.size, s.mtimeMs, s.ctimeMs]);
const sameFile = (a: Stats, b: Stats): boolean => a.dev === b.dev && a.ino === b.ino;
async function maybeStat(path: string): Promise<Stats | null> {
  try { return await lstat(path); } catch (error) { if (missing(error)) return null; throw error; }
}
/** All existing ancestors are pinned. Missing descendants are allowed only for an explicit mutation.
 * Like the other local stores, these checks are not a kernel transaction against hostile same-user swaps. */
async function directories(path: string): Promise<DirectoryIdentity[]> {
  const paths: string[] = []; let current = path;
  for (;;) { paths.unshift(current); const parent = dirname(current); if (parent === current) break; current = parent; }
  const result: DirectoryIdentity[] = [];
  for (const p of paths) {
    const s = await maybeStat(p); if (!s) break;
    if (s.isSymbolicLink()) learningFail("LINKED_STATE");
    if (!s.isDirectory()) learningFail("UNAVAILABLE");
    result.push({ path: p, dev: s.dev, ino: s.ino });
  }
  return result;
}
async function checkDirectories(expected: DirectoryIdentity[]): Promise<void> {
  for (const e of expected) {
    const s = await maybeStat(e.path);
    if (!s || !s.isDirectory() || s.isSymbolicLink() || s.dev !== e.dev || s.ino !== e.ino) learningFail("CONFLICT");
  }
}
async function leaf(path: string, maximum: number): Promise<Leaf> {
  const before = await maybeStat(path);
  if (!before) return { stamp: "absent", state: "absent", value: null };
  const identity = stamp(before);
  if (before.isSymbolicLink() || before.nlink !== 1) return { stamp: identity, state: "linked", value: null };
  if (!before.isFile()) return { stamp: identity, state: "unavailable", value: null };
  if (before.size > maximum) return { stamp: identity, state: "oversized", value: null };
  const handle = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  let bytes: Buffer;
  try {
    const opened = await handle.stat(); if (stamp(opened) !== identity) learningFail("BUSY");
    const buffer = Buffer.alloc(maximum + 1); let offset = 0;
    while (offset < buffer.length) {
      const read = await handle.read(buffer, offset, buffer.length - offset, offset);
      if (!read.bytesRead) break; offset += read.bytesRead;
    }
    const after = await handle.stat(); const named = await maybeStat(path);
    if (!named || stamp(after) !== identity || stamp(named) !== identity || offset !== before.size) learningFail("BUSY");
    bytes = buffer.subarray(0, offset);
  } finally { await handle.close(); }
  let value: unknown;
  try { value = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)) as unknown; }
  catch { return { stamp: identity, state: "corrupt", value: null }; }
  return { stamp: identity, state: "ready", value };
}
function parsed<T>(entry: Leaf, parse: (v: unknown) => T): T | null {
  if (entry.state !== "ready") return null;
  try { return parse(entry.value); } catch { entry.state = "corrupt"; return null; }
}
export function stateError(state: SkillLearningStoreState): SkillLearningErrorCode {
  return state === "legacy" ? "LEGACY_STATE" : state === "linked" ? "LINKED_STATE" : state === "oversized" ? "OVERSIZED_STATE" : state === "unavailable" ? "UNAVAILABLE" : "CORRUPT_STATE";
}

/** Internal host storage. Every writer must use transaction(); no read acquires/creates a lock. */
export class SkillLearningStorage {
  readonly profile: string;
  constructor(profile: string) {
    if (!isAbsolute(profile)) learningFail("UNAVAILABLE");
    this.profile = resolve(profile);
  }
  async read(): Promise<LearningSnapshot> {
    const dirs = await directories(this.profile); const rootExists = dirs.at(-1)?.path === this.profile;
    const absent: Leaf = { stamp: "absent", state: "absent", value: null };
    const leaves = rootExists ? {
      control: await leaf(join(this.profile, names.control), 4096),
      evidence: await leaf(join(this.profile, names.evidence), 2_097_152),
      legacy: await leaf(join(this.profile, names.legacy), 131_072),
    } : { control: { ...absent }, evidence: { ...absent }, legacy: { ...absent } };
    await checkDirectories(dirs);
    if (rootExists) for (const key of Object.keys(names) as LeafName[]) {
      const now = await maybeStat(join(this.profile, names[key]));
      if ((now ? stamp(now) : "absent") !== leaves[key].stamp) learningFail("BUSY");
    }
    else if (await maybeStat(this.profile)) learningFail("BUSY");
    const control = parsed(leaves.control, parseLearningControl); const evidence = parsed(leaves.evidence, parseLearningEvidence);
    parsed(leaves.legacy, parseLegacy);
    let state: SkillLearningStoreState = "absent";
    for (const key of ["control", "evidence", "legacy"] as const) {
      const entry = leaves[key];
      if (entry.state !== "ready" && entry.state !== "absent") { state = entry.state; break; }
    }
    if (state === "absent") {
      if (leaves.legacy.state !== "absent") state = "legacy";
      else if (control && evidence && sha256(control.workspaceSalt) === evidence.workspaceSaltId) state = "ready";
      else if (control || evidence) state = "corrupt";
    }
    return { directories: dirs, rootExists, leaves, control, evidence, state,
      fingerprint: sha256(JSON.stringify(Object.values(leaves).map(l => [l.stamp, l.state]))) };
  }
  async transaction<T>(expected: LearningSnapshot, operation: (initial: LearningSnapshot) => Promise<T>): Promise<T> {
    await checkDirectories(expected.directories);
    if (!expected.rootExists) {
      if (await maybeStat(this.profile)) learningFail("CONFLICT");
      await mkdir(this.profile, { recursive: true, mode: 0o700 });
    }
    const dirs = await directories(this.profile);
    await checkDirectories(expected.directories);
    return withStoreMutationLock(this.profile, ".skill-learning.lock", async () => {
      await checkDirectories(dirs);
      const current = await this.read();
      if (current.fingerprint !== expected.fingerprint) learningFail("CONFLICT");
      return operation(current);
    });
  }
  /** Caller holds transaction lock. Rechecks full state after the trusted hook and staging. */
  async write(key: "control" | "evidence", value: LearningControl | LearningEvidence, expected: LearningSnapshot, beforeRename: () => Promise<void>, finalCheck: () => void = () => {}): Promise<void> {
    if (key === "control") parseLearningControl(value); else parseLearningEvidence(value);
    const bytes = Buffer.from(JSON.stringify(value));
    if (bytes.length > (key === "control" ? 4096 : 2_097_152)) learningFail("CAPACITY");
    const path = join(this.profile, names[key]); const temporary = join(this.profile, `.skill-learning-tmp-${randomUUID()}`);
    let identity: Stats | undefined;
    try {
      await checkDirectories(expected.directories);
      const handle = await open(temporary, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | (constants.O_NOFOLLOW ?? 0), 0o600);
      try { identity = await handle.stat(); await handle.writeFile(bytes); await handle.sync(); } finally { await handle.close(); }
      await beforeRename();
      await checkDirectories(expected.directories);
      const current = await this.read();
      if (current.fingerprint !== expected.fingerprint) learningFail("CONFLICT");
      if (current.leaves[key].state !== "absent" && current.leaves[key].state !== "ready") learningFail(stateError(current.leaves[key].state));
      const staged = await maybeStat(temporary);
      if (!staged || !identity || !sameFile(staged, identity) || !staged.isFile() || staged.nlink !== 1 || staged.size !== bytes.length) learningFail("CONFLICT");
      finalCheck();
      await rename(temporary, path);
      await this.sync(expected);
    } finally {
      // Never clean up a replaced entry/parent that this writer does not own.
      try {
        await checkDirectories(expected.directories);
        const current = await maybeStat(temporary);
        if (identity && current && sameFile(identity, current) && current.isFile() && current.nlink === 1) await unlink(temporary);
      } catch { /* Preserve uncertain staging; no recursive deletion. */ }
    }
  }
  private async sync(expected: LearningSnapshot): Promise<void> {
    await checkDirectories(expected.directories);
    if (process.platform === "win32") return;
    const handle = await open(this.profile, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
    try { await handle.sync(); } finally { await handle.close(); }
  }
  async recoveryCapacity(additional: number): Promise<void> {
    const dir = await opendir(this.profile); let count = 0; let scanned = 0;
    for await (const entry of dir) {
      if (++scanned > 4096) learningFail("CAPACITY");
      if (entry.name.startsWith(".skill-learning-recovery-")) count++;
    }
    if (count + additional > 8) learningFail("CAPACITY");
  }
  /** Move only the named entry; do not open/copy/follow it, even when it is a link. */
  async quarantine(key: LeafName, expected: LearningSnapshot, finalCheck: () => void): Promise<void> {
    if (expected.leaves[key].state === "absent") return;
    await checkDirectories(expected.directories);
    const current = await this.read(); if (current.fingerprint !== expected.fingerprint) learningFail("CONFLICT");
    await this.recoveryCapacity(1);
    const destination = join(this.profile, `.skill-learning-recovery-${randomUUID()}`);
    // Random UUID plus verified absence. Cooperative writers hold the same lock.
    if (await maybeStat(destination)) learningFail("CONFLICT");
    finalCheck();
    await rename(join(this.profile, names[key]), destination);
    await this.sync(expected);
  }
}
