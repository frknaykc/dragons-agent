import assert from "node:assert/strict";
import { mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { Readable } from "node:stream";
import test from "node:test";
import type { AgentModel } from "../../dist/agent.js";
import { main } from "../../dist/cli.js";
import { saveDragonsConfig } from "../../dist/config.js";
import { createDragonsProfileStore } from "../../dist/profiles.js";
import { createPluginManagementService } from "../../dist/plugin-management.js";
import { createDragonsRuntime, type RuntimeEvent } from "../../dist/runtime.js";
import { createSessionStore } from "../../dist/session-store.js";
import { createRuntimeSessionLoop } from "../../dist/session-loop-runtime.js";
import { createDesktopRuntime, desktopLocalControls } from "../../dist/desktop/host.js";
import { DesktopBridge } from "../../dist/desktop/bridge.js";
import { createSharedRuntimeHost } from "../../dist/shared-runtime.js";
import { connectRemoteRuntime } from "../../dist/remote/runtime.js";
import { RemoteClient, type RemoteClientOptions } from "../../dist/remote/client.js";
import { ProviderRegistry } from "../../dist/provider/registry.js";
import { enableHello, fixtureProviders, gate, helloCall, pluginMutate } from "../fixtures/plugin-management.js";

const answer = { responseId: "done", text: "done", toolCalls: [] };
async function fixture() {
  const root = await realpath(await mkdtemp(join(tmpdir(), "plugin-entrypoints-")));
  const configPath = join(root, "settings", "config.json");
  const profiles = createDragonsProfileStore({ configPath }); const profile = await profiles.create("fixture");
  await saveDragonsConfig({ provider: "local", model: "fixture-1" }, profile.configPath);
  const service = createPluginManagementService(dirname(profile.configPath)); await enableHello(service);
  return { root, configPath, profile, service, async close() { await service.close(); await rm(root, { recursive: true, force: true }); } };
}
async function drain(run: { events: AsyncIterable<RuntimeEvent>; result: Promise<unknown> }, runtime: { resolveAuthorization: (input: { runId: string; approvalId: string; decision: "allow_once" }) => boolean }) {
  for await (const event of run.events) if (event.type === "approval_requested") runtime.resolveAuthorization({ runId: event.runId, approvalId: event.approvalId, decision: "allow_once" });
  await run.result;
}

for (const entry of ["runtime", "cli"] as const) test(`${entry}: enabled foreground plugin executes but actual sequential/parallel child models cannot execute it`, { timeout: 15_000 }, async () => {
  const f = await fixture(); let instances = 0, childAttempts = 0, parentExecutions = 0;
  const providers = fixtureProviders((): AgentModel => {
    const index = instances++; let turn = 0;
    return { async respond(input) {
      const exposed = input.tools.some((tool) => tool.name === helloCall.name);
      assert.equal(exposed, index === 0, `model ${index} exposure`);
      if (index !== 0) {
        if (!turn++) return { responseId: `child-${index}`, text: "", toolCalls: [helloCall] };
        assert.match(input.toolOutputs[0]!.output, /Unknown tool/); childAttempts++; return answer;
      }
      if (!turn++) return { responseId: "parent", text: "", toolCalls: [helloCall,
        { callId: "single", name: "delegate_subagent", arguments: '{"task":"child attempt"}' },
        { callId: "parallel", name: "delegate_parallel_subagents", arguments: '{"tasks":["child A","child B"]}' }] };
      assert.match(input.toolOutputs[0]!.output, /Hello, Ada!/); parentExecutions++;
      assert.ok(input.toolOutputs.slice(1).every((output) => !/denied|Unknown tool/.test(output.output)));
      return answer;
    } };
  });
  try {
    if (entry === "cli") {
      await main(["profile", "select", "fixture"], { configPath: f.configPath, write() {} });
      const input = Readable.from(["yes\nyes\nyes\n"]) as NodeJS.ReadStream; Object.defineProperty(input, "isTTY", { value: true });
      await main(["parent task"], { configPath: f.configPath, config: { version: 1, provider: "fixture" }, workingDirectory: f.root, providerRegistry: providers, tools: [], input, write() {} });
    } else {
      const runtime = await createDragonsRuntime({ workingDirectory: f.root, providerRegistry: providers, profilePlugins: f.service, tools: [],
        sessionStore: createSessionStore(f.profile.sessionDirectory, { providerIds: providers.ids() }), memoryDirectory: f.profile.memoryDirectory, skillsDirectory: f.profile.skillsDirectory });
      try { const session = await runtime.createSession(); await drain(await runtime.sendUserInput({ sessionId: session.id, content: "parent task", profilePlugins: true }), runtime); }
      finally { await runtime.dispose(); }
    }
    assert.equal(instances, 4); assert.equal(childAttempts, 3); assert.equal(parentExecutions, 1);
  } finally { await f.close(); }
});

test("Desktop cron and runtime session-loop execute READ probes, never the enabled foreground plugin", { timeout: 15_000 }, async (t) => {
  const f = await fixture(); let reads = 0, rejected = 0, exposedChecks = 0;
  const providers = fixtureProviders(() => { let turn = 0; return { async respond(input) {
    assert.ok(!input.tools.some((tool) => tool.name === helloCall.name)); exposedChecks++;
    if (!turn++) return { responseId: "attempt", text: "", toolCalls: [helloCall, { callId: "probe", name: "read_file", arguments: '{"path":"probe.txt"}' }] };
    assert.match(input.toolOutputs[0]!.output, /Unknown tool/); assert.match(input.toolOutputs[1]!.output, /read-ok/); reads++; rejected++; return answer;
  } }; });
  const modelFactory = providers.get("fixture").createModel;
  t.mock.method(ProviderRegistry.prototype, "createModel", () => modelFactory({}));
  await saveDragonsConfig({ provider: "local", model: "fixture" }, f.profile.configPath);
  await writeFile(join(f.root, "probe.txt"), "read-ok");
  const runtime = await createDesktopRuntime(f.root, { configPath: f.configPath, profileName: "fixture" });
  const local = desktopLocalControls(runtime)!;
  let loop: ReturnType<typeof createRuntimeSessionLoop> | undefined;
  try {
    const created = await local.cron!({ action: "add", expression: "0 0 1 1 *", prompt: "cron probe" });
    const id = created.match(/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}/)![0]!;
    await local.cron!({ action: "trigger", id });
    const session = await runtime.createSession();
    loop = createRuntimeSessionLoop({ runtime, config: { sessionId: session.id, prompt: "loop probe", intervalMs: 3_600_000, maxRuns: 1 }, onError(error) { throw error; } });
    loop.start(); assert.equal(await loop.tick(), true);
    assert.equal(reads, 2); assert.equal(rejected, 2); assert.equal(exposedChecks, 4);
  } finally { await loop?.stop(); await local.close!(); await runtime.dispose(); await f.close(); }
});

