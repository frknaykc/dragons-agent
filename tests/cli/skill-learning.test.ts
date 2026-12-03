import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { mkdir, mkdtemp, readFile, readdir, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough, Readable, Writable } from "node:stream";
import test from "node:test";
import { main } from "../../dist/cli.js";
import { createTerminalLearning, runLearningCommand } from "../../dist/cli/skills-learning-command.js";
import { createLocalAgentModel } from "../../dist/provider/local.js";
import { createProviderRegistry } from "../../dist/provider/registry.js";
import { createSkillLearningService } from "../../dist/skill-learning.js";
import { listSkills } from "../../dist/skills.js";

async function fixture(beforeResponse?: () => Promise<void>) {
  const root = await realpath(await mkdtemp(join(tmpdir(), "dragons-cli-learning-")));
  const skills = join(root, "skills"); await mkdir(join(skills, "note"), { recursive: true });
  await writeFile(join(skills, "note", "SKILL.md"), "---\nname: Note\ndescription: A fixture.\n---\nFixture instruction.\n");
  let calls = 0;
  const providers = createProviderRegistry([{ id: "fixture", label: "Fixture", defaultModel: "fixture", credentialRequirement: "none",
    capabilities: { streaming: true, toolCalls: true, toolResultContinuation: true, usageMetadata: false },
    createModel: () => createLocalAgentModel({ model: "fixture", baseUrl: "http://127.0.0.1:1234/v1", fetchImpl: async () => {
      calls++; await beforeResponse?.(); return new Response(`data: ${JSON.stringify({ id: "r", choices: [{ index: 0, delta: { content: "done" }, finish_reason: "stop" }] })}\n\ndata: [DONE]\n\n`, { headers: { "content-type": "text/event-stream" } });
    } }),
  }]);
  const learning = createSkillLearningService({ profileDirectory: root, workspaceDirectory: root,
    inventory: async () => (await listSkills(skills)).map(({ scope, id, digest }) => ({ scope, id, digest })) });
  const run = async (args: string[], commands = "") => {
    let output = "";
    await main(args, { workingDirectory: root, configPath: join(root, "config.json"), skillsDirectory: skills,
      config: { version: 1, provider: "fixture" }, providerRegistry: providers, tools: [], input: Readable.from([commands]), write: text => { output += text; } });
    return output;
  };
  return { root, skills, providers, learning, run, calls: () => calls, close: async () => { await learning.close(); await rm(root, { recursive: true, force: true }); } };
}

test("local learning commands are provider-free and never consent through piped input", async () => {
  const f = await fixture();
  try {
    assert.match(await f.run(["skills", "learning", "status"]), /absent/);
    await assert.rejects(f.run(["skills", "learning", "enable"], "yes\n"), /CONFIRMATION_REQUIRED/);
    assert.match(await f.run(["skills", "learning", "status"]), /absent/);
    assert.equal(f.calls(), 0);
  } finally { await f.close(); }
});

test("terminal PROJECT review masks credential-like fields without rewriting the skill", async () => {
  const f = await fixture();
  try {
    const dir = join(f.root, ".dragons", "skills", "project-note"); await mkdir(dir, { recursive: true });
    const marker = "synthetic-review-marker";
    const content = `---\nname: Project note\ndescription: Review fixture.\n---\nVisible guidance.\npassword=${marker}-lf\nAnother line.\rpassword=${marker}-cr\n`;
    const path = join(dir, "SKILL.md"); await writeFile(path, content);
    const status = await f.learning.request({ action: "status" }); assert.ok(status.ok);
    assert.ok((await f.learning.request({ action: "enable", expected: status.status.pin, confirmed: true })).ok);
    const suggestions = await f.run(["skills", "learning", "suggestions"]);
    const key = /PROJECT project-note [^\n]*key=([a-f0-9]{64})/.exec(suggestions)?.[1]; assert.ok(key);
    const output = await f.run(["skills", "learning", "review", key]);
    assert.ok(output.includes("Visible guidance.")); assert.ok(!output.includes(marker)); assert.ok(!output.includes("\r"));
    assert.equal(output.match(/\[REDACTED\]/g)?.length, 2);
    assert.equal(await readFile(path, "utf8"), content); assert.equal(f.calls(), 0);
  } finally { await f.close(); }
});

