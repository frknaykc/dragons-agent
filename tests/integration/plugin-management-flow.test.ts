import assert from "node:assert/strict";
import { lstat, mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { Readable } from "node:stream";
import test from "node:test";
import { main } from "../../dist/cli.js";
import { parseCliCommand } from "../../dist/cli/commands.js";
import { createPluginManagementService, type PluginManagementService } from "../../dist/plugin-management.js";
import { PluginRegistry } from "../../dist/plugins.js";
import type { PluginManagementMutation, PluginManagementResult } from "../../dist/plugin-management-contracts.js";
import { createProviderRegistry } from "../../dist/provider/registry.js";
import { createDragonsRuntime, type RuntimeSession } from "../../dist/runtime.js";
import { createSessionStore } from "../../dist/session-store.js";
import type { AgentModel } from "../../dist/agent.js";
import type { AgentTool } from "../../dist/tools.js";
import { DesktopBridge, type DesktopBridgeReply } from "../../dist/desktop/bridge.js";
import { createDesktopRuntime, desktopLocalControls } from "../../dist/desktop/host.js";
import { createDragonsProfileStore } from "../../dist/profiles.js";
import { saveDragonsConfig } from "../../dist/config.js";

const list = { action: "list", source: "bundled", scope: "PROFILE" } as const;
async function consent(service: PluginManagementService, action: PluginManagementMutation["action"], version = "1.0.0"): Promise<PluginManagementMutation> {
  const state = await service.request(list); assert.ok(state.ok && state.action === "list");
  const entry = state.entries.find((row) => row.target.version === version)!;
  assert.notEqual(entry.enablement.state, "unavailable");
  return { action, scope: "PROFILE", target: entry.target, confirmed: true,
    expectedInstalled: action === "install" ? null : entry.installed.state === "installed_unchanged" ? entry.installed.revision : entry.target,
    expectedEnabled: entry.enablement.state === "enabled" || entry.enablement.state === "invalidated" ? entry.enablement.target : null,
    expectedEnablementRevision: state.enablementRevision } as PluginManagementMutation;
}
async function mutate(service: PluginManagementService, action: PluginManagementMutation["action"]) {
  const result = await service.request(await consent(service, action)); assert.ok(result.ok, JSON.stringify(result)); return result;
}
const provider = (model: AgentModel) => createProviderRegistry([{ id: "fixture", label: "Fixture", defaultModel: "fixture-1", credentialRequirement: "none",
  capabilities: { streaming: false, toolCalls: true, toolResultContinuation: true, usageMetadata: false }, createModel: () => model }]);
const value = <T>(reply: DesktopBridgeReply): T => { assert.ok(reply.ok, JSON.stringify(reply)); return reply.value as T; };
const gate = () => { let resolve!: () => void; const promise = new Promise<void>((done) => { resolve = done; }); return { promise, resolve }; };

test("real CLI strict grammar and full-pin lifecycle never constructs factories or reads non-TTY stdin", async (t) => {
  const root = await realpath(await mkdtemp(join(tmpdir(), "plugins-cli-"))); t.after(() => rm(root, { recursive: true, force: true }));
  const profile = join(root, "profile"); const service = createPluginManagementService(profile); t.after(() => service.close());
  const factory = t.mock.method(PluginRegistry.prototype, "tools");
  let output = "";
  const deps = { workingDirectory: root, configPath: join(profile, "config.json"), config: {}, tools: [],
    skillsDirectory: join(root, "skills"), memoryDirectory: join(root, "memory"),
    input: new Readable({ read() { assert.fail("Must not read stdin"); } }), terminal: { inputIsTTY: false, outputIsTTY: false },
    write: (text: string) => { output += text; }, modelFactory: () => { assert.fail("Management must not construct models"); } };
  for (const args of [["list", "--yes"], ["show", "bundled", "../x", "1.0.0"], ["list", "--scope", "project"],
    ["enable", "bundled", "hello", "1.0.0", "--yes"], ["list", "--scope", "profile", "--scope", "profile"]]) assert.throws(() => parseCliCommand(["plugins", ...args]));
  await main(["plugins", "list"], deps);
  await assert.rejects(lstat(profile), { code: "ENOENT" });
  await assert.rejects(main(["plugins", "install", "bundled", "hello", "1.0.0"], deps), /CONFIRMATION_REQUIRED/);
  for (const [action, version] of [["install", "1.0.0"], ["enable", "1.0.0"], ["disable", "1.0.0"], ["update", "1.1.0"], ["remove", "1.1.0"]] as const) {
    const request = await consent(service, action, version);
    await main(["plugins", action, "bundled", "hello", version, "--yes", "--sha256", request.target.sha256,
      "--expected-installed", JSON.stringify(request.expectedInstalled), "--expected-enabled", JSON.stringify(request.expectedEnabled),
      "--expected-enablement-revision", request.expectedEnablementRevision ?? "null"], deps);
  }
  assert.equal(factory.mock.callCount(), 0); assert.match(output, /remove committed/);
});

test("both direct CLI run sites consume profile tools; interactive management stays local", async (t) => {
  const root = await realpath(await mkdtemp(join(tmpdir(), "plugins-cli-runs-"))); t.after(() => rm(root, { recursive: true, force: true }));
  const service = createPluginManagementService(root); t.after(() => service.close());
  await mutate(service, "install"); await mutate(service, "enable");
  let calls = 0;
  const model: AgentModel = { async respond(input) { calls++; assert.ok(input.tools.some((tool) => tool.name === "plugin_hello_greet")); return { responseId: String(calls), text: "done", toolCalls: [] }; } };
  const deps = { workingDirectory: root, configPath: join(root, "config.json"), config: {}, model, tools: [],
    skillsDirectory: join(root, "skills"), memoryDirectory: join(root, "memory"), sessionStore: createSessionStore(join(root, "sessions")), write: () => {} };
  await main(["hello"], { ...deps, input: Readable.from([]), terminal: { inputIsTTY: false, outputIsTTY: false } });
  await main([], { ...deps, input: Readable.from(["/plugins list\nhello\n/exit\n"]), terminal: { inputIsTTY: true, outputIsTTY: true, color: false } });
  assert.equal(calls, 2);
});

test("runtime explicit opt-in preserves EXECUTE denial/allow, read-only exclusion, disable and restart", async (t) => {
  const root = await realpath(await mkdtemp(join(tmpdir(), "plugins-runtime-"))); t.after(() => rm(root, { recursive: true, force: true }));
  const service = createPluginManagementService(root); t.after(() => service.close());
  await mutate(service, "install"); await mutate(service, "enable");
  let visible = false; const outputs: string[] = [];
  const providers = provider({ async respond(input) {
    visible = input.tools.some((tool) => tool.name === "plugin_hello_greet");
    if (input.toolOutputs.length) { outputs.push(input.toolOutputs[0]!.output); return { responseId: "done", text: "done", toolCalls: [] }; }
    return { responseId: "call", text: "done", toolCalls: visible ? [{ callId: "greet", name: "plugin_hello_greet", arguments: '{"name":"Ada"}' }] : [] };
  } });
  const options = { workingDirectory: root, providerRegistry: providers, sessionStore: createSessionStore(join(root, "sessions"), { providerIds: providers.ids() }), tools: [],
    memoryDirectory: join(root, "memory"), skillsDirectory: join(root, "skills"), profilePlugins: service };
  const runtime = await createDragonsRuntime(options); t.after(() => runtime.dispose());
  for (const decision of ["deny", "allow_once"] as const) {
    const session = await runtime.createSession({ provider: "fixture" });
    const run = await runtime.sendUserInput({ sessionId: session.id, content: "greet", profilePlugins: true });
    let approvals = 0;
    for await (const event of run.events) if (event.type === "approval_requested") {
      approvals++; assert.equal(event.operation, "EXECUTE");
      assert.deepEqual(await service.request(list), { ok: false, error: { code: "BUSY" } });
      assert.equal(runtime.resolveAuthorization({ runId: run.id, approvalId: event.approvalId, decision }), true);
    }
    await run.result; assert.equal(approvals, 1);
  }
  assert.doesNotMatch(outputs[0]!, /Hello, Ada/); assert.match(outputs[1]!, /Ada/);
  for (const mode of [{}, { profilePlugins: true, readOnly: true }, { profilePlugins: true, noTools: true }]) {
    const session = await runtime.createSession({ provider: "fixture" }); const run = await runtime.sendUserInput({ sessionId: session.id, content: "inspect", ...mode });
    for await (const _event of run.events) { /* Drain. */ } await run.result; assert.equal(visible, false);
  }
  await mutate(service, "disable"); await runtime.dispose(); await service.close();
  const restarted = createPluginManagementService(root); t.after(() => restarted.close());
  const next = await createDragonsRuntime({ ...options, profilePlugins: restarted }); t.after(() => next.dispose());
  const session = await next.createSession({ provider: "fixture" }); const run = await next.sendUserInput({ sessionId: session.id, content: "inspect", profilePlugins: true });
  for await (const _event of run.events) { /* Drain. */ } await run.result; assert.equal(visible, false);
});

for (const capacity of [false, true]) test(`actual merged runtime rejects ${capacity ? "capacity" : "collision"} before provider invocation`, async (t) => {
  const root = await realpath(await mkdtemp(join(tmpdir(), "plugins-merge-"))); t.after(() => rm(root, { recursive: true, force: true }));
  const service = createPluginManagementService(root); t.after(() => service.close()); await mutate(service, "install"); await mutate(service, "enable");
  const tool: AgentTool = { name: "plugin_hello_greet", operation: "READ", description: "fixture", inputSchema: { type: "object", properties: {} }, async execute() { return { ok: true, output: "" }; } };
  const providers = provider({ async respond() { assert.fail("Invalid composition must not call provider"); } });
  const runtime = await createDragonsRuntime({ workingDirectory: root, providerRegistry: providers, profilePlugins: service,
    sessionStore: createSessionStore(join(root, "sessions"), { providerIds: providers.ids() }), memoryDirectory: join(root, "memory"), skillsDirectory: join(root, "skills"),
    tools: capacity ? Array.from({ length: 2048 }, (_, index) => ({ ...tool, name: `fixture_${index}` })) : [tool] });
  t.after(() => runtime.dispose()); const session = await runtime.createSession({ provider: "fixture" });
  const run = await runtime.sendUserInput({ sessionId: session.id, content: "inspect", profilePlugins: true });
  const result = assert.rejects(run.result, capacity ? /count limit/ : /conflicts/);
  for await (const _event of run.events) { /* Drain. */ } await result;
});

test("run reservation covers snapshot through composition and close cancels/drains it", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "plugins-lease-")); t.after(() => rm(root, { recursive: true, force: true }));
  const service = createPluginManagementService(root); const entered = gate(); const release = gate();
  const running = service.run(async (_tools, signal) => { entered.resolve(); await release.promise; assert.equal(signal.aborted, true); });
  assert.deepEqual(await service.request(list), { ok: false, error: { code: "BUSY" } });
  await entered.promise; let drained = false; const closing = service.close().then(() => { drained = true; });
  assert.equal(drained, false); assert.deepEqual(await service.request(list), { ok: false, error: { code: "CLOSED" } });
  release.resolve(); await running; await closing;
});

