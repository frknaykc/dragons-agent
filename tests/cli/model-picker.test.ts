import assert from "node:assert/strict";
import test from "node:test";
import { PassThrough } from "node:stream";
import { EventEmitter } from "node:events";
import { mkdtemp, mkdir, readFile, readdir, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { main } from "../../dist/cli.js";
import { createProviderRegistry } from "../../dist/provider/registry.js";
import type { AgentRequest } from "../../dist/agent.js";
import { createSessionStore } from "../../dist/session-store.js";
import type { DiscoverModels, ModelDiscoverySnapshot } from "../../dist/provider/model-discovery.js";
import type { DragonsConfig } from "../../dist/config.js";

class Keyboard extends PassThrough {
  isTTY = true;
  isRaw = false;
  setRawMode(value: boolean) { this.isRaw = value; return this; }
}
async function until(check: () => boolean) {
  const deadline = performance.now() + 2500;
  while (!check() && performance.now() < deadline) await delay(5);
  assert.ok(check(), "expected model picker transition");
}

const composerAfterReply = (output: string) => output.slice(output.lastIndexOf("fixture reply")).includes("\x1b[0J  › ");

async function fixture(args: string[] = [], discoverModels?: DiscoverModels, config: DragonsConfig = {}) {
  const root = await mkdtemp(join(tmpdir(), "dragons-model-picker-"));
  const input = new Keyboard();
  const resizeSource = Object.assign(new EventEmitter(), { columns: 100, rows: 24 });
  let output = "";
  const requests: unknown[] = [];
  const turns: AgentRequest[] = [];
  const providers = createProviderRegistry([{
    id: "fixture", label: "Fixture Provider", defaultModel: "fixture-one",
    modelCatalogue: ["fixture-one", "fixture-two"],
    reasoningModels: { "fixture-two": ["low", "high"] },
    ...(discoverModels ? { discoverModels } : {}),
    credentialRequirement: "none", capabilities: { streaming: true, toolCalls: true, toolResultContinuation: true, usageMetadata: false },
    createModel(context) { return { async respond(request) { requests.push(context); turns.push(request); return { responseId: "fixture-response", text: "fixture reply", toolCalls: [] }; } }; },
  }]);
  const configPath = join(root, "config.json");
  const store = createSessionStore(join(root, "sessions"), { providerIds: providers.ids() });
  const running = main(args, { input, write: (text) => { output += text; }, workingDirectory: root,
    config, configPath, sessionDirectory: join(root, "sessions"), sessionStore: store, tools: [], providerRegistry: providers,
    terminal: { inputIsTTY: true, outputIsTTY: true, color: false, resizeSource },
  });
  return { root, input, resizeSource, requests, turns, configPath, store, running, output: () => output,
    async close() { input.end(); try { await running; } finally { await rm(root, { recursive: true, force: true }); } } };
}

test("CLI /model opens provider/model/effort pages and applies only the final selection", { timeout: 10000 }, async () => {
  const f = await fixture();
  try {
    await until(() => f.output().includes("Ask anything"));
    f.input.write("/model\r");
    await until(() => f.output().includes("Model Picker - Select Provider"));
    assert.equal(f.requests.length, 0);
    f.input.write("\r");
    await until(() => f.output().includes("Model Picker - Fixture Provider"));
    f.input.write("two\r");
    await until(() => f.output().includes("Reasoning effort for fixture-two"));
    await assert.rejects(readFile(f.configPath), { code: "ENOENT" });
    f.input.write("high\r");
    await until(() => f.output().includes("Model changed. Started new session:"));
    const config = JSON.parse(await readFile(f.configPath, "utf8"));
    assert.equal(config.provider, "fixture");
    assert.equal(config.models.fixture, "fixture-two");
    assert.equal(config.reasoning.fixture["fixture-two"], "high");
    f.input.write("hello\r");
    await until(() => f.requests.length === 1);
    assert.deepEqual(f.requests[0], { model: "fixture-two", reasoning: "high", write: (f.requests[0] as { write: unknown }).write });
  } finally { await f.close(); }
  assert.equal(f.input.isRaw, false);
  assert.equal(f.input.listenerCount("data"), 0);
  assert.equal(f.resizeSource.listenerCount("resize"), 0);
});

test("Back/Esc, filter editing, resize and cancellation never mutate settings or sessions", { timeout: 10000 }, async () => {
  const f = await fixture();
  try {
    await until(() => f.output().includes("Ask anything"));
    const sessions = await readdir(join(f.root, "sessions"));
    f.input.write("/model\r");
    await until(() => f.output().includes("Select Provider"));
    f.input.write("\r");
    await until(() => f.output().includes("Model Picker - Fixture Provider"));
    f.input.write("two\r");
    await until(() => f.output().includes("Reasoning effort for fixture-two"));
    let before = f.output().length;
    f.input.write("\x1b");
    await until(() => f.output().slice(before).includes("Model Picker - Fixture Provider"));
    f.input.write("does-not-match");
    f.input.write("\x15");
    f.resizeSource.columns = 48;
    f.resizeSource.rows = 12;
    before = f.output().length;
    f.resizeSource.emit("resize");
    const rows = [...f.output().slice(before).matchAll(/\n\r\x1b\[2K([^\x1b\n]*)/g)].map((match) => match[1]!);
    assert.ok(rows.length > 0 && rows.length <= 10);
    assert.ok(rows.every((row) => row.length < 48));
    before = f.output().length;
    f.input.write("\x1b[D");
    await until(() => f.output().slice(before).includes("Select Provider"));
    f.input.write("\x03");
    await until(() => f.output().includes("settings unchanged"));
    await assert.rejects(readFile(f.configPath), { code: "ENOENT" });
    assert.deepEqual(await readdir(join(f.root, "sessions")), sessions);
    assert.equal(f.requests.length, 0);
    f.input.write("hello\r");
    await until(() => f.requests.length === 1);
    assert.equal((f.requests[0] as { model: string }).model, "fixture-one");
  } finally { await f.close(); }
});

test("invalid profile discovered at commit preserves the active conversation", { timeout: 10000 }, async () => {
  const f = await fixture();
  try {
    await until(() => f.output().includes("Ask anything"));
    f.input.write("hello\r");
    await until(() => composerAfterReply(f.output()));
    const sessions = await readdir(join(f.root, "sessions"));
    f.input.write("/model\r");
    await until(() => f.output().includes("Select Provider"));
    f.input.write("\r");
    await until(() => f.output().includes("Model Picker - Fixture Provider"));
    f.input.write("two\r");
    await until(() => f.output().includes("Reasoning effort for fixture-two"));
    await writeFile(f.configPath, "invalid fixture config");
    f.input.write("high\r");
    await until(() => f.output().includes("Unable to apply model selection"));
    assert.deepEqual(await readdir(join(f.root, "sessions")), sessions);
    assert.equal(await readFile(f.configPath, "utf8"), "invalid fixture config");
    f.input.write("continue\r");
    await until(() => f.requests.length === 2);
    assert.equal((f.requests[1] as { model: string }).model, "fixture-one");
    assert.equal(f.turns[1]!.conversationResponseId, "fixture-response");
  } finally { await f.close(); }
});

for (const end of ["eof", "ctrl-c", "sigint"] as const) {
  test(`standalone dragons model ${end} restores terminal and leaves no session/config`, async () => {
    const f = await fixture(["model"]);
    try {
      await until(() => f.output().includes("Select Provider"));
      if (end === "eof") f.input.end();
      else if (end === "sigint") process.emit("SIGINT");
      else f.input.write("\x03");
      await f.running;
      await assert.rejects(readFile(f.configPath), { code: "ENOENT" });
      await assert.rejects(readdir(join(f.root, "sessions")), { code: "ENOENT" });
      assert.equal(f.requests.length, 0);
      assert.equal(f.input.isRaw, false);
      assert.equal(f.resizeSource.listenerCount("resize"), 0);
    } finally { await f.close(); }
  });
}

test("standalone model selection persists defaults without constructing a model or session", async () => {
  const f = await fixture(["model"]);
  try {
    await until(() => f.output().includes("Select Provider"));
    f.input.write("\r");
    await until(() => f.output().includes("Model Picker - Fixture Provider"));
    f.input.write("two\r");
    await until(() => f.output().includes("Reasoning effort for fixture-two"));
    f.input.write("low\r");
    await f.running;
    assert.equal(JSON.parse(await readFile(f.configPath, "utf8")).reasoning.fixture["fixture-two"], "low");
    await assert.rejects(readdir(join(f.root, "sessions")), { code: "ENOENT" });
    assert.equal(f.requests.length, 0);
  } finally { await f.close(); }
});

for (const fault of ["session-create", "config-save", "cancel-preparation", "unsupported-preference"] as const) {
  test(`model switch ${fault} preserves identity/continuation and removes prepared session`, async () => {
    const f = await fixture(["chat"]);
    try {
      await until(() => f.output().includes("Ask anything"));
      f.input.write("before\r");
      await until(() => composerAfterReply(f.output()));
      const sessions = await f.store.list();
      const create = f.store.create.bind(f.store);
      if (fault === "unsupported-preference") await writeFile(f.configPath, JSON.stringify({ reasoning: { fixture: { "fixture-one": "high" } } }));
      else f.store.create = async (metadata) => {
        if (fault === "session-create") throw new Error("fixture store failure");
        const next = await create(metadata);
        if (fault === "config-save") await mkdir(f.configPath);
        else f.input.write("\x03");
        return next;
      };
      f.input.write("/model\r");
      await until(() => f.output().includes("Select Provider"));
      f.input.write("\r");
      await until(() => f.output().includes("Model Picker - Fixture Provider"));
      f.input.write("two\r");
      await until(() => f.output().includes("Reasoning effort for fixture-two"));
      f.input.write("high\r");
      await until(() => f.output().includes(fault === "cancel-preparation" ? "cancelled before commit" : "Unable to apply model selection"));
      assert.deepEqual(await f.store.list(), sessions);
      if (fault === "session-create" || fault === "cancel-preparation") await assert.rejects(readFile(f.configPath), { code: "ENOENT" });
      f.input.write("after\r");
      await until(() => f.requests.length === 2);
      assert.equal((f.requests[1] as { model: string }).model, "fixture-one");
      assert.equal(f.turns[1]!.conversationResponseId, "fixture-response");
    } finally { await f.close(); }
  });
}

test("successful switch discards previous continuation and messages", async () => {
  const f = await fixture();
  try {
    await until(() => f.output().includes("Ask anything"));
    f.input.write("before\r");
    await until(() => composerAfterReply(f.output()));
    f.input.write("/model\r");
    await until(() => f.output().includes("Select Provider"));
    f.input.write("\r");
    await until(() => f.output().includes("Model Picker - Fixture Provider"));
    f.input.write("two\r");
    await until(() => f.output().includes("Reasoning effort for fixture-two"));
    f.input.write("high\r");
    await until(() => f.output().includes("Model changed. Started new session:"));
    const next = (await f.store.list()).find((session) => session.model === "fixture-two")!;
    assert.deepEqual(next.messages, []);
    assert.equal(next.continuation, undefined);
    f.input.write("after\r");
    await until(() => f.requests.length === 2);
    assert.equal(f.turns[1]!.conversationResponseId, undefined);
    assert.equal((f.requests[1] as { model: string }).model, "fixture-two");
  } finally { await f.close(); }
});

const accountSnapshot = (source: ModelDiscoverySnapshot["source"] = "live"): ModelDiscoverySnapshot => ({
  source, scope: "fixture-scope", fetchedAt: "2026-10-27T10:00:00.000Z",
  models: [{ id: "account-new", label: "Account Model", visible: true, reasoning: ["medium"] },
    { id: "account-hidden", label: "Hidden", visible: false, reasoning: ["high"] }],
});

test("account picker uses discovered models/reasoning, hides unlisted embedded IDs, and refreshes explicitly", async () => {
  const calls: boolean[] = [];
  const f = await fixture(["model"], async (options) => { calls.push(Boolean(options?.refresh)); return accountSnapshot(calls.length === 1 ? "cache" : "live"); });
  try {
    await until(() => f.output().includes("Select Provider"));
    assert.equal(calls.length, 0);
    let before = f.output().length;
    f.input.write("\r");
    await until(() => f.output().slice(before).includes("Account-listed (cache)"));
    assert.match(f.output().slice(before), /Updated 2026-10-27T10:00:00.000Z/);
    assert.match(f.output().slice(before), /fixture-one \[configured; not account-listed\]/);
    assert.doesNotMatch(f.output().slice(before), /fixture-two|account-hidden/);
    before = f.output().length;
    f.input.write("refresh\r");
    await until(() => f.output().slice(before).includes("Account-listed (live)"));
    assert.deepEqual(calls, [false, true]);
    await assert.rejects(readFile(f.configPath), { code: "ENOENT" });
    before = f.output().length;
    f.input.write("account-new\r");
    await until(() => f.output().slice(before).includes("Reasoning effort for account-new"));
    assert.doesNotMatch(f.output().slice(before), /\b(high|low|max)\b/);
    f.input.write("medium\r");
    await f.running;
    const saved = JSON.parse(await readFile(f.configPath, "utf8"));
    assert.equal(saved.models.fixture, "account-new");
    assert.equal(saved.reasoning.fixture["account-new"], "medium");
    assert.equal(f.requests.length, 0);
  } finally { await f.close(); }
});

for (const hiddenOnly of [false, true]) test(`empty visible catalogue is explained and refresh can recover (hidden-only: ${hiddenOnly})`, async () => {
  const calls: boolean[] = [];
  const f = await fixture(["model"], async (options) => {
    calls.push(Boolean(options?.refresh));
    return calls.length === 1 ? { ...accountSnapshot("cache"), models: hiddenOnly
      ? accountSnapshot().models.map((model) => ({ ...model, visible: false })) : [] } : accountSnapshot();
  });
  try {
    await until(() => f.output().includes("Select Provider"));
    const before = f.output().length;
    f.input.write("\r");
    await until(() => f.output().slice(before).includes("No visible account models"));
    assert.match(f.output().slice(before), /Refresh account models/);
    assert.doesNotMatch(f.output().slice(before), /Account-listed|fixture-two|account-new|account-hidden/);
    f.input.write("refresh\r");
    await until(() => f.output().includes("Account-listed (live)"));
    assert.match(f.output(), /account-new/);
    assert.deepEqual(calls, [false, true]);
    f.input.write("\x03");
    await f.running;
    await assert.rejects(readFile(f.configPath), { code: "ENOENT" });
    assert.equal(f.requests.length, 0);
  } finally { await f.close(); }
});

test("stale account picker cannot keep a saved explicit effort and can reset it to default", async () => {
  const f = await fixture(["model"], async () => accountSnapshot("stale"), { reasoning: { fixture: { "account-new": "medium" } } });
  try {
    await until(() => f.output().includes("Select Provider"));
    f.input.write("\r");
    await until(() => f.output().includes("Cached; refresh failed, access unverified"));
    const before = f.output().length;
    f.input.write("account-new\r");
    await until(() => f.output().slice(before).includes("Reasoning effort for account-new"));
    assert.doesNotMatch(f.output().slice(before), /medium|Keep current effort|Use this model/);
    f.input.write("\r");
    await f.running;
    const saved = JSON.parse(await readFile(f.configPath, "utf8"));
    assert.equal(saved.models.fixture, "account-new");
    assert.equal(saved.reasoning.fixture["account-new"], undefined);
  } finally { await f.close(); }
});

test("discovery failure exposes retry and configured ID, not embedded entitlement or raw errors", async () => {
  let calls = 0;
  const f = await fixture(["model"], async () => { if (++calls === 1) throw new Error("fixture-private-details"); return accountSnapshot(); });
  try {
    await until(() => f.output().includes("Select Provider"));
    const before = f.output().length;
    f.input.write("\r");
    await until(() => f.output().slice(before).includes("Discovery unavailable"));
    assert.match(f.output().slice(before), /Refresh account models/);
    assert.doesNotMatch(f.output().slice(before), /fixture-private-details|fixture-two|Account-listed/);
    f.input.write("refresh\r");
    await until(() => f.output().includes("Account-listed (live)"));
    f.input.write("\x03");
    await f.running;
    await assert.rejects(readFile(f.configPath), { code: "ENOENT" });
    assert.equal(calls, 2);
  } finally { await f.close(); }
});

for (const end of ["back", "ctrl-c", "eof", "sigint"] as const) test(`pending discovery ${end} aborts loading and ignores late completion`, async () => {
  let signal: AbortSignal | undefined;
  let resolve!: (value: ModelDiscoverySnapshot) => void;
  const pending = new Promise<ModelDiscoverySnapshot>((done) => { resolve = done; });
  const f = await fixture(["model"], async (options) => { signal = options?.signal; return pending; });
  try {
    await until(() => f.output().includes("Select Provider"));
    f.input.write("\r");
    await until(() => Boolean(signal));
    assert.match(f.output(), /Loading account models/);
    f.resizeSource.columns = 48;
    f.resizeSource.emit("resize");
    const before = f.output().length;
    if (end === "back") f.input.write("\x1b[D");
    else if (end === "ctrl-c") f.input.write("\x03");
    else if (end === "sigint") process.emit("SIGINT");
    else f.input.end();
    await until(() => Boolean(signal?.aborted));
    if (end === "back") await until(() => f.output().slice(before).includes("Select Provider"));
    else await f.running;
    const after = f.output().length;
    resolve(accountSnapshot());
    await delay(5);
    assert.equal(f.output().length, after);
    await assert.rejects(readFile(f.configPath), { code: "ENOENT" });
    assert.equal(f.requests.length, 0);
  } finally { resolve(accountSnapshot()); await f.close(); }
  assert.equal(f.input.isRaw, false);
  assert.equal(f.resizeSource.listenerCount("resize"), 0);
});

test("config get/set and sessions aliases reach local services without model requests", async () => {
  const root = await mkdtemp(join(tmpdir(), "dragons-entry-"));
  let output = "";
  const dependencies = { configPath: join(root, "config.json"), sessionDirectory: join(root, "sessions"), workingDirectory: root,
    write: (text: string) => { output += text; }, modelFactory: () => { assert.fail("local commands must not construct a model"); } };
  try {
    await main(["config", "set", "provider", "local"], dependencies);
    await main(["config", "set", "models.local", "fixture-model"], dependencies);
    output = "";
    await main(["config", "get", "models.local"], dependencies);
    assert.equal(output, "fixture-model\n");
    output = "";
    await main(["config", "get", "provider"], dependencies);
    assert.equal(output, "local\n");
    await main(["sessions"], dependencies);
    await assert.rejects(main(["model"], { ...dependencies, terminal: { inputIsTTY: false, outputIsTTY: false } }), /requires a TTY/);
    assert.doesNotMatch(output, /\x1b/);
  } finally { await rm(root, { recursive: true, force: true }); }
});
