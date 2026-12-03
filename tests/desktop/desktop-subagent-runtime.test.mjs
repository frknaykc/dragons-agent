import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createDragonsRuntime } from "../../dist/runtime.js";
import { createSessionStore } from "../../dist/session-store.js";
import { createSessionPlanStore } from "../../dist/plan.js";
import { loadDragonsConfig, saveDragonsConfig } from "../../dist/config.js";
import { createDesktopRuntime, desktopLocalControls } from "../../dist/desktop/host.js";
import { createDragonsProfileStore } from "../../dist/profiles.js";
import { DEFAULT_LOCAL_MODEL } from "../../dist/provider/local.js";
import { AsyncEntry } from "@napi-rs/keyring";
import { createProviderRegistry } from "../../dist/provider/registry.js";
import { createDesktopSettingsService } from "../../dist/desktop/settings-service.js";

for (const mode of ["single", "parallel", "nested", "orchestration", "deny", "cancel", "inherit"]) {
  test(`Desktop subagent Settings -> restarted runtime: ${mode}`, { timeout: 5_000 }, async (t) => {
    const root = await mkdtemp(join(tmpdir(), "dragons-subagent-runtime-"));
    t.after(() => rm(root, { recursive: true, force: true }));
    t.mock.method(globalThis, "fetch", async () => { throw new Error("Network forbidden"); });
    const calls = [];
    const instances = new Set();
    let taskId;
    let nested = false;
    let cancelChild;
    const started = new Promise((resolve) => { cancelChild = resolve; });
    const descriptor = (id) => ({
      id, label: id, defaultModel: `${id}-model`, credentialRequirement: "none",
      capabilities: { streaming: false, toolCalls: true, toolResultContinuation: true, usageMetadata: false },
      createModel: (context) => {
        const instance = {};
        return { async respond(request) {
          const signal = request.signal;
          const parent = request.tools.some((tool) => tool.name === "delegate_parallel_subagents");
          if (request.toolOutputs.length) return { responseId: "finished", text: "Completed", toolCalls: [] };
          calls.push({ provider: id, model: context.model, parent });
          if (parent) {
            const name = mode === "parallel" ? "delegate_parallel_subagents" : mode === "orchestration" ? "orchestrate_runnable" : "delegate_subagent";
            const args = mode === "parallel" ? { tasks: ["Inspect A", "Inspect B"] } : mode === "orchestration" ? { taskIds: [taskId] } : { task: "Inspect" };
            return { responseId: "parent-response", text: "", toolCalls: [{ callId: "delegate", name, arguments: JSON.stringify(args) }] };
          }
          assert.equal(instances.has(instance), false, "each child receives a fresh model instance");
          instances.add(instance);
          assert.equal(request.continuationState, undefined);
          assert.equal(request.previousResponseId, undefined);
          assert.equal(request.tools.some((tool) => tool.name === "write_fixture"), false);
          if (mode === "cancel") {
            cancelChild();
            await new Promise((_, reject) => {
              const abort = () => { const error = new Error("Cancelled child"); error.name = "AbortError"; reject(error); };
              if (signal.aborted) abort(); else signal.addEventListener("abort", abort, { once: true });
            });
          }
          if (mode === "nested" && !nested) {
            nested = true;
            return { responseId: "child-response", text: "", toolCalls: [{ callId: "nested", name: "delegate_subagent", arguments: JSON.stringify({ task: "Nested inspection" }) }] };
          }
          return { responseId: "child-response", text: "Advisory result", toolCalls: [] };
        } };
      },
    });
    const providers = createProviderRegistry([descriptor("primary"), descriptor("secondary")]);
    const configPath = join(root, "config.json");
    const service = createDesktopSettingsService({ configPath, profileName: "fixture", providers });
    t.after(() => service.close());
    const store = createSessionStore(join(root, "sessions"), { providerIds: providers.ids() });
    const base = { workingDirectory: root, providerRegistry: providers, sessionStore: store,
      memoryDirectory: join(root, "memory"), skillsDirectory: join(root, "skills"),
      tools: [{ name: "write_fixture", operation: "WRITE", description: "Forbidden child write", inputSchema: { type: "object", properties: {} }, execute: async () => { throw new Error("Child must never write"); } }] };
    const original = await createDragonsRuntime(base);
    t.after(() => original.dispose());
    const initial = await service.read();
    const saved = await service.save(initial.revision, JSON.stringify({ appearance: initial.appearance, defaults: initial.defaults,
      subagent: { provider: "secondary", model: "secondary-model", consent: "allow-context-sharing" } }));
    if (mode === "inherit") await service.save(saved.revision, JSON.stringify({ appearance: saved.appearance, defaults: saved.defaults, subagent: null }));
    const config = await loadDragonsConfig(configPath, providers.ids());
    const runtime = await createDragonsRuntime({ ...base, subagentModel: config.desktop.subagentModel });
    t.after(() => runtime.dispose());
    // A caller cannot mutate a boot-time selection after validation.
    if (config.desktop.subagentModel) config.desktop.subagentModel.provider = "primary";
    const session = await original.createSession();
    if (mode === "orchestration") taskId = (await createSessionPlanStore(store, session.id).add({ title: "Inspect", description: "Inspect fixture" })).id;
    await store.save({ ...await store.load(session.id), continuation: { responseId: "parent-only-continuation" } });
    const approvals = [];
    const run = await runtime.sendUserInput({ sessionId: session.id, content: "Delegate inspection" });
    const result = run.result.then(() => null, (error) => error);
    const cancel = mode === "cancel" ? started.then(() => runtime.cancelRun(run.id)) : Promise.resolve();
    for await (const event of run.events) if (event.type === "approval_requested") {
      approvals.push(event);
      runtime.resolveAuthorization({ runId: run.id, approvalId: event.approvalId, decision: mode === "deny" ? "deny" : "allow_once" });
    }
    await cancel;
    const error = await result;
    if (mode === "cancel") assert.equal(error?.name, "AgentRunCancelledError"); else assert.equal(error, null);
    assert.equal(approvals.length, mode === "nested" ? 2 : 1);
    assert.deepEqual(calls[0], { provider: "primary", model: "primary-model", parent: true });
    const children = calls.filter((call) => !call.parent);
    assert.equal(children.length, mode === "deny" ? 0 : ["parallel", "nested"].includes(mode) ? 2 : 1);
    for (const child of children) assert.deepEqual(child, { provider: mode === "inherit" ? "primary" : "secondary", model: mode === "inherit" ? "primary-model" : "secondary-model", parent: false });
    const persisted = await store.load(session.id);
    assert.equal(persisted.provider, "primary");
    assert.equal(persisted.model, "primary-model");
    if (mode === "single") {
      calls.length = 0;
      const unchanged = await original.sendUserInput({ sessionId: session.id, content: "Still inherits" });
      for await (const event of unchanged.events) if (event.type === "approval_requested") original.resolveAuthorization({ runId: unchanged.id, approvalId: event.approvalId, decision: "allow_once" });
      await unchanged.result;
      assert.deepEqual(calls.filter((call) => !call.parent).map((call) => call.provider), ["primary"]);
    }
  });
}