test("remote runtime → injected transport → real shared-host bridge excludes enabled local plugins even with attempted opt-in", { timeout: 15_000 }, async (t) => {
  const f = await fixture(); let rejected = 0;
  const providers = fixtureProviders(() => { let turn = 0; return { async respond(input) {
    assert.ok(!input.tools.some((tool) => tool.name === helloCall.name));
    if (!turn++) return { responseId: "remote-attempt", text: "", toolCalls: [helloCall] };
    assert.match(input.toolOutputs[0]!.output, /Unknown tool/); rejected++; return answer;
  } }; });
  // Injecting the enabled service makes accidental promotion observable; the remote bridge has no local controls.
  const runtime = await createDragonsRuntime({ workingDirectory: f.root, providerRegistry: providers, profilePlugins: f.service, tools: [],
    sessionStore: createSessionStore(f.profile.sessionDirectory, { providerIds: providers.ids() }), memoryDirectory: f.profile.memoryDirectory, skillsDirectory: f.profile.skillsDirectory });
  const shared = createSharedRuntimeHost(runtime); const disconnected = gate(); let bridge: DesktopBridge | undefined;
  t.mock.method(RemoteClient, "connect", async (options: RemoteClientOptions) => {
    bridge = new DesktopBridge(shared.connect("fixture-remote"), options.onEvent!);
    return { request: (command: unknown) => bridge!.request(command), close: async () => { await bridge!.close(); disconnected.resolve(); }, disconnected: disconnected.promise } as unknown as RemoteClient;
  });
  const remote = await connectRemoteRuntime({ url: "http://127.0.0.1:1", token: "fixture-unused-no-network" });
  try {
    const session = await remote.createSession();
    await drain(await remote.sendUserInput({ sessionId: session.id, content: "remote attempt", profilePlugins: true }), remote);
    assert.equal(rejected, 1);
  } finally { await remote.dispose(); await shared.close(); await f.close(); }
});

test("running foreground snapshot stays immutable across external update; next run loses enabled tools", { timeout: 15_000 }, async () => {
  const f = await fixture(); const entered = gate(), release = gate(); let instances = 0, executed = 0;
  const providers = fixtureProviders(() => { const instance = instances++; let turn = 0; return { async respond(input) {
    assert.equal(input.tools.some((tool) => tool.name === helloCall.name), instance === 0);
    if (instance > 0) return answer;
    if (!turn++) { entered.resolve(); await release.promise; return { responseId: "old", text: "", toolCalls: [helloCall] }; }
    assert.match(input.toolOutputs[0]!.output, /Hello, Ada!/); executed++; return answer;
  } }; });
  const runtime = await createDragonsRuntime({ workingDirectory: f.root, providerRegistry: providers, profilePlugins: f.service, tools: [],
    sessionStore: createSessionStore(f.profile.sessionDirectory, { providerIds: providers.ids() }), memoryDirectory: f.profile.memoryDirectory, skillsDirectory: f.profile.skillsDirectory });
  const external = createPluginManagementService(dirname(f.profile.configPath));
  try {
    const session = await runtime.createSession(); const run = await runtime.sendUserInput({ sessionId: session.id, content: "first", profilePlugins: true });
    const pending = drain(run, runtime); await entered.promise;
    await pluginMutate(external, "update", "1.1.0"); release.resolve(); await pending;
    await drain(await runtime.sendUserInput({ sessionId: session.id, content: "next", profilePlugins: true }), runtime);
    assert.equal(executed, 1); assert.equal(instances, 2);
    const snapshot = await external.snapshot(); assert.ok(snapshot.ok); assert.deepEqual(snapshot.snapshot.tools, []);
  } finally { release.resolve(); await runtime.dispose(); await external.close(); await f.close(); }
});
