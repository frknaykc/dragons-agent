import { randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { lstat, open, rm } from "node:fs/promises";
import { join } from "node:path";

export class StoreMutationBusyError extends Error {
  constructor() { super("Storage is busy; an abandoned lock requires explicit recovery."); }
}

/** Cooperative cross-process lock in an already validated, host-owned directory.
 * Busy/abandoned locks fail closed; no automatic stale-lock takeover.
 * This does not serialize arbitrary same-user filesystem edits outside these stores.
 */
export async function withStoreMutationLock<T>(directory: string, name: string, operation: () => Promise<T>): Promise<T> {
  const entry = await lstat(directory);
  if (!entry.isDirectory() || entry.isSymbolicLink()) throw new Error("Storage requires a real directory.");
  const path = join(directory, name);
  try { await lstat(path); throw new StoreMutationBusyError(); }
  catch (error: unknown) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
  let handle;
  try { handle = await open(path, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | (constants.O_NOFOLLOW ?? 0), 0o600); }
  catch (error: unknown) { if ((error as NodeJS.ErrnoException).code === "EEXIST") throw new StoreMutationBusyError(); throw error; }
  let identity: Awaited<ReturnType<typeof handle.stat>> | undefined;
  try {
    identity = await handle.stat();
    const named = await lstat(path);
    if (!named.isFile() || named.isSymbolicLink() || named.nlink !== 1 || named.dev !== identity.dev || named.ino !== identity.ino) throw new StoreMutationBusyError();
    await handle.writeFile(JSON.stringify({ pid: process.pid, token: randomUUID() }));
    return await operation();
  } finally {
    await handle.close();
    try {
      const current = await lstat(path);
      if (identity && current.isFile() && !current.isSymbolicLink() && current.dev === identity.dev && current.ino === identity.ino) await rm(path);
    } catch (error: unknown) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
  }
}
