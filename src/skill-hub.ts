import { createHash, randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { link, lstat, mkdir, open, readdir, rename, rmdir, unlink } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { DEFAULT_MAX_PROJECT_SKILL_FILE_BYTES, decodeSkillDocument, isSafeSkillId, readSkill, validateSkillDocument, type Skill } from "./skills.js";
import { withStoreMutationLock } from "./store-mutation-lock.js";
import { SkillHubContractError, validateSkillHubRequest, type SkillHubInstalledState, type SkillHubRequest, type SkillHubResult, type SkillHubTarget } from "./extension-management-contracts.js";

export type SkillHubEntry = Readonly<{ source: string; id: string; version: string; sha256: string }>;
export type SkillHubSource = Readonly<{ id: string; directory: string; entries: readonly SkillHubEntry[] }>;

const BUNDLED: SkillHubSource = Object.freeze({
  id: "bundled",
  directory: fileURLToPath(new URL("../catalog/skills", import.meta.url)),
  entries: Object.freeze([
    Object.freeze({ source: "bundled", id: "quick-notes", version: "1.0.0", sha256: "692759c69b1f196471e912060880dfed119be61b3895cbeeded5f52da838215c" }),
    Object.freeze({ source: "bundled", id: "quick-notes", version: "1.1.0", sha256: "ee42d72a4e8b7c681a5a5424c844998086a187fb3fd019e5bfd6db43cc732d44" }),
  ]),
});
const MAX_BYTES = DEFAULT_MAX_PROJECT_SKILL_FILE_BYTES;
const O_NOFOLLOW = constants.O_NOFOLLOW ?? 0;
class UnmanagedSkillError extends Error {
  constructor() { super("Installed skill is not an unchanged hub-managed version."); }
}

export class SkillHubLookupError extends Error {
  constructor() { super("Skill version was not found in a registered source."); }
}
export class SkillHubSourceChangedError extends Error {
  constructor() { super("Skill source digest does not match its pinned record."); }
}
function sameRevision(a: SkillHubEntry, b: SkillHubEntry): boolean {
  return a.source === b.source && a.id === b.id && a.version === b.version && a.sha256 === b.sha256;
}

function digest(bytes: Buffer): string { return createHash("sha256").update(bytes).digest("hex"); }
function checkSource(source: SkillHubSource): void {
  if (!isSafeSkillId(source.id) || !source.directory || source.entries.length > 64) throw new Error("Invalid skill hub source.");
  for (const entry of source.entries) {
    if (entry.source !== source.id || !isSafeSkillId(entry.id) || !/^\d+\.\d+\.\d+$/.test(entry.version) || !/^[a-f0-9]{64}$/.test(entry.sha256)) throw new Error("Invalid skill hub entry.");
  }
}
async function boundedFile(path: string, allowHardlinks = false): Promise<Buffer> {
  const named = await lstat(path);
  if (!named.isFile() || named.isSymbolicLink()) throw new Error("Skill hub file must be a small, unlinked regular file.");
  const handle = await open(path, constants.O_RDONLY | O_NOFOLLOW | (constants.O_NONBLOCK ?? 0));
  try {
    const before = await handle.stat();
    if (!before.isFile() || (!allowHardlinks && before.nlink !== 1) || before.size > MAX_BYTES) throw new Error("Skill hub file must be a small, unlinked regular file.");
    const buffer = Buffer.alloc(MAX_BYTES + 1);
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
    const bytes = buffer.subarray(0, bytesRead);
    const after = await handle.stat();
    if ((!allowHardlinks && after.nlink !== 1) || named.dev !== before.dev || named.ino !== before.ino || before.dev !== after.dev || before.ino !== after.ino || before.mtimeMs !== after.mtimeMs || before.ctimeMs !== after.ctimeMs || before.size !== after.size || bytes.length !== before.size) throw new Error("Skill hub file changed during read.");
    return bytes;
  } finally { await handle.close(); }
}
async function ownedDirectory(path: string): Promise<void> {
  const entry = await lstat(path);
  if (!entry.isDirectory() || entry.isSymbolicLink()) throw new Error("Skill hub requires a real, host-owned directory.");
}
async function writeNew(path: string, bytes: Buffer): Promise<void> {
  const handle = await open(path, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | O_NOFOLLOW, 0o600);
  try { await handle.writeFile(bytes); await handle.sync(); } finally { await handle.close(); }
}

// One receipt slot per catalog pin, outside authorable skill directories. A copied
// document (even at the original path) does not inherit the installed file's identity.
function receiptPath(root: string, record: SkillHubEntry): string {
  const key = digest(Buffer.from(JSON.stringify([record.source, record.id, record.version, record.sha256])));
  return join(root, `.hub-${key}`);
}
async function fileReceipt(path: string): Promise<string> {
  const file = await lstat(path, { bigint: true });
  if (!file.isFile() || file.nlink !== 1n) throw new Error("Invalid Hub receipt target.");
  return `dragons-hub-v1:${file.dev}:${file.ino}:${file.birthtimeNs}`;
}
async function readReceipt(path: string): Promise<string | undefined> {
  try {
    const receipt = (await boundedFile(path)).toString("utf8");
    if (!/^dragons-hub-v1:[0-9]{1,24}:[0-9]{1,24}:[0-9]{1,24}$/.test(receipt)) throw new Error("Invalid Hub installation receipt.");
    return receipt;
  } catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined; throw error; }
}
async function publishWithReceipt(root: string, record: SkillHubEntry, staged: string, publish: () => Promise<void>): Promise<void> {
  const slot = receiptPath(root, record);
  const value = await fileReceipt(staged);
  const previous = await readReceipt(slot); // Refuse to overwrite unrelated data at a reserved path.
  const temporary = join(root, `.receipt-${randomUUID()}`);
  try {
    await writeNew(temporary, Buffer.from(value));
    await rename(temporary, slot);
    try { await publish(); } catch (error) {
      if (previous === undefined) await unlink(slot);
      else {
        await writeNew(temporary, Buffer.from(previous));
        await rename(temporary, slot);
      }
      throw error;
    }
  } finally { await unlink(temporary).catch(() => undefined); }
}