test("real Desktop host applies saved subagent model only after restart without credentials or network", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "dragons-subagent-host-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const native = ["getPassword", "setPassword", "deletePassword"].map((method) =>
    t.mock.method(AsyncEntry.prototype, method, async () => { throw new Error("Native credentials forbidden"); }));
  const requests = [];
  t.mock.method(globalThis, "fetch", async (url, init) => {
    assert.equal(String(url), "http://127.0.0.1:11434/v1/chat/completions");
    assert.equal(new Headers(init.headers).has("authorization"), false);
    const body = JSON.parse(init.body);
    requests.push(body);
    // The real host has a large catalogue: discover and activate before delegating.
    const steps = [
      { name: "tool_search", arguments: JSON.stringify({ query: "delegate_subagent" }) },
      { name: "tool_describe", arguments: JSON.stringify({ names: ["delegate_subagent"] }) },
      { name: "delegate_subagent", arguments: JSON.stringify({ task: "Inspect safely" }) },
    ];
    const call = steps[requests.length - 1];
    const delta = call ? { tool_calls: [{ index: 0, id: `host-call-${requests.length}`, type: "function", function: call }] } : { content: "Completed" };
    const chunk = { id: `response-${requests.length}`, choices: [{ index: 0, delta, finish_reason: call ? "tool_calls" : "stop" }] };
    return new Response(`data: ${JSON.stringify(chunk)}\n\ndata: [DONE]\n\n`, { headers: { "content-type": "text/event-stream" } });
  });
  const options = { configPath: join(root, "config.json"), profileName: "subagent-host-fixture" };
  const profile = createDragonsProfileStore({ configPath: options.configPath }).paths(options.profileName);
  await saveDragonsConfig({ provider: "local", model: "parent-fixture-model" }, profile.configPath);
  let runtime = await createDesktopRuntime(root, options);
  let controls = desktopLocalControls(runtime);
  t.after(async () => { await controls.close(); await runtime.dispose(); });
  const before = await controls.settings.read();
  const selected = { provider: "local", model: DEFAULT_LOCAL_MODEL, consent: "allow-context-sharing" };
  await controls.settings.save(before.revision, JSON.stringify({ appearance: before.appearance, defaults: before.defaults, subagent: selected }));
  const runDelegation = async () => {
    const session = await runtime.createSession();
    assert.equal(session.model, "parent-fixture-model");
    const run = await runtime.sendUserInput({ sessionId: session.id, content: "Delegate without changing my main model" });
    for await (const event of run.events) if (event.type === "approval_requested") runtime.resolveAuthorization({ runId: run.id, approvalId: event.approvalId, decision: "allow_once" });
    await run.result;
    return requests.splice(0).map((body) => body.model);
  };
  assert.deepEqual(await runDelegation(), Array(5).fill("parent-fixture-model"));
  await controls.close(); await runtime.dispose();
  runtime = await createDesktopRuntime(root, options);
  controls = desktopLocalControls(runtime);
  assert.deepEqual((await controls.settings.read()).subagent, selected);
  assert.deepEqual(await runDelegation(), ["parent-fixture-model", "parent-fixture-model", "parent-fixture-model", DEFAULT_LOCAL_MODEL, "parent-fixture-model"]);
  for (const operation of native) assert.equal(operation.mock.callCount(), 0);
});
