import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { cp, link, lstat, mkdir, mkdtemp, readFile, readdir, rm, symlink, unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import test, { type TestContext } from "node:test";
import { createExtensionManagementService } from "../../dist/extension-management.js";
import { SkillHub } from "../../dist/skill-hub.js";
import { SkillManager } from "../../dist/skill-management.js";
import { withStoreMutationLock } from "../../dist/store-mutation-lock.js";
import type { SkillHubRequest, SkillHubResult, SkillHubTarget } from "../../dist/extension-management-contracts.js";

const list = { action: "list", source: "bundled", scope: "USER" } as const;
const preview = (version = "1.0.0") => ({ action: "preview", source: "bundled", scope: "USER", id: "quick-notes", version } as const);
const install = (target: SkillHubTarget): SkillHubRequest => ({ action: "install", scope: "USER", target, expectedInstalled: null, confirmed: true });
const remove = (target: SkillHubTarget): SkillHubRequest => ({ action: "remove", scope: "USER", target, expectedInstalled: target, confirmed: true });
const fail = (code: string) => ({ ok: false, error: { code } });
function inspected(result: SkillHubResult) { assert.ok(result.ok && result.action === "preview"); return result; }
async function fixture(t: TestContext) {
  const root = await mkdtemp(join(tmpdir(), "dragons-extension-"));
  const directory = join(root, "skills");
  const service = createExtensionManagementService(directory);
  t.after(async () => { await service.close(); await rm(root, { recursive: true, force: true }); });
  return { root, directory, service };
}

test("inventory and exact verified preview are read-only; malformed and unsupported requests stay finite", async (t) => {
  const { directory, service } = await fixture(t);
  const inventory = await service.request(list); assert.ok(inventory.ok && inventory.action === "list");
  assert.equal(inventory.entries.length, 2);
  assert.ok(inventory.entries.every((entry) => entry.sourceState === "available" && entry.installed.state === "not_installed"));
  const first = inspected(await service.request(preview()));
  assert.equal(createHash("sha256").update(first.content).digest("hex"), first.target.sha256);
  await assert.rejects(lstat(directory), { code: "ENOENT" });
  for (const [input, code] of [[{ ...list, path: directory }, "INVALID_MESSAGE"], [{ ...list, source: "remote" }, "UNSUPPORTED_SOURCE"],
    [{ ...list, scope: "PROJECT" }, "UNSUPPORTED_SCOPE"], [{ ...preview(), id: "missing" }, "NOT_FOUND"],
    [{ ...install(first.target), confirmed: false }, "CONFIRMATION_REQUIRED"]] as const) assert.deepEqual(await service.request(input), fail(code));
  await assert.rejects(lstat(directory), { code: "ENOENT" });
});

test("matching catalog bytes do not grant the Hub ownership of a USER document", async (t) => {
  const { directory, service } = await fixture(t);
  const first = inspected(await service.request(preview()));
  const next = inspected(await service.request(preview("1.1.0")));
  await new SkillManager(directory).create(first.target.id, first.content);
  const unmanaged = { state: "locally_modified", reason: "UNMANAGED" };
  assert.deepEqual(inspected(await service.request(preview())).installed, unmanaged);
  const inventory = await service.request(list);
  assert.ok(inventory.ok && inventory.action === "list");
  for (const entry of inventory.entries) assert.deepEqual(entry.installed, unmanaged);
  const update = { action: "update", scope: "USER", target: next.target, expectedInstalled: first.target, confirmed: true } as const;
  for (const request of [install(first.target), update, remove(first.target)]) {
    assert.deepEqual(await service.request(request), fail("MODIFIED_INSTALLATION"));
  }
  const hub = new SkillHub(directory);
  assert.deepEqual(await hub.listInstalled(), []);
  await assert.rejects(hub.update("bundled", first.target.id, next.target.version));
  await assert.rejects(hub.remove(first.target.id));
  assert.equal(await readFile(join(directory, first.target.id, "SKILL.md"), "utf8"), first.content);
});

test("authoring a byte-identical replacement after a real install does not inherit its receipt", async (t) => {
  const { directory, service } = await fixture(t);
  const first = inspected(await service.request(preview()));
  assert.ok((await service.request(install(first.target))).ok);
  assert.equal((await new SkillHub(directory).inspectInstalled(first.target.id)).state, "installed_unchanged");
  await new SkillManager(directory).edit(first.target.id, first.content, first.target.sha256);
  assert.deepEqual(await service.request(remove(first.target)), fail("MODIFIED_INSTALLATION"));
  assert.equal(await readFile(join(directory, first.target.id, "SKILL.md"), "utf8"), first.content);
});

test("pinned lifecycle refuses stale revision, same version and downgrade; independent roots remain absent", async (t) => {
  const { root, directory, service } = await fixture(t);
  const first = inspected(await service.request(preview())); const next = inspected(await service.request(preview("1.1.0")));
  assert.equal((await service.request(install(first.target))).ok, true);
  assert.deepEqual(await service.request(install(first.target)), fail("CONFLICT"));
  const update = { action: "update", scope: "USER", target: next.target, expectedInstalled: first.target, confirmed: true } as const;
  assert.deepEqual(await service.request({ ...update, expectedInstalled: next.target }), fail("CONFLICT"));
  assert.equal((await service.request(update)).ok, true);
  assert.deepEqual(await service.request(update), fail("CONFLICT"));
  assert.deepEqual(await service.request(remove(first.target)), fail("CONFLICT"));
  assert.deepEqual(await service.request({ ...update, target: first.target, expectedInstalled: next.target }), fail("CONFLICT"));
  await assert.rejects(new SkillHub(directory).remove("quick-notes", first.target), { code: "CONFLICT" });
  assert.equal((await service.request(remove(next.target))).ok, true);
  assert.deepEqual(await readdir(directory), []);
  const other = createExtensionManagementService(join(root, "other-profile")); t.after(() => other.close());
  assert.equal(inspected(await other.request(preview())).installed.state, "not_installed");
  await assert.rejects(lstat(join(root, "other-profile")), { code: "ENOENT" });
});

for (const kind of ["changed", "foreign", "missing", "symlink", "hardlink", "oversized"] as const) {
  test(`inventory preserves every entry and mutation refuses ${kind} installation without data loss`, async (t) => {
    const { root, directory, service } = await fixture(t);
    const first = inspected(await service.request(preview()));
    await service.request(install(first.target));
    const path = join(directory, "quick-notes", "SKILL.md"); const original = await readFile(path);
    const outside = join(root, "outside"); await writeFile(outside, original);
    if (kind === "changed") await writeFile(path, "local custom notes");
    if (kind === "foreign") await writeFile(join(directory, "quick-notes", "keep.txt"), "Keep.");
    if (["missing", "symlink", "hardlink"].includes(kind)) await unlink(path);
    if (kind === "symlink") await symlink(outside, path);
    if (kind === "hardlink") await link(outside, path);
    if (kind === "oversized") await writeFile(path, "x".repeat(16_385));
    const result = await service.request(list); assert.ok(result.ok && result.action === "list");
    assert.equal(result.entries.length, 2);
    const modified = ["changed", "foreign"].includes(kind);
    assert.ok(result.entries.every((entry) => entry.installed.state === (modified ? "locally_modified" : "unavailable")));
    assert.deepEqual(await service.request(remove(first.target)), fail(modified ? "MODIFIED_INSTALLATION" : "CORRUPT_INSTALLATION"));
    assert.deepEqual(await readFile(outside), original);
    if (kind === "changed") assert.equal(await readFile(path, "utf8"), "local custom notes");
    if (kind === "foreign") assert.equal(await readFile(join(directory, "quick-notes", "keep.txt"), "utf8"), "Keep.");
  });
}

test("invalid root is an explicit failure rather than an empty inventory", async (t) => {
  const { root, directory, service } = await fixture(t);
  await mkdir(join(root, "outside")); await symlink(join(root, "outside"), directory);
  assert.deepEqual(await service.request(list), fail("UNAVAILABLE"));
  assert.deepEqual(await service.request(preview()), fail("UNAVAILABLE"));
  assert.deepEqual(await readdir(join(root, "outside")), []);
});

test("shared authoring lock, concurrent admission and close drain fail closed before commit", async (t) => {
  const { directory, service } = await fixture(t);
  const target = inspected(await service.request(preview())).target;
  await mkdir(directory);
  await withStoreMutationLock(directory, ".skills.lock", async () => {
    assert.deepEqual(await service.request(install(target)), fail("BUSY"));
  });
  let entered!: () => void; const started = new Promise<void>((resolve) => { entered = resolve; });
  let release!: () => void; const gate = new Promise<void>((resolve) => { release = resolve; });
  const pending = service.request(install(target), undefined, async () => { entered(); await gate; });
  await started;
  assert.deepEqual(await service.request(list), fail("BUSY"));
  await assert.rejects(new SkillManager(directory).create("other", "---\nname: Other\ndescription: Other notes\n---\nKeep.\n"), /busy/);
  const other = createExtensionManagementService(directory); t.after(() => other.close());
  assert.deepEqual(await other.request(install(target)), fail("BUSY"));
  let drained = false; const closed = service.close().then(() => { drained = true; });
  assert.deepEqual(await service.request(list), fail("CLOSED")); assert.equal(drained, false);
  release(); assert.deepEqual(await pending, fail("CANCELLED")); await closed;
  assert.deepEqual(await readdir(directory), []);
});

for (const action of ["install", "update", "remove"] as const) {
  test(`late precommit cancellation of ${action} preserves prior state and cleans staging`, async (t) => {
    const { directory, service } = await fixture(t);
    const first = inspected(await service.request(preview())).target;
    const next = inspected(await service.request(preview("1.1.0"))).target;
    if (action !== "install") await service.request(install(first));
    const before = action === "install" ? [] : await readdir(directory);
    const controller = new AbortController(); let checks = 0;
    const request = action === "install" ? install(first) : action === "remove" ? remove(first)
      : { action, scope: "USER", target: next, expectedInstalled: first, confirmed: true } as const;
    assert.deepEqual(await service.request(request, controller.signal, async () => { if (++checks === 2) controller.abort(); }), fail("CANCELLED"));
    assert.equal(checks, 2);
    assert.deepEqual(await readdir(directory), before);
    assert.deepEqual(inspected(await service.request(preview())).installed, action === "install" ? { state: "not_installed" } : { state: "installed_unchanged", revision: first });
  });
}

test("late cancellation of a reinstall preserves the archived document and previous receipt", async (t) => {
  const { directory, service } = await fixture(t);
  const first = inspected(await service.request(preview()));
  assert.ok((await service.request(install(first.target))).ok);
  const archiveId = await new SkillManager(directory).archive(first.target.id, first.target.sha256);
  const before = await readdir(directory);
  const slot = before.find(name => /^\.hub-[a-f0-9]{64}$/.test(name));
  assert.ok(slot);
  const receipt = await readFile(join(directory, slot));
  const controller = new AbortController(); let checks = 0;
  const result = await service.request(install(first.target), controller.signal, async () => { if (++checks === 2) controller.abort(); });
  assert.deepEqual(result, fail("CANCELLED"));
  assert.deepEqual(await readdir(directory), before);
  assert.deepEqual(await readFile(join(directory, slot)), receipt);
  assert.equal(await readFile(join(directory, ".archive", first.target.id, archiveId, "SKILL.md"), "utf8"), first.content);
  assert.deepEqual(inspected(await service.request(preview())).installed, { state: "not_installed" });
  assert.ok((await service.request(install(first.target))).ok);
});

test("external edit before the final Hub validation is detected", async (t) => {
  const { directory, service } = await fixture(t);
  const first = inspected(await service.request(preview())).target; const next = inspected(await service.request(preview("1.1.0"))).target;
  await service.request(install(first)); let checks = 0;
  const before = await readdir(directory);
  const path = join(directory, "quick-notes", "SKILL.md");
  const result = await service.request({ action: "update", scope: "USER", target: next, expectedInstalled: first, confirmed: true }, undefined,
    async () => { if (++checks === 2) await writeFile(path, "Keep this user edit."); });
  assert.deepEqual(result, fail("MODIFIED_INSTALLATION")); assert.equal(await readFile(path, "utf8"), "Keep this user edit.");
  assert.deepEqual(await readdir(directory), before);
});

test("isolated bundled source corruption stays per-entry and preview/install reject changed bytes", async (t) => {
  const { root } = await fixture(t);
  const sandbox = join(root, "package");
  await cp(new URL("../../dist", import.meta.url), join(sandbox, "dist"), { recursive: true });
  await cp(new URL("../../catalog", import.meta.url), join(sandbox, "catalog"), { recursive: true });
  await writeFile(join(sandbox, "package.json"), JSON.stringify({ type: "module" }));
  const module = await import(pathToFileURL(join(sandbox, "dist", "extension-management.js")).href) as typeof import("../../dist/extension-management.js");
  const service = module.createExtensionManagementService(join(root, "isolated-skills")); t.after(() => service.close());
  const target = inspected(await service.request(preview())).target;
  await writeFile(join(sandbox, "catalog", "skills", "quick-notes", "1.0.0", "SKILL.md"), "changed");
  const inventory = await service.request(list); assert.ok(inventory.ok && inventory.action === "list");
  assert.deepEqual(inventory.entries.map((entry) => entry.sourceState), ["unavailable", "available"]);
  assert.deepEqual(await service.request(preview()), fail("SOURCE_CHANGED"));
  assert.deepEqual(await service.request(install(target)), fail("SOURCE_CHANGED"));
  await assert.rejects(lstat(join(root, "isolated-skills", "quick-notes")), { code: "ENOENT" });
});
