import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import test from "node:test";
import { createExtensionManagementService } from "../../dist/extension-management.js";
import { SkillManager } from "../../dist/skill-management.js";

const document = "---\nname: Authored\ndescription: Contention fixture\n---\nPreserve authored bytes.\n";

for (const action of ["create", "edit", "archive", "delete"] as const) {
  test(`actual ${action} in another process refuses the Hub lock; cancellation preserves bytes and releases ownership`, async (t) => {
    const root = await mkdtemp(join(tmpdir(), "dragons-hub-contention-"));
    const directory = join(root, "skills");
    const service = createExtensionManagementService(directory);
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    t.after(async () => { release(); await service.close(); await rm(root, { recursive: true, force: true }); });
    const manager = new SkillManager(directory);
    const authored = await manager.create("authored", document);
    const preview = await service.request({ action: "preview", source: "bundled", scope: "USER", id: "quick-notes", version: "1.0.0" });
    assert.ok(preview.ok && preview.action === "preview");
    let enter!: () => void;
    const entered = new Promise<void>((resolve) => { enter = resolve; });
    const abort = new AbortController();
    const pending = service.request({ action: "install", scope: "USER", target: preview.target, expectedInstalled: null, confirmed: true }, abort.signal,
      async () => { enter(); await gate; });
    await entered;
    const script = `import { SkillManager } from ${JSON.stringify(new URL("../../dist/skill-management.js", import.meta.url).href)};
      const manager = new SkillManager(process.argv[1]);
      try { await manager.${action}(${action === "create" ? '"quick-notes", process.argv[2]' : action === "edit" ? '"authored", process.argv[2], process.argv[3]' : '"authored", process.argv[3]'}); process.exitCode = 2; }
      catch (error) { if (!/busy/.test(error.message)) throw error; console.log("BUSY"); }`;
    const { stdout } = await promisify(execFile)(process.execPath, ["--input-type=module", "-e", script, directory, document, authored.digest], {
      env: { PATH: process.env.PATH, TMPDIR: tmpdir(), HOME: root, USERPROFILE: root, XDG_CONFIG_HOME: join(root, "config") }, timeout: 10_000,
    });
    assert.equal(stdout.trim(), "BUSY");
    assert.equal(await readFile(join(directory, "authored", "SKILL.md"), "utf8"), document);
    abort.abort(); release();
    assert.deepEqual(await pending, { ok: false, error: { code: "CANCELLED" } });
    assert.deepEqual(await readdir(directory), ["authored"]);
    // Actual authoring succeeds after cancellation; stale install cannot adopt it.
    await manager.create("quick-notes", document);
    assert.deepEqual(await service.request({ action: "install", scope: "USER", target: preview.target, expectedInstalled: null, confirmed: true }),
      { ok: false, error: { code: "MODIFIED_INSTALLATION" } });
    assert.equal(await readFile(join(directory, "quick-notes", "SKILL.md"), "utf8"), document);
  });
}

test("simultaneous actual authoring and Hub install admit at most one writer for the same ID", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "dragons-hub-writers-"));
  const service = createExtensionManagementService(root);
  t.after(async () => { await service.close(); await rm(root, { recursive: true, force: true }); });
  const preview = await service.request({ action: "preview", source: "bundled", scope: "USER", id: "quick-notes", version: "1.0.0" });
  assert.ok(preview.ok && preview.action === "preview");
  const [authored, hub] = await Promise.all([
    new SkillManager(root).create("quick-notes", document).then(() => true, () => false),
    service.request({ action: "install", scope: "USER", target: preview.target, expectedInstalled: null, confirmed: true }),
  ]);
  assert.equal(Number(authored) + Number(hub.ok), 1);
  assert.equal(await readFile(join(root, "quick-notes", "SKILL.md"), "utf8"), authored ? document : preview.content);
  const entries = await readdir(root);
  assert.deepEqual(entries.filter(name => !/^\.hub-[a-f0-9]{64}$/.test(name)), ["quick-notes"]);
  assert.equal(entries.length, hub.ok ? 2 : 1);
});