test("terminal archive cannot replace the reviewed pin while waiting for yes", async () => {
  const f = await fixture(); const service = createTerminalLearning(join(f.root, "config.json"), f.skills, f.root);
  const installed = join(f.skills, "note", "SKILL.md"), evidence = join(f.root, "skill-learning.json");
  try {
    await writeFile(installed, "---\nname: Note\ndescription: A fixture.\n---\nVisible\u001b[31m text\t  \r\n\r\n");
    const bytes = await readFile(installed); const status = await service.request({ action: "status" }); assert.ok(status.ok);
    assert.ok((await service.request({ action: "enable", confirmed: true, expected: status.status.pin })).ok);
    const list = await service.request({ action: "suggestions" }); assert.ok(list.ok && list.action === "suggestions");
    const committedAt = new Date(Date.now() - 181 * 86_400_000).toISOString();
    const ledger = JSON.stringify({ ...JSON.parse(await readFile(evidence, "utf8")), revision: randomUUID(), lastCommittedAt: committedAt,
      observations: [{ commitId: randomUUID(), committedAt, target: list.entries[0]!.target }] });
    await writeFile(evidence, ledger);
    let output = ""; const input = { service, directory: f.skills, workspace: f.root, interactive: true, write: (s: string) => { output += s; } };
    await runLearningCommand({ ...input, command: { action: "suggestions", kind: "skills-learning" } });
    const key = /archive .*key=([a-f0-9]{64})/.exec(output)?.[1]; assert.ok(key);
    const archive = (confirm: () => Promise<boolean>) => runLearningCommand({ ...input, command: { action: "archive", kind: "skills-learning", key }, confirm });
    await assert.rejects(archive(async () => { service.invalidateReviewPins(); return true; }), /CONFLICT/);
    assert.deepEqual(await readFile(installed), bytes);
    output = "";
    await archive(async () => {
      const quoted = /SKILL\.md \(JSON string\):\n([^\n]+)/.exec(output)?.[1]; assert.ok(quoted);
      assert.equal(JSON.parse(quoted), bytes.toString("utf8")); assert.ok(!output.includes("\u001b"));
      return true;
    });
    await assert.rejects(readFile(installed), { code: "ENOENT" });
    const saved = join(f.skills, ".archive", "note"); const versions = await readdir(saved); assert.equal(versions.length, 1);
    assert.deepEqual(await readFile(join(saved, versions[0]!, "SKILL.md")), bytes); assert.equal(await readFile(evidence, "utf8"), ledger);
  } finally { await service.close(); await f.close(); }
});

test("direct chat records only committed, fully included turns; management and plain one-shot do not count", async () => {
  const f = await fixture();
  try {
    const chat = () => f.run(["--provider", "fixture"], "/skills activate note\nfirst\nsecond\n/skills learning usage\n/exit\n");
    await chat();
    const status = await f.learning.request({ action: "status" }); assert.ok(status.ok); assert.equal(status.status.state, "absent");
    assert.ok((await f.learning.request({ action: "enable", confirmed: true, expected: status.status.pin })).ok);
    assert.match(await chat(), /included in committed run context/);
    await f.run(["--provider", "fixture", "one-shot"]);
    const usage = await f.learning.request({ action: "usage" }); assert.ok(usage.ok && usage.action === "usage");
    assert.deepEqual(usage.entries.map(row => [row.target.id, row.count]), [["note", 2]]);
    assert.equal(f.calls(), 5);
  } finally { await f.close(); }
});

test("direct chat rejects a consent pin after switching away and resuming the same session", { timeout: 10_000 }, async () => {
  const f = await fixture(); const input = new PassThrough();
  let output = ""; let attempted = false;
  try {
    input.write("/session\n/skills learning status\n");
    await main(["--provider", "fixture"], { workingDirectory: f.root, configPath: join(f.root, "config.json"),
      config: { version: 1, provider: "fixture" }, providerRegistry: f.providers, tools: [], skillsDirectory: f.skills,
      sessionDirectory: join(f.root, "sessions"), memoryDirectory: join(f.root, "memory"), input, write(text) {
        output += text;
        const pin = /Snapshot: ([\da-f-]+:[\da-f-]+)/.exec(text)?.[1];
        if (!attempted && pin) {
          const id = /Session: ([\da-f-]{36})/.exec(output)?.[1]; assert.ok(id); attempted = true;
          input.end(`/new\n/resume ${id}\n/skills learning enable --yes --expected ${pin}\n/exit\n`);
        }
      } });
    assert.match(output, /Resumed session:/);
    assert.match(output, /Learning action failed \(CONFLICT\)/);
    const status = await f.learning.request({ action: "status" }); assert.ok(status.ok); assert.equal(status.status.state, "absent");
    assert.equal(f.calls(), 0);
  } finally { input.destroy(); await f.close(); }
});

