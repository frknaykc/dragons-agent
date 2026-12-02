import { createHash, randomUUID } from "node:crypto";
import { constants as C, closeSync, fstatSync, fsyncSync, lstatSync, mkdirSync, openSync, readSync, realpathSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { isAbsolute, join, relative, sep } from "node:path";
import { isChromeOrigin, isChromeRecipient, type ChromeRecipient } from "./chrome-read-tools.js";

export interface ChromeReadGrants {
  snapshot(origin: string, to: ChromeRecipient): { granted: boolean; revision: string };
  remember(origin: string, to: ChromeRecipient, revision: string): boolean;
  revoke(origin: string): void;
  list(): string[];
}
const unavailable = () => new Error("Personal browser grant store unavailable.");
const missing = (e: unknown) => (e as NodeJS.ErrnoException)?.code === "ENOENT";
const privateOwner = (s: NonNullable<ReturnType<typeof lstatSync>>) => s.uid === process.getuid?.() && (Number(s.mode) & 0o077) === 0;
function privateDir(path: string) {
  const s = lstatSync(path);
  if (!s.isDirectory() || !privateOwner(s) || realpathSync(path) !== path) throw unavailable();
}
type State = { revision: string; sites: [string, string][] };
function recipientKey(to: ChromeRecipient) {
  if (!isChromeRecipient(to)) throw unavailable();
  return createHash("sha256").update(JSON.stringify([to.provider, to.model])).digest("hex");
}
/** Existing canonical, owner-only profile directory, outside the workspace. No paths come from IPC.
 * Store corruption, unsafe permissions, stale lock or capacity exhaustion disable remembering. */
export function createChromeReadGrants(profileDirectory: string, canonicalWorkspace: string): ChromeReadGrants {
  const rel = relative(canonicalWorkspace, profileDirectory);
  if (!isAbsolute(profileDirectory) || !isAbsolute(canonicalWorkspace) || realpathSync(canonicalWorkspace) !== canonicalWorkspace ||
      !(rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel))) throw unavailable();
  const child = relative(profileDirectory, canonicalWorkspace);
  if (child === "personal-browser-grants" || child.startsWith(`personal-browser-grants${sep}`)) throw unavailable();
  privateDir(profileDirectory);
  const root = join(profileDirectory, "personal-browser-grants");
  const dir = join(root, createHash("sha256").update(canonicalWorkspace).digest("hex"));
  for (const path of [root, dir]) { try { mkdirSync(path, { mode: 0o700 }); } catch (e) { if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw unavailable(); } privateDir(path); }
  const file = join(dir, "origins.json"), lock = join(dir, "mutation.lock"), temp = join(dir, "pending");
  const validate = () => { for (const path of [profileDirectory, root, dir]) privateDir(path); };
  function read(): State {
    validate();
    let fd: number;
    try { fd = openSync(file, C.O_RDONLY | C.O_NOFOLLOW | C.O_NONBLOCK); } catch (e) { if (missing(e)) return { revision: "empty", sites: [] }; throw unavailable(); }
    try {
      const s = fstatSync(fd);
      if (!s.isFile() || !privateOwner(s) || s.nlink !== 1 || s.size < 1 || s.size > 16_384) throw unavailable();
      const bytes = Buffer.alloc(s.size + 1);
      if (readSync(fd, bytes, 0, bytes.length, 0) !== s.size) throw unavailable();
      const v = JSON.parse(bytes.toString("utf8", 0, s.size));
      if (!v || typeof v.revision !== "string" || !/^[0-9a-f-]{36}$/.test(v.revision)) throw unavailable();
      // Origin-only grants have no intended recipient. Never migrate them into consent.
      if (Object.keys(v).sort().join() === "origins,revision" && Array.isArray(v.origins) && v.origins.length <= 32 && v.origins.every(isChromeOrigin)) return { revision: v.revision, sites: [] };
      if (Object.keys(v).sort().join() !== "revision,sites" || !Array.isArray(v.sites) || v.sites.length > 32 ||
          !v.sites.every((s: unknown) => Array.isArray(s) && s.length === 2 && isChromeOrigin(s[0]) && typeof s[1] === "string" && /^[0-9a-f]{64}$/.test(s[1])) ||
          new Set(v.sites.map(([origin]: [string, string]) => origin)).size !== v.sites.length) throw unavailable();
      return v;
    } finally { closeSync(fd); }
  }
  function mutate(origin: string, grant?: { expected: string; key: string }): boolean {
    if (!isChromeOrigin(origin)) throw unavailable();
    validate(); const guard = openSync(lock, "wx", 0o600);
    try {
      const state = read();
      if (grant && state.revision !== grant.expected) return false;
      const sites = state.sites.filter(([site]) => site !== origin);
      if (grant) sites.push([origin, grant.key]);
      if (sites.length > 32) return false;
      const fd = openSync(temp, "wx", 0o600);
      try { try { writeFileSync(fd, JSON.stringify({ revision: randomUUID(), sites })); fsyncSync(fd); } finally { closeSync(fd); } renameSync(temp, file); }
      finally { try { unlinkSync(temp); } catch (e) { if (!missing(e)) throw e; } }
      const directory = openSync(dir, C.O_RDONLY | C.O_DIRECTORY | C.O_NOFOLLOW);
      try { fsyncSync(directory); } finally { closeSync(directory); }
      return true;
    } finally { closeSync(guard); unlinkSync(lock); }
  }
  function stable(): State {
    const state = read();
    if (lstatSync(lock, { throwIfNoEntry: false })) throw unavailable();
    return state;
  }
  return Object.freeze({
    snapshot(origin: string, to: ChromeRecipient) {
      if (!isChromeOrigin(origin)) throw unavailable();
      const key = recipientKey(to), state = stable();
      return { granted: state.sites.some(([site, recipient]) => site === origin && recipient === key), revision: state.revision };
    },
    remember: (origin: string, to: ChromeRecipient, revision: string) => mutate(origin, { expected: revision, key: recipientKey(to) }),
    revoke: (origin: string) => { mutate(origin); },
    list: () => stable().sites.map(([origin]) => origin),
  });
}
