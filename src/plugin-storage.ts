import { randomUUID } from "node:crypto";
import { constants, type Stats } from "node:fs";
import { lstat, mkdir, open, rename, unlink } from "node:fs/promises";
import { join } from "node:path";
import { PluginManagementContractError, validatePluginManagementRequest, type PluginManagementTarget } from "./plugin-management-contracts.js";

export const pluginFail = (code: ConstructorParameters<typeof PluginManagementContractError>[0]): never => { throw new PluginManagementContractError(code); };
export const missing = (error: unknown): boolean => (error as NodeJS.ErrnoException)?.code === "ENOENT";
export const samePin = (a: PluginManagementTarget | null, b: PluginManagementTarget | null): boolean => a === null || b === null
  ? a === b : a.source === b.source && a.id === b.id && a.version === b.version && a.sha256 === b.sha256;
export const sameFile = (a: Stats, b: Stats): boolean => a.dev === b.dev && a.ino === b.ino;

/** The parent is host-owned. Never follow a final directory link or create on a read. */
export async function pluginDirectory(path: string, create = false): Promise<Stats | null> {
  let stat: Stats;
  try { stat = await lstat(path); }
  catch (error) {
    if (!missing(error)) throw error;
    if (!create) return null;
    await mkdir(path, { recursive: true, mode: 0o700 });
    stat = await lstat(path);
  }
  if (!stat.isDirectory() || stat.isSymbolicLink()) pluginFail("UNAVAILABLE");
  return stat;
}
export async function checkDirectory(path: string, expected: Stats | null): Promise<void> {
  const current = await pluginDirectory(path);
  if (expected === null ? current !== null : current === null || !sameFile(expected, current)) pluginFail("CONFLICT");
}

/** Fixed-size read, no-follow open, stable identity/length/mtime and single-link installed state. */
export async function readPluginFile(path: string, allowHardlinks = false): Promise<Buffer> {
  const before = await lstat(path);
  if (!before.isFile() || (!allowHardlinks && before.nlink !== 1) || before.size > 16_384) throw new Error("Plugin state must be a bounded, unlinked regular file.");
  const handle = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try {
    const opened = await handle.stat();
    if (!sameFile(before, opened) || !opened.isFile() || (!allowHardlinks && opened.nlink !== 1) || opened.size > 16_384) throw new Error("Plugin file changed.");
    const bytes = Buffer.alloc(16_385);
    const { bytesRead } = await handle.read(bytes, 0, bytes.length, 0);
    const after = await handle.stat();
    const named = await lstat(path);
    if (bytesRead !== opened.size || after.size !== opened.size || after.mtimeMs !== opened.mtimeMs
      || after.ctimeMs !== opened.ctimeMs || !sameFile(after, named) || (!allowHardlinks && after.nlink !== 1)) throw new Error("Plugin file changed.");
    return bytes.subarray(0, bytesRead);
  } finally { await handle.close(); }
}
export async function writePluginFile(path: string, bytes: Buffer): Promise<void> {
  const handle = await open(path, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | (constants.O_NOFOLLOW ?? 0), 0o600);
  try { await handle.writeFile(bytes); await handle.sync(); }
  finally { await handle.close(); }
}
export async function syncPluginDirectory(path: string): Promise<void> {
  // Windows does not support opening directories for fsync. File sync + atomic rename remain required.
  if (process.platform === "win32") return;
  const handle = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try { await handle.sync(); } finally { await handle.close(); }
}
export type PluginEnablementStore = Readonly<{ version: 1; revision: string | null; enabled: readonly PluginManagementTarget[] }>;
export async function readPluginEnablement(profile: string): Promise<PluginEnablementStore> {
  if (!await pluginDirectory(profile)) return { version: 1, revision: null, enabled: [] };
  const path = join(profile, "plugin-enablement.json");
  try { await lstat(path); } catch (error) { if (missing(error)) return { version: 1, revision: null, enabled: [] }; throw error; }
  try {
    const value: unknown = JSON.parse((await readPluginFile(path)).toString("utf8"));
    if (!value || typeof value !== "object" || Array.isArray(value)) return pluginFail("CORRUPT_ENABLEMENT");
    const data = value as Record<string, unknown>;
    if (Object.keys(data).sort().join(",") !== "enabled,revision,version" || data.version !== 1
      || typeof data.revision !== "string" || !/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(data.revision)
      || data.revision.length !== 36 || !Array.isArray(data.enabled) || data.enabled.length > 32) return pluginFail("CORRUPT_ENABLEMENT");
    const ids = new Set<string>();
    const enabled = data.enabled.map((target: unknown) => {
      // Reuse the exact public pin grammar; no catalog membership is inferred here.
      const parsed = validatePluginManagementRequest({ action: "install", scope: "PROFILE", target, expectedInstalled: null,
        expectedEnabled: null, expectedEnablementRevision: data.revision, confirmed: true });
      if (parsed.action !== "install" || ids.has(parsed.target.id)) return pluginFail("CORRUPT_ENABLEMENT");
      ids.add(parsed.target.id); return parsed.target;
    });
    return { version: 1, revision: data.revision, enabled };
  } catch { return pluginFail("CORRUPT_ENABLEMENT"); }
}

/** Caller holds the profile's .plugins.lock. Missing/corrupt state is never reset. */
export async function writePluginEnablement(profile: string, previous: PluginEnablementStore,
  enabled: readonly PluginManagementTarget[], beforeCommit?: () => Promise<void>, admitCommit?: () => void): Promise<string> {
  const revision = randomUUID();
  const bytes = Buffer.from(JSON.stringify({ version: 1, revision, enabled }));
  if (bytes.length > 16_384 || enabled.length > 32) return pluginFail("UNAVAILABLE");
  const parent = await pluginDirectory(profile);
  const path = join(profile, "plugin-enablement.json");
  const priorIdentity = previous.revision === null ? null : await lstat(path);
  const temporary = join(profile, `.plugin-enablement-${randomUUID()}`);
  try {
    await writePluginFile(temporary, bytes);
    await beforeCommit?.();
    await checkDirectory(profile, parent);
    const current = await readPluginEnablement(profile);
    if (JSON.stringify(current) !== JSON.stringify(previous)) pluginFail("CONFLICT");
    if (priorIdentity && !sameFile(priorIdentity, await lstat(path))) pluginFail("CONFLICT");
    admitCommit?.(); // No cancellation check after the atomic commit: never report a false rollback.
    await rename(temporary, path);
    await syncPluginDirectory(profile);
    return revision;
  } finally { await unlink(temporary).catch(() => undefined); }
}