for (const action of ["disable", "reset"] as const) {
  test(`direct chat still records after a stale ${action} on resume`, { timeout: 10_000 }, async () => {
    const f = await fixture(); const input = new PassThrough(); let output = ""; let sent = false;
    try {
      const initial = await f.learning.request({ action: "status" }); assert.ok(initial.ok);
      assert.ok((await f.learning.request({ action: "enable", confirmed: true, expected: initial.status.pin })).ok);
      input.write("/skills activate note\n/session\n/skills learning status\n");
      await main(["--provider", "fixture"], { workingDirectory: f.root, configPath: join(f.root, "config.json"),
        config: { version: 1, provider: "fixture" }, providerRegistry: f.providers, tools: [], skillsDirectory: f.skills,
        sessionDirectory: join(f.root, "sessions"), memoryDirectory: join(f.root, "memory"), input, write(text) {
          output += text;
          const pin = /Snapshot: ([\da-f-]+:[\da-f-]+)/.exec(text)?.[1];
          if (!sent && pin) {
            const id = /Session: ([\da-f-]{36})/.exec(output)?.[1]; assert.ok(id); sent = true;
            input.end(`/new\n/resume ${id}\n/skills learning ${action} --yes --expected ${pin}\nnext turn\n/exit\n`);
          }
        } });
      assert.match(output, /Resumed session:/); assert.match(output, /Learning action failed \(CONFLICT\)/);
      const usage = await f.learning.request({ action: "usage" }); assert.ok(usage.ok && usage.action === "usage");
      assert.deepEqual(usage.entries.map(row => [row.target.scope, row.target.id, row.count]), [["USER", "note", 1]]);
      assert.equal(f.calls(), 1);
    } finally { input.destroy(); await f.close(); }
  });
}

