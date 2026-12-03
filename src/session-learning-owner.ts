import { serializeSession } from "./session-project-memberships.js";
import { constants, type Stats } from "node:fs";
import { lstat, open, rename, unlink } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { randomUUID } from "node:crypto";
import type { DragonsSession } from "./session-store.js";

const stamp = (s: Stats) => JSON.stringify([s.dev, s.ino, s.size, s.mtimeMs, s.ctimeMs, s.mode, s.nlink]);
/** Internal filesystem implementation. Only session-store's private registry grants ownership. */
export function createLearningSessionOwner(directory: string, parse: (value: unknown) => DragonsSession | undefined,
  lock: (id: string) => Promise<() => Promise<void>>, pathFor: (id: string) => string,
  acquireExecution: (id: string) => Promise<() => Promise<void>>, completionPath: (id: string) => string) {
  const root = resolve(directory);
  async function binding(): Promise<string> {
    const chain: string[] = []; let path = root;
    for (;;) { chain.unshift(path); const parent = dirname(path); if (parent === path) break; path = parent; }
    const identities = [];
    for (const path of chain) {
      const s = await lstat(path);
      if (!s.isDirectory() || s.isSymbolicLink()) throw new Error("Unowned learning session directory.");
      identities.push([path, s.dev, s.ino]);
    }
    return JSON.stringify(identities);
  }
  async function read(id: string) {
    const owner = await binding(); const path = pathFor(id); const before = await lstat(path);
    if (!before.isFile() || before.isSymbolicLink() || before.nlink !== 1 || before.size > 1_048_576) throw new Error("Unowned learning session file.");
    const handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW);
    try {
      if (stamp(await handle.stat()) !== stamp(before)) throw new Error("Learning session changed.");
      const buffer = Buffer.alloc(before.size + 1); let count = 0;
      while (count < buffer.length) { const r = await handle.read(buffer, count, buffer.length - count, count); if (!r.bytesRead) break; count += r.bytesRead; }
      if (count !== before.size || stamp(await handle.stat()) !== stamp(before) || stamp(await lstat(path)) !== stamp(before)
        || await binding() !== owner) throw new Error("Learning session changed.");
      const session = parse(JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(buffer.subarray(0, count))));
      if (!session || session.id !== id) throw new Error("Invalid learning session.");
      return { session, binding: owner, stamp: stamp(before) };
    } finally { await handle.close(); }
  }
  async function mutate(id: string, operation: (current: DragonsSession) => DragonsSession | Promise<DragonsSession>,
    beforeCommit: () => Promise<void>, finalize: () => void = () => {}) {
    const owner = await binding(); const release = await lock(id);
    const temporary = join(root, `.learning-session-${randomUUID()}.tmp`); let staged: Stats | undefined;
    try {
      const prior = await read(id); if (owner !== prior.binding) throw new Error("Learning session owner changed.");
      const next = await operation(prior.session);
      if (next.id !== id || !parse(next)) throw new Error("Invalid learning session update.");
      const bytes = Buffer.from(serializeSession(directory,next));
      if (bytes.length > 1_048_576) throw new Error("Learning session capacity exceeded.");
      const file = await open(temporary, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600);
      try { staged = await file.stat(); await file.writeFile(bytes); await file.sync(); } finally { await file.close(); }
      await beforeCommit();
      const current = await read(id); const temp = await lstat(temporary);
      if (current.stamp !== prior.stamp || current.binding !== owner || !temp.isFile() || temp.nlink !== 1
        || temp.dev !== staged.dev || temp.ino !== staged.ino || temp.size !== bytes.length) throw new Error("Learning session changed before commit.");
      // Synchronous ownership/cancellation cutoff immediately before irrevocable rename.
      finalize();
      await rename(temporary, pathFor(id));
      if (await binding() !== owner) throw new Error("Learning session owner changed after commit.");
      if (process.platform !== "win32") { const dir = await open(root, constants.O_RDONLY | constants.O_NOFOLLOW); try { await dir.sync(); } finally { await dir.close(); } }
      return next;
    } finally {
      try { if (staged && await binding() === owner) { const s = await lstat(temporary); if (s.dev === staged.dev && s.ino === staged.ino && s.nlink === 1) await unlink(temporary); } } catch { /* Preserve uncertain/unowned staging. */ }
      await release();
    }
  }
  // Created only by admitted host work WHILE it still owns the execution lease.
  // Normal execution/delete/retry admission checks this reservation after acquiring
  // the execution lock: no newer run can slip into the cleanup-to-finalize gap.
  // It is not a reusable execution capability. Crashed reservations fail closed.
  async function reserveCompletion(id: string) {
    const owner = await binding(); const path = completionPath(id);
    const file = await open(path, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600);
    let identity: Stats;
    try { await file.sync(); identity = await file.stat(); } finally { await file.close(); }
    if (await binding() !== owner) throw new Error("Learning completion owner changed.");
    if (process.platform !== "win32") {
      const dir = await open(root, constants.O_RDONLY | constants.O_NOFOLLOW);
      try { await dir.sync(); } finally { await dir.close(); }
    }
    let released = false;
    const check = async () => {
      if (released || await binding() !== owner) throw new Error("Learning completion ownership lost.");
      const current = await lstat(path);
      if (!current.isFile() || current.nlink !== 1 || stamp(current) !== stamp(identity)) throw new Error("Learning completion reservation replaced.");
    };
    return {
      check,
      async release() {
        if (released) return;
        await check(); released = true; await unlink(path);
      },
    };
  }
  return Object.freeze({ read, mutate, acquireExecution, reserveCompletion });
}
export type LearningSessionOwner = ReturnType<typeof createLearningSessionOwner>;