/** A host-selected, local-only source registry. Documents remain advisory and never execute. */
export class SkillHub {
  private readonly sources: readonly SkillHubSource[];

  constructor(private readonly root: string, additionalSources: readonly SkillHubSource[] = []) {
    if (!root) throw new Error("Skill hub requires an explicit host-owned skill directory.");
    this.sources = [BUNDLED, ...additionalSources.map((source) => ({ ...source, entries: [...source.entries] }))];
    if (this.sources.length > 8) throw new Error("Too many skill hub sources.");
    const names = new Set<string>();
    const records = new Set<string>();
    for (const source of this.sources) {
      checkSource(source);
      if (names.has(source.id)) throw new Error("Duplicate skill hub source.");
      names.add(source.id);
      for (const entry of source.entries) {
        const key = `${entry.id}/${entry.version}`;
        if (records.has(key)) throw new Error("Duplicate skill hub entry.");
        records.add(key);
      }
    }
  }

  listSources(): string[] { return this.sources.map((source) => source.id); }
  list(source?: string): SkillHubEntry[] {
    if (source && !this.sources.some((item) => item.id === source)) throw new Error("Skill source was not found.");
    return this.sources.flatMap((item) => source && source !== item.id ? [] : item.entries.map((entry) => ({ ...entry })));
  }

  private entry(source: string, id: string, version: string): { record: SkillHubEntry; directory: string } {
    const selected = this.sources.find((item) => item.id === source);
    const record = selected?.entries.find((item) => item.id === id && item.version === version);
    if (!selected || !record) throw new SkillHubLookupError();
    return { record, directory: selected.directory };
  }