function tui(f: Awaited<ReturnType<typeof fixture>>, beforeFlush?: (text: string, done: () => void) => void) {
  const input = Object.assign(new PassThrough(), { isTTY: true, isRaw: false, setRawMode(value: boolean) { this.isRaw = value; } });
  let screen = "";
  const painted = new Map<number, string>();
  const output = Object.assign(new Writable({ write(chunk, _encoding, done) {
    const text = chunk.toString();
    for (const match of text.matchAll(/\x1b\[(\d+);1H\x1b\[2K([^\x1b]*)/g)) painted.set(Number(match[1]), match[2]!);
    screen += text.replace(/\u001b\[[0-?]*[ -/]*[@-~]/g, "");
    if (beforeFlush) beforeFlush(text, done); else done();
  } }), { isTTY: true, columns: 160, rows: 60 });
  const running = main(["--tui"], { workingDirectory: f.root, configPath: join(f.root, "config.json"),
    config: { version: 1, provider: "fixture" }, providerRegistry: f.providers, tools: [], skillsDirectory: f.skills,
    sessionDirectory: join(f.root, "sessions"), memoryDirectory: join(f.root, "memory"), input, tuiOutput: output });
  const see = async (text: string) => {
    const deadline = Date.now() + 4_000;
    while (!screen.includes(text)) {
      if (Date.now() >= deadline) assert.fail(`Missing ${text}: ${screen.slice(-2500)}`);
      await new Promise(resolve => setTimeout(resolve, 10));
    }
  };
  const send = (line: string, afterEnter = "") => { screen = ""; input.write(`${line}\r${afterEnter}`); };
  const resize = (rows: number, columns = output.columns) => { screen = ""; output.rows = rows; output.columns = columns; output.emit("resize"); };
  const page = (up: boolean) => { screen = ""; input.write(up ? "\x1b[5~" : "\x1b[6~"); };
  return { see, send, resize, page, row: (n: number) => painted.get(n), screen: () => screen, async close() {
    input.end(); try { await running; } finally { await f.close(); } assert.equal(input.isRaw, false);
  } };
}

test("local TUI ignores consent until the confirmation write completes", { timeout: 10_000 }, async () => {
  const f = await fixture(); let flush: (() => void) | undefined;
  const { see, send, close } = tui(f, (text, done) => {
    if (!flush && text.includes("Type yes then Enter")) flush = done; else done();
  });
  try {
    await see("fixture / fixture | READY"); send("/skills learning enable"); await see("Type yes then Enter");
    assert.ok(flush); send("yes"); flush(); await new Promise<void>(r => setImmediate(r));
    send(""); await see("Learning action failed (CANCELLED)");
    const status = await f.learning.request({ action: "status" }); assert.ok(status.ok); assert.equal(status.status.state, "absent");
  } finally { await close(); }
});

test("local TUI ignores learning consent while the confirmation is hidden after resize", { timeout: 10_000 }, async () => {
  const f = await fixture(); const { see, send, resize, close } = tui(f);
  try {
    await see("fixture / fixture | READY"); send("/skills learning enable"); await see("Type yes then Enter");
    resize(5); await see("Resize terminal"); send("yes"); resize(60);
    await see("Type yes then Enter"); send(""); await see("Learning action failed (CANCELLED)");
    const status = await f.learning.request({ action: "status" }); assert.ok(status.ok); assert.equal(status.status.state, "absent");
    assert.equal(f.calls(), 0);
  } finally { await close(); }
});

test("local TUI pages learning preview one visible row at a time at 25x9", async () => {
  const f = await fixture(); const { see, send, page, resize, close } = tui(f);
  try {
    await see("fixture / fixture | READY"); send("/skills learning enable"); await see("Type yes then Enter");
    resize(9, 25); await see("Type yes then Enter");
    for (const offset of [1, 2, 3]) { page(true); await see(`conversation (${offset} line`); }
    for (const offset of [2, 1]) { page(false); await see(`conversation (${offset} line`); }
    resize(60, 160); await see("Type yes then Enter"); send(""); await see("Learning action failed (CANCELLED)");
    assert.equal(f.calls(), 0);
  } finally { await close(); }
});

for (const sensitive of [true, false]) test(sensitive
  ? "local TUI refuses a USER archive needing redaction before showing the document or asking for yes"
  : "local TUI can reconstruct the full USER revision from the 25x9 archive preview before confirming", { timeout: 20_000 }, async () => {
  const f = await fixture(); const { see, send, resize, page, row, screen, close } = tui(f);
  try {
    const installed = join(f.skills, "note", "SKILL.md"), evidence = join(f.root, "skill-learning.json");
    const body = sensitive ? "Private fixture body.\npassword: fixture-marker-only\n" : "Önizleme\t\x1b[31m\r\nSatır sonu.  \r\n\r\n";
    const document = `---\nname: Note\ndescription: A fixture.\n---\n${body}`;
    await writeFile(installed, document);
    const status = await f.learning.request({ action: "status" }); assert.ok(status.ok);
    assert.ok((await f.learning.request({ action: "enable", confirmed: true, expected: status.status.pin })).ok);
    const [skill] = await listSkills(f.skills); assert.ok(skill);
    const committedAt = new Date(Date.now() - 181 * 86_400_000).toISOString();
    const ledger = JSON.stringify({ ...JSON.parse(await readFile(evidence, "utf8")), revision: randomUUID(), lastCommittedAt: committedAt,
      observations: [{ commitId: randomUUID(), committedAt, target: { scope: "USER", workspace: null, id: skill.id, digest: skill.digest } }] });
    await writeFile(evidence, ledger);
    const list = await f.learning.request({ action: "suggestions" }); assert.ok(list.ok && list.action === "suggestions");
    const candidate = list.entries.find(entry => entry.kind === "archive"); assert.ok(candidate);
    await see("fixture / fixture | READY"); send("/status "); await see("Session: ");
    const id = /Session: ([\da-f-]{36})/.exec(screen())?.[1]; assert.ok(id);
    const key = createHash("sha256").update(JSON.stringify([id, candidate])).digest("hex");
    if (sensitive) {
      send(`/skills learning archive ${key}`); await see("Learning action failed (UNAVAILABLE)");
      assert.doesNotMatch(screen(), /Private fixture body|fixture-marker-only|Type exact yes|Type yes then Enter/);
      assert.equal(await readFile(installed, "utf8"), document); assert.deepEqual(await readdir(f.skills), ["note"]);
    } else {
      resize(9, 25); await see("DRAGONS / TUI");
      // Switch panels while the host is preparing the document, before confirmation opens.
      send(`/skills learning archive ${key}`, "\t"); await see("Type yes then Enter"); assert.match(row(5) ?? "", /conversation/);
      const fragments: string[] = []; let inDocument = false;
      for (let offset = 1; offset <= 40; offset++) {
        page(true); await see(`conversation (${offset} `);
        const line = row(6); assert.notEqual(line, undefined);
        if (line === "SKILL.md (JSON string):") break;
        if (inDocument) fragments.unshift(line!);
        if (line === "End of document.") inDocument = true;
      }
      assert.equal(row(6), "SKILL.md (JSON string):"); assert.equal(JSON.parse(fragments.join("")), document);
      assert.equal(await readFile(installed, "utf8"), document); assert.deepEqual(await readdir(f.skills), ["note"]);
      resize(60, 160); await see("Type yes then Enter"); send("yes"); await see("Learning archive committed.");
      await assert.rejects(readFile(installed), { code: "ENOENT" });
      const saved = join(f.skills, ".archive", "note"); const versions = await readdir(saved); assert.equal(versions.length, 1);
      assert.equal(await readFile(join(saved, versions[0]!, "SKILL.md"), "utf8"), document);
    }
    assert.equal(await readFile(evidence, "utf8"), ledger); assert.equal(f.calls(), 0);
  } finally { await close(); }
});

test("local TUI rejects an earlier attachment's pin even with fresh interactive yes", { timeout: 20_000 }, async () => {
  const f = await fixture(); const { see, send, screen, close } = tui(f);
  try {
    await see("fixture / fixture | READY");
    send("/status "); await see("Session: ");
    const id = /Session: ([\da-f-]{36})/.exec(screen())?.[1]; assert.ok(id);
    send("/skills learning status"); await see("Snapshot: ");
    const pin = /Snapshot: ([\da-f-]{36}:[\da-f-]{36})/.exec(screen())?.[1]; assert.ok(pin);
    send("/new "); await see("New session started");
    send(`/resume ${id}`); await see("Session resumed.");
    send(`/skills learning enable --yes --expected ${pin}`); await see("Type yes then Enter");
    send("yes"); await see("Learning action failed (CONFLICT)");
    const status = await f.learning.request({ action: "status" }); assert.ok(status.ok); assert.equal(status.status.state, "absent");
    assert.equal(f.calls(), 0);
  } finally { await close(); }
});

test("local TUI records one saved turn once, only after confirmed profile consent", { timeout: 20_000 }, async () => {
  let release = () => {};
  let gate: Promise<void>;
  const f = await fixture(() => gate); const { see, send, close } = tui(f);
  const turn = async (prompt: string) => {
    // The differential renderer need not repaint READY if RUNNING never reached a frame.
    gate = new Promise<void>(resolve => { release = resolve; });
    send(prompt);
    try { await see("fixture / fixture | RUNNING"); } finally { release(); }
    await see("Dragon: done"); await see("fixture / fixture | READY");
  };
  try {
    await see("fixture / fixture | READY");
    send("/skills activate note"); await see("Activated skill: note");
    await turn("before consent");
    const disabled = await f.learning.request({ action: "status" }); assert.ok(disabled.ok); assert.equal(disabled.status.state, "absent");
    send("/skills learning enable"); await see("Type yes then Enter");
    send("yes"); await see("Learning enable committed");
    assert.equal(f.calls(), 1);
    await turn("after consent");
    send("/skills learning usage"); await see("1 included in committed run context");
    const usage = await f.learning.request({ action: "usage" }); assert.ok(usage.ok && usage.action === "usage");
    assert.deepEqual(usage.entries.map(row => [row.target.scope, row.target.id, row.count]), [["USER", "note", 1]]);
    assert.equal(f.calls(), 2);
  } finally { await close(); }
});