test("bridge send opts into tools and reserves management until the active turn ends", async (t) => {
  const root = await realpath(await mkdtemp(join(tmpdir(), "plugins-bridge-run-"))); t.after(() => rm(root, { recursive: true, force: true }));
  const plugins = createPluginManagementService(root); await mutate(plugins, "install"); await mutate(plugins, "enable");
  const entered = gate(); const release = gate();
  const providers = provider({ async respond(input) {
    assert.ok(input.tools.some((tool) => tool.name === "plugin_hello_greet")); entered.resolve(); await release.promise;
    return { responseId: "done", text: "done", toolCalls: [] };
  } });
  const runtime = await createDragonsRuntime({ workingDirectory: root, providerRegistry: providers, profilePlugins: plugins, tools: [],
    sessionStore: createSessionStore(join(root, "sessions"), { providerIds: providers.ids() }), memoryDirectory: join(root, "memory"), skillsDirectory: join(root, "skills") });
  const unsupported = async (): Promise<never> => { throw Error("Unused fixture method"); };
  const bridge = new DesktopBridge(runtime, () => {}, { plugins, sessions: unsupported, auth: unsupported, login: unsupported, logout: unsupported,
    profiles: unsupported, createProfile: unsupported, selectProfile: unsupported, close: plugins.close });
  t.after(async () => { release.resolve(); await bridge.close(); });
  const session = value<RuntimeSession>(await bridge.request({ type: "create", provider: "fixture" }));
  const request = await consent(plugins, "disable");
  value(await bridge.request({ type: "send", content: "inspect" })); await entered.promise;
  const busy = await bridge.request({ type: "plugins", sessionId: session.id, content: JSON.stringify(request) });
  assert.ok(!busy.ok && busy.error.code === "BUSY");
  assert.deepEqual(await plugins.request(request), { ok: false, error: { code: "BUSY" } });
  release.resolve(); await bridge.close();
});

