import { constants, linkSync, unlinkSync, type Stats } from "node:fs";
import { lstat, open } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { createHash, randomUUID } from "node:crypto";
import type { DragonsSession } from "./session-store.js";
import { SessionSnapshotContractError, SESSION_SNAPSHOT_MAX_SOURCE_BYTES } from "./session-snapshot-contracts.js";

export const snapshotDigest = (value: string | Buffer): string => createHash("sha256").update(value).digest("hex");
const stamp = (s: Stats): string => JSON.stringify([s.dev, s.ino, s.size, s.mtimeMs, s.ctimeMs, s.mode, s.nlink]);
function fail(code: ConstructorParameters<typeof SessionSnapshotContractError>[0]): never { throw new SessionSnapshotContractError(code); }

/** Read-only ancestor identity. No canonicalization through symlinks and no root creation. */
export async function snapshotDirectoryBinding(directory: string, check: () => void): Promise<string> {
  const chain: string[] = []; let path = resolve(directory);
  for (;;) { chain.unshift(path); const parent = dirname(path); if (parent === path) break; path = parent; }
  const identities = [];
  for (const path of chain) {
    check(); const s = await lstat(path); check();
    if (!s.isDirectory() || s.isSymbolicLink()) fail("UNAVAILABLE");
    identities.push([path, s.dev, s.ino]);
  }
  return JSON.stringify(identities);
}

/** Internal implementation; only the store's private WeakMap confers service ownership. */
export function createSnapshotSessionOwner(directory: string, parse: (value: unknown) => DragonsSession | undefined,
  pathFor: (id: string) => string) {
  const root = resolve(directory);
  const binding = (check: () => void) => snapshotDirectoryBinding(root, check);
  async function read(id: string, check: () => void) {
    check();
    if (!constants.O_NOFOLLOW) fail("UNAVAILABLE");
    const owner = await binding(check); const path = pathFor(id);
    const before = await lstat(path); check();
    if (!before.isFile() || before.isSymbolicLink() || before.nlink !== 1) fail("LINKED_SOURCE");
    if (before.size > SESSION_SNAPSHOT_MAX_SOURCE_BYTES) fail("OVERSIZED_SOURCE");
    const handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
      check(); const initial = await handle.stat(); check();
      if (stamp(initial) !== stamp(before)) fail("CONFLICT");
      const buffer = Buffer.alloc(before.size + 1); let count = 0;
      while (count < buffer.length) {
        check(); const result = await handle.read(buffer, count, buffer.length - count, count); check();
        if (!result.bytesRead) break; count += result.bytesRead;
      }
      const after = await handle.stat(); check(); const leaf = await lstat(path); check();
      if (count !== before.size || stamp(after) !== stamp(before) || stamp(leaf) !== stamp(before)
        || await binding(check) !== owner) fail("CONFLICT");
      let session: DragonsSession | undefined;
      try { session = parse(JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(buffer.subarray(0, count)))); }
      catch { fail("INVALID_SOURCE"); }
      if (!session || session.id !== id) fail("INVALID_SOURCE");
      return { session, binding: owner, stamp: stamp(before), digest: snapshotDigest(buffer.subarray(0, count)) };
    } finally { await handle.close(); }
  }

  /** Full staging followed by exclusive same-filesystem hard-link publication, never rename-overwrite.
   * Roots are trusted single-writer directories, as with existing owned stores; Node has no openat.
   * No JS await/cancellation seam between link and removing our second name. A process crash in
   * that syscall pair can leave two links: ordinary store.load remains readable, but snapshot/learning
   * inspection fails closed until explicit host recovery. Never automatically scavenge those files. */
  async function publish(target: DragonsSession, expectedRoot: string, check: () => void,
    cutoff: () => Promise<void>, hooks: SnapshotPublicationHooks = {}): Promise<"confirmed" | "unconfirmed" | "unknown"> {
    check();
    if (!parse(target) || !target.snapshotHistory || target.messages.length !== 0) fail("INVALID_SOURCE");
    const bytes = Buffer.from(JSON.stringify(target) + "\n");
    if (bytes.length > SESSION_SNAPSHOT_MAX_SOURCE_BYTES) fail("OVERSIZED_SOURCE");
    if (await binding(check) !== expectedRoot) fail("CONFLICT");
    const temporary = join(root, `.snapshot-${randomUUID()}.tmp`);
    let owned: Stats | undefined; let published = false; let uncertain = false;
    try {
      check(); const file = await open(temporary, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600);
      try {
        owned = await file.stat(); check(); await file.writeFile(bytes); check(); await file.sync(); check();
      } finally { await file.close(); }
      await hooks.beforeCutoff?.(); check();
      await cutoff(); check();
      if (await binding(check) !== expectedRoot) fail("CONFLICT");
      const staged = await lstat(temporary); check();
      if (!staged.isFile() || staged.nlink !== 1 || staged.dev !== owned.dev || staged.ino !== owned.ino || staged.size !== bytes.length) fail("CONFLICT");
      // This is the cancellation/authority cutoff. After it, report publication, not cancellation.
      check();
      try {
        (hooks.link ?? linkSync)(temporary, pathFor(target.id)); published = true;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "EEXIST") fail("CONFLICT");
        uncertain = true; return "unknown"; // No retry and no destructive rollback.
      }
      try {
        unlinkSync(temporary);
        await hooks.afterPublication?.();
        if (await binding(() => {}) !== expectedRoot) return "unconfirmed";
        const dir = await open(root, constants.O_RDONLY | constants.O_NOFOLLOW);
        try { await dir.sync(); } finally { await dir.close(); }
        return "confirmed";
      } catch { return "unconfirmed"; }
    } finally {
      // Never clean an uncertain publication, a substituted root or an unowned inode.
      if (!published && !uncertain && owned) {
        try {
          if (await binding(() => {}) === expectedRoot) {
            const s = await lstat(temporary);
            if (s.isFile() && s.nlink === 1 && s.dev === owned.dev && s.ino === owned.ino) unlinkSync(temporary);
          }
        } catch { /* Preserve unconfirmed staging; no broad cleanup. */ }
      }
    }
  }
  return Object.freeze({ read, publish });
}
/** Host-only fault seams. Never accepted from a command, provider, IPC request or persisted record. */
export type SnapshotPublicationHooks = {
  beforeCutoff?: () => Promise<void>;
  afterPublication?: () => Promise<void>;
  link?: (source: string, target: string) => void;
};
export type SnapshotSessionOwner = ReturnType<typeof createSnapshotSessionOwner>;
export type SnapshotSource = Awaited<ReturnType<SnapshotSessionOwner["read"]>>;
