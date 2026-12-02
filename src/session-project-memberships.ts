import { constants, type Stats } from "node:fs";
import { lstat, open, realpath, rename, unlink } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { dirname, join } from "node:path";
import { checkedDirectory, createProfileUsage, digest, safeName } from "./profile-usage.js";
import { isSessionId, type DragonsSession } from "./session-store.js";
import { withStoreMutationLock } from "./store-mutation-lock.js";

// The separate catalog contains safe display identities, never transcript content or workspace paths.
// Two candidate labels during a change allow the atomic session rename itself to be the commit point.
const NAME = ".project-memberships-v1", LIMIT = 4096, BYTES = 2 * 1024 * 1024;
const PREFIX = '{\n  "projectMembership": "';
const HEADER_BYTES = PREFIX.length + 64 + 2;
const missing = (e: unknown) => (e as NodeJS.ErrnoException)?.code === "ENOENT";
function invalid(): never { throw new Error("Project membership storage unavailable."); }
const same = (a: Stats, b: Stats) => a.dev === b.dev && a.ino === b.ino;
const stable = (a: Stats,b: Stats) => same(a,b) && b.isFile() && b.nlink === 1 && a.size === b.size && a.ctimeMs === b.ctimeMs && a.mtimeMs === b.mtimeMs;
const revision = (dir: string, id: string, label: string) => digest("membership-v1",dir,id,label);
export function sessionProjectLabel(dir: string, session: DragonsSession) {
  const project = session.desktop?.organization?.project;
  return project ? createProfileUsage(dirname(dir)).projectLabel(session.workingDirectory, project) : null;
}
/** The fixed-width on-disk selector never leaves the store. Even a huge transcript costs one header read. */
export function serializeSession(dir: string, session: DragonsSession) {
  const label = sessionProjectLabel(dir,session);
  const { projectMembership: _discard, ...body } = session as DragonsSession & { projectMembership?: unknown };
  return JSON.stringify(label ? { projectMembership: revision(dir,session.id,label), ...body } : body, null, 2) + "\n";
}
type Charge = (bytes: number) => void;
const statIfPresent = (path: string) => lstat(path).catch(e => { if (missing(e)) return null; throw e; });
async function readBound(dir: string, name: string, size: number, header: boolean, charge?: Charge) {
  const path = join(dir,name);
  const root = await lstat(dir);
  const checkRoot = async () => { if (!root.isDirectory() || await realpath(dir) !== dir || !same(root,await lstat(dir))) invalid(); };
  await checkRoot();
  const stat = await statIfPresent(path);
  if (!stat) return null;
  if (!stat.isFile() || stat.nlink !== 1 || (header ? stat.size < size : stat.size > size)) return header ? null : invalid();
  const handle = await open(path,constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    if (!stable(stat,await handle.stat())) invalid();
    await checkRoot();
    const length = header ? size : stat.size; charge?.(length);
    const buf = Buffer.alloc(length); let n = 0;
    while (n < buf.length) { const {bytesRead} = await handle.read(buf,n,buf.length-n,n); if (!bytesRead) break; n += bytesRead; }
    if (n !== buf.length || !stable(stat,await handle.stat()) || !stable(stat,await lstat(path))) invalid();
    await checkRoot(); return { text: buf.toString("utf8"), stat };
  } finally { await handle.close(); }
}
type Catalog = Map<string,string[]>;
const validLabel = (s: unknown): s is string => typeof s === "string" && s.length <= 79 && s.split(" · ").length === 2 && safeName(s.split(" · ")[0]) && /^[A-F0-9]{12}$/.test(s.split(" · ")[1]!);
async function load(dir: string, charge?: Charge) {
  const index: Catalog = new Map();
  const raw = await readBound(dir,NAME,BYTES,false,charge);
  if (raw === null) return { index, stat: null };
  const rows: unknown = JSON.parse(raw.text);
  if (!Array.isArray(rows) || rows.length > LIMIT) invalid();
  for (const row of rows) {
    if (!Array.isArray(row) || row.length !== 2 || !isSessionId(row[0]) || index.has(row[0]) || !Array.isArray(row[1]) || !row[1].length || row[1].length > 2 || !row[1].every(validLabel)) invalid();
    index.set(row[0],row[1]);
  }
  return { index, stat: raw.stat };
}
async function publish(dir: string, index: Catalog) {
  const bytes = JSON.stringify([...index]); if (index.size > LIMIT || Buffer.byteLength(bytes) > BYTES) invalid();
  const path = join(dir,`${NAME}-${randomUUID()}.tmp`); const file = await open(path,"wx",0o600);
  try {
    try { await file.writeFile(bytes); await file.sync(); } finally { await file.close(); }
    if (!await checkedDirectory(dir) || await realpath(dir) !== dir) invalid();
    await rename(path,join(dir,NAME));
  } finally { await unlink(path).catch(e => { if (!missing(e)) throw e; }); }
}
async function active(dir: string, id: string, labels: string[], charge?: Charge) {
  const header = await readBound(dir,`${id}.json`,HEADER_BYTES,true,charge);
  return labels.find(label => header?.text === PREFIX + revision(dir,id,label) + '\",') ?? null;
}
export async function assignedProjectLabels(dir: string, check: () => void) {
  const result = new Map<string,string>();
  let bytes = 0, files = 0; const charge = (size: number) => { bytes += size; };
  const catalog = await checkedDirectory(dir) ? await load(dir,charge) : { index: new Map<string,string[]>(), stat: null };
  for (const [id,labels] of catalog.index) {
    check(); files++; const label = await active(dir,id,labels,charge); if (label) result.set(id,label);
  }
  // A move stages its candidates before replacing the session. Never publish a result assembled
  // from stale candidates and new headers, including when the catalog was initially absent.
  const verifyCatalog = async () => {
    check();
    const now = await statIfPresent(join(dir,NAME));
    if (catalog.stat ? !now || !stable(catalog.stat,now) : now !== null) {
      throw new Error("Project membership changed. Retry the inventory read.");
    }
  };
  check(); return { labels: result, bytes, files, verifyCatalog };
}
export async function commitProjectAssignment(dir: string, id: string, label: string, commit: () => Promise<void>) {
  if (!isSessionId(id) || !validLabel(label) || !await checkedDirectory(dir)) invalid();
  await withStoreMutationLock(dir,`${NAME}.lock`,async () => {
    const { index } = await load(dir); const labels = index.get(id) ?? [];
    // A failed stage leaves the old selector valid. A failed session rename cannot publish the new label.
    if (!labels.includes(label)) {
      const old = labels.length ? await active(dir,id,labels) : null;
      if (!index.has(id) && index.size >= LIMIT) {
        // Reclaim at most the bounded catalog, including entries left by interrupted cleanup.
        for (const [key, candidates] of index) if (!await active(dir,key,candidates)) index.delete(key);
      }
      index.set(id,old ? [old,label] : [label]); await publish(dir,index);
    }
    await commit();
  });
}
export async function forgetProjectAssignment(dir: string, id: string) {
  // Unassignment/deletion already removed the selector, so a failed cleanup cannot resurrect a row.
  if (!isSessionId(id)) invalid();
  if (!await lstat(join(dir,NAME)).catch(e => { if (missing(e)) return null; throw e; })) return;
  if (!await checkedDirectory(dir)) invalid();
  await withStoreMutationLock(dir,`${NAME}.lock`,async () => {
    const { index } = await load(dir); const labels = index.get(id);
    if (labels && !await active(dir,id,labels)) { index.delete(id); await publish(dir,index); }
  });
}
