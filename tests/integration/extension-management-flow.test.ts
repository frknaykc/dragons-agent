import assert from "node:assert/strict";
import { lstat, mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import test from "node:test";
import { main } from "../../dist/cli.js";
import { SkillHub } from "../../dist/skill-hub.js";
import { createSessionStore } from "../../dist/session-store.js";
import { handleInteractiveSkillsCommand } from "../../dist/cli/skills-commands.js";
import { createSkillsContext } from "../../dist/skills.js";

test("real CLI dispatch performs pinned Hub lifecycle without providers or stdin and preserves activation semantics", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "dragons-hub-cli-flow-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const directory = join(root, "skills"); const store = createSessionStore(join(root, "sessions"));
  const session = await store.create({ provider: "local", model: "fixture", workingDirectory: root });
  const records = new SkillHub(directory).list(); const [first, next] = records;
  assert.ok(first && next);
  let output = ""; let reads = 0;
  const input = new Readable({ read() { reads++; assert.fail("Non-TTY Hub must not read stdin."); } });
  const deps = { workingDirectory: root, configPath: join(root, "config.json"), config: {}, sessionStore: store,
    skillsDirectory: directory, memoryDirectory: join(root, "memory"), input,
    terminal: { inputIsTTY: false, outputIsTTY: false }, write: (text: string) => { output += text; },
    modelFactory: () => { assert.fail("Hub must not construct a model."); }, tools: [] };
  const run = (args: string[]) => main(["skills", "hub", ...args], deps);
  await main(["--help"], deps); assert.match(output, /skills hub list/);
  await run(["list"]); await run(["show", "bundled", "quick-notes", "1.0.0"]);
  await assert.rejects(lstat(directory), { code: "ENOENT" });
  await assert.rejects(run(["install", "bundled", "quick-notes", "1.0.0", "--yes"]), /CONFIRMATION_REQUIRED/);
  await run(["install", "bundled", "quick-notes", "1.0.0", "--yes", "--sha256", first.sha256]);
  assert.deepEqual((await store.load(session.id))?.skills ?? [], []);
  await main(["skills", "activate", "quick-notes", "--session", session.id], deps);
  const references = (await store.load(session.id))!.skills!; assert.equal(references.length, 1);
  await run(["update", "bundled", "quick-notes", "1.1.0", "--yes", "--sha256", next.sha256, "--expected-version", "1.0.0", "--expected-sha256", first.sha256]);
  assert.deepEqual((await store.load(session.id))?.skills, references);
  assert.equal((await createSkillsContext(directory, references)).skills.length, 0);
  await assert.rejects(run(["remove", "bundled", "quick-notes", "1.0.0", "--yes", "--sha256", first.sha256]), /CONFLICT/);
  await run(["remove", "bundled", "quick-notes", "1.1.0", "--yes", "--sha256", next.sha256]);
  assert.deepEqual((await store.load(session.id))?.skills, references);
  await assert.rejects(lstat(join(directory, "quick-notes")), { code: "ENOENT" });
  assert.equal(reads, 0); assert.match(output, /install committed/); assert.match(output, /update committed/); assert.match(output, /remove committed/);
});

test("interactive CLI Hub stays local, explicitly confirms preview and preserves session selection", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "dragons-hub-interactive-")); t.after(() => rm(root, { recursive: true, force: true }));
  const directory = join(root, "skills"); const store = createSessionStore(join(root, "sessions"));
  let output = "";
  await main([], { workingDirectory: root, configPath: join(root, "config.json"), config: {}, sessionStore: store,
    skillsDirectory: directory, memoryDirectory: join(root, "memory"),
    input: Readable.from(["/skills hub install bundled quick-notes 1.0.0\nyes\n/skills hub nope\n/exit\n"]),
    terminal: { inputIsTTY: true, outputIsTTY: true, color: false }, write: (text) => { output += text; },
    model: { async respond() { assert.fail("Hub commands must not fall through to a model."); } }, tools: [] });
  assert.match(await readFile(join(directory, "quick-notes", "SKILL.md"), "utf8"), /Quick Notes/);
  assert.match(output, /Advisory document/); assert.match(output, /Confirm install/); assert.match(output, /install committed/); assert.match(output, /INVALID_MESSAGE/);
  assert.ok((await store.list()).every((session) => !session.skills?.length));
});

test("interactive confirmation rechecks attached saved workspace before commit", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "dragons-hub-stale-")); t.after(() => rm(root, { recursive: true, force: true }));
  const store = createSessionStore(join(root, "sessions"));
  const session = await store.create({ provider: "local", model: "fixture", workingDirectory: root });
  let output = "";
  const missing = await handleInteractiveSkillsCommand({ task: "/skills hub list", directory: join(root, "skills"), workingDirectory: root,
    session: { ...session, id: "00000000-0000-4000-8000-000000000000" }, sessionStore: store, activeSkillReferences: [], write: (text) => { output += text; } });
  assert.equal(missing.handled, true); assert.match(output, /NO_SESSION/);
  await assert.rejects(lstat(join(root, "skills")), { code: "ENOENT" });
  output = "";
  const result = await handleInteractiveSkillsCommand({ task: "/skills hub install bundled quick-notes 1.0.0", directory: join(root, "skills"),
    workingDirectory: root, session, sessionStore: store, activeSkillReferences: [], interactive: true, write: (text) => { output += text; },
    confirm: async () => { await store.save({ ...session, workingDirectory: join(root, "different") }); return true; } });
  assert.equal(result.handled, true); assert.match(output, /STALE_SESSION/);
  await assert.rejects(lstat(join(root, "skills", "quick-notes")), { code: "ENOENT" });
});
