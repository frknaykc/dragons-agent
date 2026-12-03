import assert from "node:assert/strict";
import { lstat, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { parseCliCommand } from "../../dist/cli/commands.js";
import { parseSkillsHubCommand, runSkillsHubCommand } from "../../dist/cli/skills-hub-command.js";
import { SkillHub } from "../../dist/skill-hub.js";

test("startup parser admits only strict Skills Hub grammar", () => {
  assert.equal(parseCliCommand(["skills", "hub", "list"]).kind, "skills-hub");
  for (const args of [["list", "--yes"], ["show", "bundled", "../x", "1.0.0"], ["list", "--scope", "project"],
    ["install", "bundled", "quick-notes", "1.0.0", "--yes", "--yes"], ["update", "bundled", "quick-notes", "1.1.0", "--expected-version", "1.0.0"]]) {
    assert.throws(() => parseCliCommand(["skills", "hub", ...args]));
  }
});

test("Hub CLI requires pins without stdin; decline and cancellation preserve absence", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "dragons-hub-cli-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const directory = join(root, "skills");
  let output = "";
  const base = { directory, write: (text: string) => { output += text; } };
  const args = ["install", "bundled", "quick-notes", "1.0.0"];
  assert.deepEqual(await runSkillsHubCommand({ ...base, command: parseSkillsHubCommand([...args, "--yes"]) }), { ok: false, error: { code: "CONFIRMATION_REQUIRED" } });
  assert.deepEqual(await runSkillsHubCommand({ ...base, command: parseSkillsHubCommand(args), interactive: true, confirm: async () => false }), { ok: false, error: { code: "CANCELLED" } });
  const controller = new AbortController();
  assert.deepEqual(await runSkillsHubCommand({ ...base, command: parseSkillsHubCommand(args), interactive: true, signal: controller.signal,
    confirm: async () => { controller.abort(); return true; } }), { ok: false, error: { code: "CANCELLED" } });
  await assert.rejects(lstat(directory), { code: "ENOENT" });
  const target = new SkillHub(directory).list()[0]!;
  assert.equal((await runSkillsHubCommand({ ...base, command: parseSkillsHubCommand([...args, "--sha256", target.sha256, "--yes"]) })).ok, true);
  assert.match(output, /install committed/);
});
