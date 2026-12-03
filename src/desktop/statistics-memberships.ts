import { assignedProjectLabels } from "../session-project-memberships.js";
import { constants, type Stats } from "node:fs";
import { lstat, open, opendir, realpath } from "node:fs/promises";
import { isAbsolute, join, resolve } from "node:path";
import { checkedDirectory, type ProfileUsage } from "../profile-usage.js";
import { isSessionId, savedProjectMembership, type SessionProvider } from "../session-store.js";

const MAX_ENTRIES = 8192, MAX_FILES = 4096, MAX_FILE_BYTES = 2 * 1024 * 1024, MAX_TOTAL_BYTES = 32 * 1024 * 1024;
const same = (a: Stats, b: Stats) => a.dev === b.dev && a.ino === b.ino;
const unchanged = (a: Stats, b: Stats) => same(a, b) && b.isFile() && b.nlink === 1 && a.size === b.size && a.ctimeMs === b.ctimeMs && a.mtimeMs === b.mtimeMs;

/** The profile session store, not the current workspace or usage history, owns assignments.
 * Read the existing format under hard I/O bounds; keep only sanitized display identities.
 * No filesystem operation uses a value from a saved session. */
type MembershipCache = Map<string, { stat: Stats; label: string | null }>;
export function createMembershipCache(): MembershipCache { return new Map(); }
export async function knownMemberships(directory: string, usage: ProfileUsage, providers: ReadonlySet<SessionProvider>, cache: MembershipCache, check: () => void) {
  const labels = new Map<string, string>();
  if (!await checkedDirectory(directory)) return labels;
  const root = await lstat(directory);
  const checkRoot = async () => {
    check();
    if (!root.isDirectory() || await realpath(directory) !== directory || !same(root, await lstat(directory))) throw new Error("Session inventory changed.");
  };
  const addLabel = (label: string | null) => {
    if (label === null) return;
    const key = label.split(" · ").at(-1)!;
    if (!labels.has(key) || label < labels.get(key)!) labels.set(key, label);
  };
  const registered = await assignedProjectLabels(directory,check);
  for (const label of registered.labels.values()) addLabel(label);
  let entries = 0, files = registered.files, remaining = MAX_TOTAL_BYTES - registered.bytes;
  await checkRoot();
  for await (const entry of await opendir(directory)) {
    check();
    if (++entries > MAX_ENTRIES || files >= MAX_FILES) break;
    if (!entry.isFile() || !entry.name.endsWith(".json")) continue;
    const id = entry.name.slice(0, -5);
    if (!isSessionId(id) || registered.labels.has(id)) continue;
    files++;
    const path = join(directory, entry.name);
    let file;
    try {
      const named = await lstat(path);
      if (!named.isFile() || named.nlink !== 1 || named.size > MAX_FILE_BYTES) continue;
      const cached = cache.get(id);
      if (cached && unchanged(cached.stat, named)) { addLabel(cached.label); continue; }
      if (named.size > remaining) continue;
      file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
      if (!unchanged(named, await file.stat())) continue;
      await checkRoot();
      remaining -= named.size;
      const bytes = Buffer.alloc(named.size);
      if ((await file.read(bytes, 0, bytes.length, 0)).bytesRead !== bytes.length) continue;
      if (!unchanged(named, await file.stat()) || !unchanged(named, await lstat(path))) continue;
      await checkRoot();
      const member = savedProjectMembership(JSON.parse(bytes.toString("utf8")), id, providers);
      const label = member && isAbsolute(member.workspace) && member.workspace.length <= 4096 && !/[\p{C}]/u.test(member.workspace) && resolve(member.workspace) === member.workspace
        ? usage.projectLabel(member.workspace, member.project) : null;
      check();
      if (cache.size >= MAX_FILES && !cache.has(id)) cache.delete(cache.keys().next().value!);
      cache.set(id, { stat: named, label }); addLabel(label);
    } catch { /* Invalid, replaced, deleted and inaccessible records are not membership evidence. */ }
    finally { await file?.close(); }
  }
  await registered.verifyCatalog();
  await checkRoot();
  return labels;
}