test("real Desktop host plugin envelope is profile-owned, strict, guarded and drained", async (t) => {
  const root = await realpath(await mkdtemp(join(tmpdir(), "plugins-desktop-"))); t.after(() => rm(root, { recursive: true, force: true }));
  const configPath = join(root, "settings", "config.json"); const profiles = createDragonsProfileStore({ configPath });
  const alpha = await profiles.create("alpha"); const beta = await profiles.create("beta"); await saveDragonsConfig({ provider: "local", model: "fixture" }, alpha.configPath);
  const runtime = await createDesktopRuntime(root, { configPath, profileName: "alpha" }); const controls = desktopLocalControls(runtime); assert.ok(controls?.plugins);
  const bridge = new DesktopBridge(runtime, () => {}, controls); t.after(() => bridge.close());
  const command = { type: "plugins", sessionId: "00000000-0000-0000-0000-000000000001", content: JSON.stringify(list) };
  const absent = await bridge.request(command); assert.ok(!absent.ok && absent.error.code === "NO_SESSION");
  const session = value<RuntimeSession>(await bridge.request({ type: "create", provider: "local" }));
  const stale = await bridge.request(command); assert.ok(!stale.ok && stale.error.code === "STALE_SESSION"); command.sessionId = session.id;
  for (const bad of [{ ...command, root }, { ...command, content: "{" }]) { const reply = await bridge.request(bad); assert.ok(!reply.ok && reply.error.code === "INVALID_MESSAGE"); }
  const pending = bridge.request(command); const busy = await bridge.request(command); assert.ok(!busy.ok && busy.error.code === "BUSY"); await pending;
  command.content = JSON.stringify(await consent(controls.plugins, "install"));
  assert.ok(value<PluginManagementResult>(await bridge.request(command)).ok);
  await lstat(join(dirname(alpha.configPath), "plugins", "hello", "plugin.json"));
  await assert.rejects(lstat(join(dirname(beta.configPath), "plugins")), { code: "ENOENT" });
  await bridge.close(); assert.deepEqual(await controls.plugins.request(list), { ok: false, error: { code: "CLOSED" } });
});
