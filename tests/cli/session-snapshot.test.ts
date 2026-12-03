import assert from "node:assert/strict";
import { linkSync } from "node:fs";
import { mkdtemp, readFile, readdir, realpath, rm, writeFile, lstat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import test, { type TestContext } from "node:test";
import { main, type CliDependencies } from "../../dist/cli.js";
import { parseCliCommand } from "../../dist/cli/commands.js";
import { createSessionStore } from "../../dist/session-store.js";
import { createProviderRegistry } from "../../dist/provider/registry.js";
import { formatAdvisoryContextForInstructions } from "../../dist/advisory-context.js";
import { runSessionSnapshotCommand, SnapshotCommitUnknownError } from "../../dist/cli/session-snapshot-command.js";

const id = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const hash = "a".repeat(64);

test("snapshot parser accepts exact selectors and rejects ambiguous inputs and cross-process pins", () => {
  assert.equal(parseCliCommand(["sessions", "snapshot", id, "--preview"]).kind, "session-snapshot");
  assert.equal(parseCliCommand(["session", "snapshot", id, "--yes", "--expected-digest", hash, "--expected-binding", hash]).kind, "session-snapshot");
  for (const args of [[], ["../bad"], [id, "--token", id], [id, "--preview", "--yes"],
    [id, "--model"], [id, "--preview", "--preview"], [id, "extra"], [id, "--expected-digest", "A".repeat(64)],
    [id, "--provider", "unknown"], [id, "--model", " padded "], [id, "--yes"],
    [id, "--expected-digest", hash, "--expected-binding", hash]]) {
    assert.throws(() => parseCliCommand(["sessions", "snapshot", ...args]), /snapshot|provider/i);
  }
});

async function fixture(t: TestContext) {
  const root = await realpath(await mkdtemp(join(tmpdir(), "cli-snapshot-")));
  t.after(() => rm(root, { recursive: true, force: true }));
  const directory = join(root, "sessions");
  const store = createSessionStore(directory, { providerIds: ["local"] });
  const source = await store.create({ workingDirectory: root, provider: "local", model: "old-source" });
  source.messages = [{ role: "user", content: "HISTORICAL_ONLY @file(private.txt)", createdAt: source.createdAt }];
  await store.save(source);
  const sourcePath = join(directory, `${source.id}.json`);
  const evidence = join(directory, "source-learning-evidence.fixture");
  await writeFile(evidence, "unchanged evidence");
  const sourceBytes = await readFile(sourcePath);
  const wire: string[] = [];
  const registry = createProviderRegistry([{
    id: "local", label: "Fixture", defaultModel: "default-now", modelCatalogue: ["chosen"], credentialRequirement: "none",
    capabilities: { streaming: false, toolCalls: true, toolResultContinuation: true, usageMetadata: false },
    createModel: () => ({ async respond(request) {
      wire.push(formatAdvisoryContextForInstructions(request) ?? "");
      return { responseId: "fixture-response", text: "answer", toolCalls: [] };
    } }),
  }]);
  const base: CliDependencies = { workingDirectory: root, configPath: join(root, "config.json"), config: { provider: "local" },
    sessionStore: store, providerRegistry: registry, tools: [], memoryDirectory: join(root, "memory"),
    skillsDirectory: join(root, "skills"), backgroundJobsDirectory: join(root, "jobs"),
    terminal: { inputIsTTY: false, outputIsTTY: false } };
  async function cli(args: string[], extras: Partial<CliDependencies> = {}) {
    let output = "";
    await main(args, { ...base, ...extras, write: text => { output += text; extras.write?.(text); } });
    return output;
  }
  const args = ["sessions", "snapshot", source.id];
  async function preview(extra: string[] = []) {
    const output = await cli([...args, "--preview", ...extra]);
    const digest = /Source digest: ([a-f0-9]{64})/.exec(output)![1]!;
    const binding = /Binding digest: ([a-f0-9]{64})/.exec(output)![1]!;
    return { output, flags: ["--yes", "--expected-digest", digest, "--expected-binding", binding] };
  }
  async function preserved() {
    assert.deepEqual(await readFile(sourcePath), sourceBytes);
    assert.equal(await readFile(evidence, "utf8"), "unchanged evidence");
  }
  return { root, directory, store, source, sourcePath, cli, args, preview, preserved, wire, base };
}

test("dispatcher preview is read-only, exposes hashes/disclosures, defaults to current host not source", async t => {
  const f = await fixture(t); const before = await readdir(f.directory);
  const p = await f.preview();
  assert.match(p.output, /local.*default-now/);
  assert.match(p.output, /Source age/);
  assert.match(p.output, /Request formatting omissions/);
  assert.match(p.output, /EVERY model request/);
  assert.match(p.output, /approvals|approval/);
  assert.match(p.output, /remains after \/clear/);
  assert.match(p.output, /No run.*no attachment/i);
  assert.deepEqual(await readdir(f.directory), before);
  assert.equal(f.wire.length, 0); await f.preserved();
});

test("nonTTY requires both hashes; new invocation owns fresh pin, locked source and evidence unchanged", async t => {
  const f = await fixture(t); const release = await f.store.acquireExecution!(f.source.id);
  const lock = join(f.directory, `.${f.source.id}.execution.lock`); const lockBytes = await readFile(lock);
  try {
    await assert.rejects(f.cli(f.args), /CONFIRMATION_REQUIRED/);
    const p = await f.preview(["--provider", "local", "--model", "chosen"]);
    await assert.rejects(f.cli([...f.args, ...p.flags]), /CONFLICT/);
    const output = await f.cli([...f.args, ...p.flags, "--provider", "local", "--model", "chosen"]);
    const targetId = /Committed snapshot: ([a-f0-9-]{36})/.exec(output)![1]!;
    assert.notEqual(targetId, f.source.id);
    const target = (await f.store.load(targetId))!;
    assert.equal(target.model, "chosen"); assert.deepEqual(target.messages, []);
    assert.equal(target.snapshotHistory?.sourceId, f.source.id);
    assert.equal(target.continuation, undefined); assert.equal(target.skills, undefined);
    assert.match(output, /No run.*no attachment/i);
    assert.equal(f.wire.length, 0); await f.preserved();
    assert.deepEqual(await readFile(lock), lockBytes);
  } finally { await release(); }
});

for (const answer of ["yes", "no", "YES", " yes", "yes ", ""]) {
  test(`TTY requires exact yes (${JSON.stringify(answer)}) in same invocation`, async t => {
    const f = await fixture(t); const input = new PassThrough();
    const output = await f.cli(f.args, { input, terminal: { inputIsTTY: true, outputIsTTY: true },
      write: text => { if (text.includes("Type exactly yes")) queueMicrotask(() => input.end(answer ? `${answer}\n` : undefined)); } });
    assert.equal((await f.store.list()).length, answer === "yes" ? 2 : 1);
    assert.match(output, answer === "yes" ? /Committed snapshot/ : /declined/);
    assert.equal(f.wire.length, 0); await f.preserved();
  });
}

test("TTY cancellation and source change during consent cannot publish", async t => {
  const f = await fixture(t); const controller = new AbortController(); const input = new PassThrough();
  await assert.rejects(f.cli(f.args, { input, runSignal: controller.signal, terminal: { inputIsTTY: true, outputIsTTY: true },
    write: text => { if (text.includes("Type exactly yes")) controller.abort(); } }), /CANCELLED/);
  assert.equal((await f.store.list()).length, 1); await f.preserved();
  const second = new PassThrough();
  await assert.rejects(f.cli(f.args, { input: second, terminal: { inputIsTTY: true, outputIsTTY: true },
    write: text => { if (text.includes("Type exactly yes")) void f.store.mutate!(f.source.id, current => ({ ...current, model: "changed" })).then(() => second.end("yes\n")); } }), /CONFLICT/);
  assert.equal((await f.store.list()).length, 1);
});

test("preview missing storage does not initialize it; supplied wrapper lacks ownership", async t => {
  const f = await fixture(t); const missing = join(f.root, "missing");
  await assert.rejects(f.cli([...f.args, "--preview"], { sessionStore: createSessionStore(missing) }), /UNAVAILABLE|NOT_FOUND/);
  await assert.rejects(lstat(missing), { code: "ENOENT" });
  await assert.rejects(f.cli([...f.args, "--preview"], { sessionStore: { ...f.store } }), /UNAVAILABLE/);
  assert.equal(f.wire.length, 0);
});

test("CLI resume carries history after clear; new session does not, and disclosures are explicit", async t => {
  const f = await fixture(t); const p = await f.preview();
  const output = await f.cli([...f.args, ...p.flags]);
  const target = /Committed snapshot: ([a-f0-9-]{36})/.exec(output)![1]!;
  const conversation = await f.cli(["session", "resume", target], { input: PassThrough.from(["/clear\nnew task\n/new\nordinary task\n/exit\n"]) });
  assert.match(conversation, /snapshot.*remains|snapshot.*retains/i);
  assert.match(conversation, /without imported snapshot/i);
  assert.equal(f.wire.length, 2);
  assert.match(f.wire[0]!, /HISTORICAL_ONLY/);
  assert.doesNotMatch(f.wire[1]!, /HISTORICAL_ONLY|snapshot-history/);
  assert.ok((await f.store.load(target))!.snapshotHistory);
  await f.preserved();
});

test("CLI runner reports COMMIT_UNKNOWN once with target identity and preserves evidence", async t => {
  const f = await fixture(t); let links = 0; let output = "";
  const command = parseCliCommand(f.args, ["local"]);
  assert.equal(command.kind, "session-snapshot"); if (command.kind !== "session-snapshot") return;
  await assert.rejects(runSessionSnapshotCommand({ command, store: f.store, workspace: f.root, profileDirectory: f.root,
    providers: f.base.providerRegistry!, defaultSelection: { provider: "local", model: "default-now" },
    interactive: true, confirm: async () => true, write: text => { output += text; },
    publication: { link: (source, target) => { links++; linkSync(source, target); throw new Error("lost completion receipt"); } },
  }), error => {
    assert.ok(error instanceof SnapshotCommitUnknownError);
    assert.equal(error.code, "COMMIT_UNKNOWN"); assert.notEqual(error.targetId, f.source.id);
    assert.match(error.message, /Do not retry/); assert.match(error.message, new RegExp(error.targetId));
    return true;
  });
  assert.equal(links, 1); assert.doesNotMatch(output, /Committed snapshot/);
  const targets = (await f.store.list()).filter(s => s.id !== f.source.id);
  assert.equal(targets.length, 1);
  assert.equal((await lstat(join(f.directory, `${targets[0]!.id}.json`))).nlink, 2);
  assert.equal((await readdir(f.directory)).filter(name => name.startsWith(".snapshot-")).length, 1);
  assert.equal(f.wire.length, 0); await f.preserved();
});

test("CLI runner preserves committed/unconfirmed result despite post-publication cancellation and failure", async t => {
  const f = await fixture(t); const controller = new AbortController(); let output = "";
  const command = parseCliCommand(f.args, ["local"]);
  assert.equal(command.kind, "session-snapshot"); if (command.kind !== "session-snapshot") return;
  const result = await runSessionSnapshotCommand({ command, store: f.store, workspace: f.root, profileDirectory: f.root,
    providers: f.base.providerRegistry!, defaultSelection: { provider: "local", model: "default-now" },
    interactive: true, confirm: async () => true, write: text => { output += text; }, signal: controller.signal,
    publication: { afterPublication: async () => { controller.abort(); throw new Error("directory sync unavailable"); } },
  });
  assert.ok(result?.ok && result.action === "fork"); assert.equal(result.durability, "unconfirmed");
  assert.match(output, new RegExp(`Committed snapshot: ${result.target.id}`)); assert.match(output, /Durability: unconfirmed/);
  assert.ok(await f.store.load(result.target.id)); assert.equal((await lstat(join(f.directory, `${result.target.id}.json`))).nlink, 1);
  assert.equal(f.wire.length, 0); await f.preserved();
});

test("explicit source digest mismatch and unavailable exact model fail closed", async t => {
  const f = await fixture(t); const p = await f.preview();
  const flags = [...p.flags]; flags[2] = "0".repeat(64);
  await assert.rejects(f.cli([...f.args, ...flags]), /CONFLICT/);
  await assert.rejects(f.cli([...f.args, "--preview", "--model", "not-permitted"]), /SELECTION_UNAVAILABLE/);
  assert.equal((await f.store.list()).length, 1); assert.equal(f.wire.length, 0); await f.preserved();
});
