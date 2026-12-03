import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { link, lstat, mkdir, mkdtemp, readFile, readdir, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { Readable } from "node:stream";
import test, { type TestContext } from "node:test";
import { main } from "../../dist/cli.js";
import { parseCliCommand } from "../../dist/cli/commands.js";
import { createSessionStore } from "../../dist/session-store.js";
import { SkillHub } from "../../dist/skill-hub.js";
import { createSkillsContext } from "../../dist/skills.js";

const text = "---\nname: Draft\ndescription: Manual fixture.\n---\nA user-authored note.\n";
const digest = (s: string) => createHash("sha256").update(s).digest("hex");
async function fixture(t: TestContext) {
  const root = await realpath(await mkdtemp(join(tmpdir(), "dragons-cli-author-")));
  t.after(() => rm(root, { recursive: true, force: true }));
  const workspace = join(root, "workspace"), skills = join(root, "skills"), sessions = join(root, "sessions");
  await mkdir(workspace);
  const draft = join(workspace, "manual draft.md"); await writeFile(draft, text);
  let output = "";
  const run = async (argv: string[], tty = false) => {
    output = "";
    await main(["skills", ...argv], { workingDirectory: workspace, configPath: join(root, "config.json"), skillsDirectory: skills,
      sessionDirectory: sessions, input: new Readable({ read() { throw new Error("stdin was read"); } }),
      terminal: { inputIsTTY: tty, outputIsTTY: tty }, write: s => { output += s; } });
    return output;
  };
  return { root, workspace, skills, sessions, draft, run, output: () => output };
}
const file = ["--file", "manual draft.md"];
const expected = (s: string) => ["--expected-digest", digest(s)];
const save = (s: string) => ["--save", digest(s)];

async function executable(f: Awaited<ReturnType<typeof fixture>>, args: string[]) {
  const child = spawn(process.execPath, [resolve("dist/cli.js"), "skills", ...args], {
    cwd: f.workspace, env: { HOME: f.root, USERPROFILE: f.root, APPDATA: f.root, XDG_CONFIG_HOME: f.root }, stdio: "pipe" });
  let output = ""; child.stdout.on("data", chunk => { output += chunk; }); child.stderr.on("data", chunk => { output += chunk; });
  const timer = setTimeout(() => child.kill(), 10_000);
  try {
    const code = await new Promise<number | null>((ok, fail) => { child.on("close", ok); child.on("error", fail); });
    return { output, code };
  } finally { clearTimeout(timer); child.stdin.destroy(); }
}

test("strict authoring grammar rejects incomplete, repeated or mismatched consent, raw input and unsafe paths", () => {
  for (const argv of [["create", "note", ...file], ["create", "USER", "note", ...file], ["create", "user", "note"],
    ["create", "user", "../note", ...file], ["create", "user", "sk-secret-id", ...file], ["create", "user", "note", "--file", "-"],
    ["create", "user", "note", "--file", "a/../x"], ["create", "user", "note", "--file", "/x"], ["create", "user", "note", ...file, "--yes"],
    ["validate", "user", "note", ...file, ...save(text)], ["create", "user", "note", ...file, ...file], ["create", "user", "note", ...file, "--save", "unbound"],
    ["edit", "user", "note", ...file, ...save(text)], ["edit", "user", "note", ...file, ...expected(text)], ["edit", "user", "note", ...file, ...expected(text), ...save(text), "--confirm"],
    ["delete", "user", "note", "--confirm"], ["archive", "user", "note", ...expected(text)], ["delete", "user", "note", ...file]]) {
    assert.throws(() => parseCliCommand(["skills", ...argv]), /dragons skills validate/);
  }
});

test("malformed, non-UTF8, oversized and credential-bearing drafts never reach disk or output; safe previews round trip controls", async t => {
  const f = await fixture(t); const proposed = ["create", "user", "note", ...file];
  const marker = "synthetic-never-print-this";
  for (const value of ["not metadata", Buffer.from([0xff]), text + "🙂".repeat(4_100), text + `password=${marker}\n`]) {
    await writeFile(f.draft, value);
    await assert.rejects(f.run([...proposed, ...save(value.toString())]), (e: Error) => !e.message.includes(marker) && !e.message.includes(f.root));
    assert.equal(f.output(), ""); await assert.rejects(lstat(f.skills), { code: "ENOENT" });
  }
  const escaped = text + "café\u001b[31m\t\r\u202e\u009b\n\n"; await writeFile(f.draft, escaped);
  const preview = await f.run(proposed);
  assert.doesNotMatch(preview, /[\u001b\u009b\u202e\r]/u);
  assert.equal(JSON.parse(preview.match(/SKILL\.md \(JSON string\): (.+)/)![1]!), escaped);
  const dir = join(f.skills, "note"); await mkdir(dir, { recursive: true }); await writeFile(join(dir, "SKILL.md"), text + `password=${marker}`);
  for (const operation of [["validate"], ["edit", ...file], ["archive"], ["delete"]]) {
    await assert.rejects(f.run([operation[0]!, "user", "note", ...operation.slice(1)]), /Credential-like/); assert.equal(f.output(), "");
  }
  await writeFile(join(dir, "SKILL.md"), `---\nname: Draft\ndescription: password=${marker}\n---\n\u001b[31mBody\rpassword=${marker}\n`);
  for (const args of [["show", "note"], ["list"]]) {
    const shown = await f.run(args); assert.match(shown, /\[REDACTED\]/); assert.ok(!shown.includes(marker)); assert.doesNotMatch(shown, /[\r\u001b]/);
  }
});

test("PROJECT creation refuses a full discovery budget even when candidate directories are malformed", async t => {
  const f = await fixture(t); const root = join(f.workspace, ".dragons", "skills"); await mkdir(root, { recursive: true });
  await Promise.all(Array.from({ length: 32 }, (_, i) => mkdir(join(root, `skill-${i}`))));
  await assert.rejects(f.run(["create", "project", "new-note", ...file, ...save(text)]), /limit/);
  assert.equal((await readdir(root)).length, 32);
});

test("a FIFO is never opened as a draft or as an installed revision", { skip: process.platform === "win32" }, async t => {
  const f = await fixture(t); const dir = join(f.workspace, ".dragons", "skills", "note"); await mkdir(dir, { recursive: true });
  execFileSync("mkfifo", [join(f.workspace, "draft.fifo"), join(dir, "SKILL.md")]);
  for (const args of [["--file", "draft.fifo"], []]) {
    const result = await executable(f, ["validate", "project", "note", ...args]);
    assert.equal(result.code, 1); assert.match(result.output, /Skill authoring refused/); assert.ok(!result.output.includes(f.root));
  }
});

test("foreign files, an existing ID and the shared Hub lock fail closed", async t => {
  const f = await fixture(t); const id = "note"; const dir = join(f.skills, id), installed = join(dir, "SKILL.md");
  await f.run(["create", "user", id, ...file, ...save(text)]);
  await assert.rejects(f.run(["create", "user", id, ...file, ...save(text)]), /already exists/);
  const extra = join(dir, "foreign"); await writeFile(extra, "owned elsewhere");
  const mutations = [["edit", ...file, ...expected(text), ...save(text)], ["archive", ...expected(text), "--confirm"], ["delete", ...expected(text), "--confirm"]];
  for (const [action, ...args] of mutations) await assert.rejects(f.run([action!, "user", id, ...args]));
  assert.equal(await readFile(extra, "utf8"), "owned elsewhere"); await rm(extra);
  const lock = join(f.skills, ".skills.lock"); await writeFile(lock, "held by Hub");
  for (const [action, ...args] of mutations) await assert.rejects(f.run([action!, "user", id, ...args]), /busy/);
  assert.equal(await readFile(lock, "utf8"), "held by Hub"); assert.equal(await readFile(installed, "utf8"), text);
});

test("a real Hub update and CLI save cannot both replace the same reviewed digest", async t => {
  const f = await fixture(t); const id = "quick-notes", hub = new SkillHub(f.skills);
  const initial = await hub.install("bundled", id, "1.0.0");
  assert.ok((await f.run(["edit", "user", id, ...file])).includes(initial.digest));
  const edits = await Promise.allSettled([hub.update("bundled", id, "1.1.0"), f.run(["edit", "user", id, ...file, "--expected-digest", initial.digest, ...save(text)])]);
  assert.equal(edits.filter(e => e.status === "fulfilled").length, 1);
  const final = await readFile(join(f.skills, id, "SKILL.md"), "utf8");
  assert.equal(digest(final), edits[0]!.status === "fulfilled" ? edits[0]!.value.digest : digest(text));
});

test("draft links, PROJECT metadata/root links, skill links and archive redirects cannot cross the workspace", async t => {
  const f = await fixture(t); const outside = join(f.root, "outside"); await mkdir(outside); await writeFile(join(outside, "doc"), text);
  const create = (p: string) => f.run(["create", "project", "note", "--file", p, ...save(text)]);
  await symlink(outside, join(f.workspace, "link"), "dir"); await symlink(join(outside, "doc"), join(f.workspace, "link.md"));
  await link(join(outside, "doc"), join(f.workspace, "hard.md"));
  for (const path of ["link/doc", "link.md", "hard.md"]) await assert.rejects(create(path));
  const metadata = join(f.workspace, ".dragons"), root = join(metadata, "skills");
  await symlink(outside, metadata, "dir"); await assert.rejects(create("manual draft.md")); await rm(metadata);
  await mkdir(metadata); await symlink(outside, root, "dir"); await assert.rejects(create("manual draft.md")); await rm(root);
  await mkdir(root); await symlink(outside, join(root, "note"), "dir"); await assert.rejects(create("manual draft.md")); await rm(join(root, "note"));
  await create("manual draft.md"); await symlink(outside, join(root, ".archive"), "dir");
  await assert.rejects(f.run(["archive", "project", "note", ...expected(text), "--confirm"]));
  const installed = join(root, "note", "SKILL.md"); assert.equal(await readFile(installed, "utf8"), text);
  await rm(installed); await symlink(join(outside, "doc"), installed);
  for (const action of ["validate", "delete", "edit"]) {
    await assert.rejects(f.run([action, "project", "note", ...(action === "delete" ? [...expected(text), "--confirm"] : action === "edit" ? [...file, ...expected(text), ...save(text)] : [])]));
    assert.equal(f.output(), "");
  }
  assert.deepEqual(await readdir(outside), ["doc"]); assert.equal(await readFile(join(outside, "doc"), "utf8"), text);
});

test("real CLI previews exact bytes on TTY and non-TTY; save, selection, edit, archive and delete are separate", async t => {
  const f = await fixture(t); const id = "review-note";
  const store = createSessionStore(f.sessions);
  const session = await store.create({ workingDirectory: f.workspace, provider: "openai-api", model: "fixture" });
  const currentSession = async () => (await store.load(session.id))!.skills ?? [];
  const call = (action: string, ...args: string[]) => f.run([action, "project", id, ...args]);
  const first = await call("validate", ...file); assert.ok(first.includes(digest(text)) && first.includes("user-authored note"));
  assert.match(await f.run(["create", "project", id, ...file], true), /Preview/);
  const directory = join(f.workspace, ".dragons", "skills"), installed = join(directory, id, "SKILL.md");
  await assert.rejects(lstat(join(f.workspace, ".dragons")), { code: "ENOENT" });
  await call("create", ...file, ...save(text)); assert.equal(await readFile(installed, "utf8"), text);
  assert.ok((await call("validate")).includes(digest(text)));
  assert.deepEqual(await currentSession(), []);
  await f.run(["activate", id, "project", "--session", session.id]); assert.equal((await currentSession())[0]?.digest, digest(text));
  const second = text + "Revision 2.\n"; await writeFile(f.draft, second);
  const review = await call("edit", ...file); assert.ok([digest(text), digest(second)].every(d => review.includes(d)));
  await assert.rejects(call("edit", ...file, ...expected(text), ...save(text))); assert.equal(await readFile(installed, "utf8"), text);
  await call("edit", ...file, ...expected(text), ...save(second));
  assert.equal((await createSkillsContext(f.skills, await currentSession(), f.workspace)).skills.length, 0);
  await assert.rejects(call("delete", ...expected(text), "--confirm"));
  await f.run(["activate", id, "project", "--session", session.id]);
  assert.match(await call("archive"), /Preview/); assert.equal(await readFile(installed, "utf8"), second);
  await call("archive", ...expected(second), "--confirm");
  assert.equal((await createSkillsContext(f.skills, await currentSession(), f.workspace)).skills.length, 0);
  const archived = join(directory, ".archive", id); const entries = await readdir(archived); assert.equal(entries.length, 1);
  assert.equal(await readFile(join(archived, entries[0]!, "SKILL.md"), "utf8"), second);
  await f.run(["create", "user", id, ...file, ...save(second)]); assert.match(await f.run(["delete", "user", id]), /Preview/);
  await f.run(["delete", "user", id, ...expected(second), "--confirm"]);
  await assert.rejects(lstat(join(f.skills, id)), { code: "ENOENT" });
});

test("compiled executable exits with an open stdin and uses only the sandbox workspace", async t => {
  const f = await fixture(t);
  const { code, output } = await executable(f, ["create", "project", "note", ...file]);
  assert.equal(code, 0, output); assert.match(output, /Preview/); assert.ok(output.includes(digest(text)));
  await assert.rejects(lstat(join(f.workspace, ".dragons")), { code: "ENOENT" });
});