  private async sourceBytes(source: string, id: string, version: string): Promise<Buffer> {
    const { record, directory } = this.entry(source, id, version);
    await ownedDirectory(directory);
    const child = join(directory, id);
    await ownedDirectory(child);
    const versionDirectory = join(child, version);
    await ownedDirectory(versionDirectory);
    // Bundled, digest-pinned files may be hardlinked by a package manager; host-added sources may not.
    const bytes = await boundedFile(join(versionDirectory, "SKILL.md"), source === BUNDLED.id);
    if (digest(bytes) !== record.sha256) throw new SkillHubSourceChangedError();
    validateSkillDocument(decodeSkillDocument(bytes), id);
    return bytes;
  }

  private async rootDirectory(): Promise<void> {
    await mkdir(this.root, { recursive: true, mode: 0o700 });
    await ownedDirectory(this.root);
  }

  private async managedRecord(id: string, bytes: Buffer, source?: string): Promise<SkillHubEntry | undefined> {
    const sha256 = digest(bytes);
    const identity = await fileReceipt(join(this.root, id, "SKILL.md"));
    for (const entry of this.list(source)) {
      if (entry.id === id && entry.sha256 === sha256 && await readReceipt(receiptPath(this.root, entry)) === identity) return entry;
    }
    return undefined;
  }

  private async installed(id: string): Promise<{ skill: Skill; record: SkillHubEntry }> {
    if (!isSafeSkillId(id)) throw new Error("Invalid skill ID.");
    await ownedDirectory(join(this.root, id));
    const bytes = await boundedFile(join(this.root, id, "SKILL.md"));
    const record = await this.managedRecord(id, bytes);
    if (!record) throw new UnmanagedSkillError();
    const skill = await readSkill(this.root, id, { maximumFileBytes: MAX_BYTES });
    if (skill.digest !== record.sha256) throw new Error("Installed skill changed while it was being read.");
    return { skill, record };
  }

  async listInstalled(): Promise<Array<{ skill: Skill; version: string; source: string }>> {
    if (!await this.rootExists()) return [];
    const result: Array<{ skill: Skill; version: string; source: string }> = [];
    for (const id of new Set(this.list().map((entry) => entry.id))) {
      try {
        const { skill, record } = await this.installed(id);
        result.push({ skill, version: record.version, source: record.source });
      } catch (error: unknown) {
        if (!(error instanceof UnmanagedSkillError) && (error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      }
    }
    return result;
  }

  private async rootExists(): Promise<boolean> {
    try { await ownedDirectory(this.root); return true; }
    catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return false; throw error; }
  }

  /** Nonmutating per-ID reconciliation. A missing document is never a missing installation. */
  async inspectInstalled(id: string): Promise<SkillHubInstalledState> {
    if (!isSafeSkillId(id)) throw new SkillHubContractError();
    if (!await this.rootExists()) return { state: "not_installed" };
    const directory = join(this.root, id);
    try { await lstat(directory); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return { state: "not_installed" };
      return { state: "unavailable", reason: "UNAVAILABLE" };
    }
    try {
      await ownedDirectory(directory);
      if ((await readdir(directory)).some((name) => name !== "SKILL.md")) return { state: "locally_modified", reason: "FOREIGN_FILES" };
      const bytes = await boundedFile(join(directory, "SKILL.md"));
      const record = await this.managedRecord(id, bytes, "bundled");
      if (!record) {
        const sha256 = digest(bytes);
        const sameBytes = this.list("bundled").some(entry => entry.id === id && entry.sha256 === sha256);
        return { state: "locally_modified", reason: sameBytes ? "UNMANAGED" : "CONTENT_CHANGED" };
      }
      validateSkillDocument(decodeSkillDocument(bytes), id);
      return { state: "installed_unchanged", revision: { ...record, source: "bundled" } };
    } catch { return { state: "unavailable", reason: "CORRUPT_INSTALLATION" }; }
  }

  /** Product operations compare both pins under the same authoring lock. No nested locks. */
  async request(input: SkillHubRequest, signal?: AbortSignal, beforeCommit?: () => Promise<void>): Promise<SkillHubResult> {
    const request = validateSkillHubRequest(input);
    const cancelled = (): void => { if (signal?.aborted) throw new SkillHubContractError("CANCELLED"); };
    cancelled();
    if (request.action === "list") {
      await this.rootExists(); // Invalid root is a whole-inventory failure, not absence.
      await ownedDirectory(BUNDLED.directory);
      const entries = [];
      for (const record of this.list("bundled")) {
        let sourceState: "available" | "unavailable" = "available";
        try { await this.sourceBytes(record.source, record.id, record.version); } catch { sourceState = "unavailable"; }
        entries.push({ target: { ...record, source: "bundled" as const }, sourceState, installed: await this.inspectInstalled(record.id) });
      }
      cancelled();
      return { ok: true, action: "list", source: "bundled", scope: "USER", entries };
    }
    if (request.action === "preview") {
      const content = (await this.sourceBytes(request.source, request.id, request.version)).toString("utf8");
      const target: SkillHubTarget = { ...this.entry(request.source, request.id, request.version).record, source: "bundled" };
      const installed = await this.inspectInstalled(request.id);
      cancelled();
      return { ok: true, action: "preview", scope: "USER", target, installed, content };
    }
    const { target } = request;
    const pinned = this.entry(target.source, target.id, target.version).record;
    if (pinned.sha256 !== target.sha256) throw new SkillHubContractError("CONFLICT");
    cancelled();
    await this.rootDirectory();
    let committed: SkillHubResult | undefined;
    try {
      return await withStoreMutationLock(this.root, ".skills.lock", async () => {
        const verify = async (): Promise<Buffer> => {
          await beforeCommit?.();
          cancelled();
          const bytes = await this.sourceBytes(target.source, target.id, target.version);
          const installed = await this.inspectInstalled(target.id);
          if (installed.state === "locally_modified") throw new SkillHubContractError("MODIFIED_INSTALLATION");
          if (installed.state === "unavailable") throw new SkillHubContractError(installed.reason);
          if (request.action === "install" ? installed.state !== "not_installed"
            : installed.state !== "installed_unchanged" || !sameRevision(installed.revision, request.expectedInstalled)) throw new SkillHubContractError("CONFLICT");
          cancelled();
          return bytes;
        };
        const bytes = await verify();
        const directory = join(this.root, target.id);
        if (request.action === "remove") {
          // Renaming the entire verified directory is the removal commit point.
          const removed = join(this.root, `.removed-${randomUUID()}`);
          await verify();
          cancelled();
          await rename(directory, removed);
          committed = { ok: true, action: "remove", scope: "USER", target, previous: request.expectedInstalled, current: null };
          await unlink(receiptPath(this.root, request.expectedInstalled)).catch(() => undefined);
          await unlink(join(removed, "SKILL.md")).then(() => rmdir(removed)).catch(() => undefined);
        } else if (request.action === "install") {
          const temporary = join(this.root, `.install-${randomUUID()}`);
          await mkdir(temporary, { mode: 0o700 });
          try {
            await writeNew(join(temporary, "SKILL.md"), bytes);
            await publishWithReceipt(this.root, target, join(temporary, "SKILL.md"), async () => {
              await verify(); cancelled(); await rename(temporary, directory);
            });
            committed = { ok: true, action: "install", scope: "USER", target, previous: null, current: target };
          } finally {
            await unlink(join(temporary, "SKILL.md")).catch(() => undefined);
            await rmdir(temporary).catch(() => undefined);
          }
        } else {
          const temporary = join(this.root, `.skill-${randomUUID()}`);
          try {
            await writeNew(temporary, bytes);
            await publishWithReceipt(this.root, target, temporary, async () => {
              await verify(); cancelled(); await rename(temporary, join(directory, "SKILL.md"));
            });
            committed = { ok: true, action: "update", scope: "USER", target, previous: request.expectedInstalled, current: target };
            await unlink(receiptPath(this.root, request.expectedInstalled)).catch(() => undefined);
          } finally { await unlink(temporary).catch(() => undefined); }
        }
        return committed;
      });
    } catch (error) {
      // A lock-cleanup error after commit must not invite the caller to repeat a write.
      if (committed) return committed;
      throw error;
    }
  }

  async install(source: string, id: string, version: string): Promise<Skill> {
    const bytes = await this.sourceBytes(source, id, version);
    await this.rootDirectory();
    return withStoreMutationLock(this.root, ".skills.lock", async () => {
      const directory = join(this.root, id);
      await mkdir(directory, { mode: 0o700 }); // EEXIST refuses pre-existing user skills.
      const temporary = join(this.root, `.skill-${randomUUID()}`);
      try {
        await writeNew(temporary, bytes);
        // Publish exclusively: a file added to the new directory must never be overwritten.
        await publishWithReceipt(this.root, this.entry(source, id, version).record, temporary, () => link(temporary, join(directory, "SKILL.md")));
      }
      catch (error) { await rmdir(directory).catch(() => undefined); throw error; }
      finally { await unlink(temporary).catch(() => undefined); }
      return (await this.installed(id)).skill;
    });
  }

  async update(source: string, id: string, version: string, expectedInstalled?: SkillHubEntry): Promise<Skill> {
    await this.rootDirectory();
    return withStoreMutationLock(this.root, ".skills.lock", async () => {
      const bytes = await this.sourceBytes(source, id, version);
      const current = await this.installed(id);
      if (expectedInstalled && !sameRevision(current.record, expectedInstalled)) throw new SkillHubContractError("CONFLICT");
      if (current.record.source !== source) throw new Error("Skill source changed; refusing to replace it.");
      if (current.record.version === version) return current.skill;
      const oldParts = current.record.version.split(".").map(Number);
      const newParts = version.split(".").map(Number);
      if (!newParts.some((part, index) => part > oldParts[index] && newParts.slice(0, index).every((earlier, previous) => earlier === oldParts[previous]))) throw new Error("Skill update cannot downgrade an installed version.");
      const directory = join(this.root, id);
      if ((await readdir(directory)).some((name) => name !== "SKILL.md")) throw new Error("Refusing to update a skill containing other files.");
      const temporary = join(directory, `.skill-${randomUUID()}`);
      try {
        await writeNew(temporary, bytes);
        await publishWithReceipt(this.root, this.entry(source, id, version).record, temporary, () => rename(temporary, join(directory, "SKILL.md")));
        await unlink(receiptPath(this.root, current.record)).catch(() => undefined);
      } finally { await unlink(temporary).catch((error: NodeJS.ErrnoException) => { if (error.code !== "ENOENT") throw error; }); }
      return (await this.installed(id)).skill;
    });
  }

  async remove(id: string, expectedInstalled?: SkillHubEntry): Promise<void> {
    if (!isSafeSkillId(id)) throw new Error("Invalid skill ID.");
    await this.rootDirectory();
    return withStoreMutationLock(this.root, ".skills.lock", async () => {
      const current = await this.installed(id);
      if (expectedInstalled && !sameRevision(current.record, expectedInstalled)) throw new SkillHubContractError("CONFLICT");
      const directory = join(this.root, id);
      if ((await readdir(directory)).some((name) => name !== "SKILL.md")) throw new Error("Refusing to remove a skill containing other files.");
      await unlink(join(directory, "SKILL.md"));
      await rmdir(directory);
      await unlink(receiptPath(this.root, current.record)).catch(() => undefined);
    });
  }
}
