import assert from "node:assert/strict";
import { mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";

import type { AgentModel } from "../../dist/agent.js";
import { DesktopBridge, type DesktopBridgeReply } from "../../dist/desktop/bridge.js";
import { createDesktopWorkspaceBrowser } from "../../dist/desktop/workspace-browser.js";
import { createMemoryStore } from "../../dist/memory.js";
import { createProviderRegistry } from "../../dist/provider/registry.js";
import { createDragonsRuntime, type DragonsRuntime, type RuntimeEvent, type RuntimeRunHandle, type RuntimeSession, type RuntimeStatus } from "../../dist/runtime.js";
import { createSessionStore, type SessionStore } from "../../dist/session-store.js";
import type { AgentTool } from "../../dist/tools.js";

function deferred<T = void>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}

function value<T>(reply: DesktopBridgeReply): T {
  assert.equal(reply.ok, true, JSON.stringify(reply));
  if (!reply.ok) throw new Error("Expected success.");
  return reply.value as T;
}

function failure(reply: DesktopBridgeReply, code: string): void {
  assert.equal(reply.ok, false);
  if (reply.ok) throw new Error("Expected failure.");
  assert.equal(reply.error.code, code);
  assert.ok(reply.error.message.length < 120);
}

function eventLog() {
  const events: RuntimeEvent[] = [];
  const listeners = new Set<() => void>();
  return {
    events,
    emit(event: RuntimeEvent) {
      events.push(event);
      for (const listener of listeners) listener();
    },
    wait<T extends RuntimeEvent["type"]>(type: T, runId?: string): Promise<Extract<RuntimeEvent, { type: T }>> {
      return new Promise((resolve) => {
        const check = () => {
          const event = events.find((entry) => entry.type === type && (runId === undefined || entry.runId === runId));
          if (event) {
            listeners.delete(check);
            resolve(event as Extract<RuntimeEvent, { type: T }>);
          }
        };
        listeners.add(check);
        check();
      });
    },
  };
}

const finalModel = (): AgentModel => ({
  async respond(_request, delta) {
    delta?.("Desktop ");
    delta?.("answer.");
    return { responseId: "fixture-final", text: "Desktop answer.", textWasStreamed: true, toolCalls: [] };
  },
});

async function fixture(t: TestContext, options: {
  createModel?: () => AgentModel;
  tools?: AgentTool[];
  wrapStore?: (store: SessionStore) => SessionStore;
  wrapRuntime?: (runtime: DragonsRuntime) => DragonsRuntime;
  emit?: (event: RuntimeEvent) => void;
} = {}) {
  const root = await realpath(await mkdtemp(join(tmpdir(), "dragons-desktop-")));
  const registry = createProviderRegistry([{
    id: "fixture", label: "Fixture", defaultModel: "fixture-1", credentialRequirement: "none",
    capabilities: { streaming: true, toolCalls: true, toolResultContinuation: true, usageMetadata: false },
    createModel: options.createModel ?? finalModel,
  }]);
  const store = createSessionStore(join(root, "sessions"), { providerIds: registry.ids() });
  const memory = createMemoryStore(join(root, "memory"));
  const runtime = await createDragonsRuntime({
    workingDirectory: root, providerRegistry: registry,
    sessionStore: options.wrapStore?.(store) ?? store, memoryStore: memory,
    skillsDirectory: join(root, "skills"), tools: options.tools ?? [],
  });
  const log = eventLog();
  const bridge = new DesktopBridge(options.wrapRuntime?.(runtime) ?? runtime, (event) => {
    log.emit(event);
    options.emit?.(event);
  });
  t.after(async () => {
    await bridge.close();
    await runtime.dispose();
    await rm(root, { recursive: true, force: true });
  });
  return { root, bridge, runtime, store, memory, log };
}

async function create(bridge: DesktopBridge): Promise<RuntimeSession> {
  return value<RuntimeSession>(await bridge.request({ type: "create", provider: "fixture", model: "fixture-1" }));
}

async function send(bridge: DesktopBridge): Promise<{ runId: string; sessionId: string }> {
  return value(await bridge.request({ type: "send", content: "A deterministic desktop request." }));
}

test("M73 creates a session, streams runtime events, completes and resumes persisted context", { timeout: 10_000 }, async (t) => {
  const f = await fixture(t);
  const providers = value<Array<{ id: string }>>(await f.bridge.request({ type: "providers" }));
  assert.deepEqual(providers.map((entry) => entry.id), ["fixture"]);
  const session = await create(f.bridge);
  const run = await send(f.bridge);
  assert.equal(run.sessionId, session.id);
  const completed = await f.log.wait("run_completed", run.runId);
  assert.equal(completed.result.finalText, "Desktop answer.");
  assert.equal(f.log.events.filter((event) => event.type === "assistant_delta").map((event) => event.text).join(""), "Desktop answer.");
  assert.ok(f.log.events.every((event) => event.sessionId === session.id && event.runId === run.runId));
  const status = value<RuntimeStatus>(await f.bridge.request({ type: "status" }));
  assert.equal(status.activeRunId, undefined);
  assert.equal(status.session?.messageCount, 2);
  assert.equal("continuation" in (status.session ?? {}), false);

  const other = await create(f.bridge);
  assert.notEqual(other.id, session.id);
  failure(await f.bridge.request({ type: "send", sessionId: session.id, content: "Stale UI send" }), "STALE_SESSION");
  const resumed = value<RuntimeSession>(await f.bridge.request({ type: "resume", sessionId: session.id }));
  assert.equal(resumed.id, session.id);
  assert.equal(resumed.hasContinuation, true);
  const again = await send(f.bridge);
  await f.log.wait("run_completed", again.runId);
  assert.equal((await f.store.load(session.id))?.messages.length, 4);
});

test("Desktop workspace READ controls validate IPC, require host support and close without exposing host paths", async (t) => {
  const f = await fixture(t);
  failure(await f.bridge.request({ type: "workspace_list", path: "" }), "INVALID_MESSAGE");
  const browser = createDesktopWorkspaceBrowser(f.root);
  const bridge = new DesktopBridge(f.runtime, () => {}, { workspaceList: browser.list, workspacePreview: browser.preview } as never);
  t.after(() => bridge.close());
  await writeFile(join(f.root, "hello.txt"), "Hello\n");
  for (const invalid of [{ type: "workspace_list", path: "", extra: "x" }, { type: "workspace_preview", path: 2 },
    { type: "workspace_preview", path: "../hello.txt" }, { type: "workspace_list", path: ".git" }]) {
    failure(await bridge.request(invalid), "INVALID_MESSAGE");
  }
  const listing = value<{ entries: { name: string; path: string; kind: string }[] }>(await bridge.request({ type: "workspace_list", path: "" }));
  assert.ok(listing.entries.some((entry) => entry.name === "hello.txt" && entry.path === "hello.txt" && entry.kind === "file"));
  assert.equal(JSON.stringify(listing).includes(f.root), false);
  assert.deepEqual(value(await bridge.request({ type: "workspace_preview", path: "hello.txt" })),
    { path: "hello.txt", mimeType: "text/plain", bytes: 6, preview: "Hello\n" });
  const pending = deferred<{ path: string; entries: []; truncated: boolean }>();
  const delayed = new DesktopBridge(f.runtime, () => {}, { workspaceList: () => pending.promise } as never);
  const reply = delayed.request({ type: "workspace_list", path: "" });
  const closing = delayed.close();
  pending.resolve({ path: "", entries: [], truncated: false });
  failure(await reply, "CLOSED");
  await closing;
});

test("Desktop file picker is local-only, argument-free, cancellable and cannot outlive the bridge", async (t) => {
  const f = await fixture(t);
  failure(await f.bridge.request({ type: "workspace_pick" }), "INVALID_MESSAGE");
  const pending = deferred<{ path: string; mimeType: string; bytes: number; preview: string } | undefined>();
  let calls = 0;
  const bridge = new DesktopBridge(f.runtime, () => {}, { workspacePick: () => { calls++; return pending.promise; } } as never);
  for (const invalid of [{ type: "workspace_pick", path: "hello.txt" }, { type: "workspace_pick", selected: true }]) {
    failure(await bridge.request(invalid), "INVALID_MESSAGE");
  }
  const reply = bridge.request({ type: "workspace_pick" });
  assert.equal(calls, 1);
  const closing = bridge.close();
  pending.resolve({ path: "hello.txt", mimeType: "text/plain", bytes: 1, preview: "x" });
  failure(await reply, "CLOSED");
  await closing;
  const cancel = new DesktopBridge(f.runtime, () => {}, { workspacePick: async () => undefined } as never);
  t.after(() => cancel.close());
  assert.equal(value(await cancel.request({ type: "workspace_pick" })), undefined);
});

test("Desktop MCP status is read-only, bounded and strips connection details", async (t) => {
  let servers = [{ id: "fixture", state: "connected", transport: "stdio", toolCount: 2,
    authentication: "bearer", url: "https://private.example", credentialId: "private-key" }];
  const f = await fixture(t, { wrapRuntime: (runtime) => ({
    ...runtime,
    mcpStatus: () => servers as never,
  }) });
  for (const invalid of [{ type: "mcp_status", serverId: "fixture" }, { type: "mcp_status", action: "connect" },
    { type: "mcp_status", args: [] }]) failure(await f.bridge.request(invalid), "INVALID_MESSAGE");
  assert.deepEqual(value(await f.bridge.request({ type: "mcp_status" })),
    [{ id: "fixture", state: "connected", transport: "stdio", toolCount: 2 }]);
  servers = Array.from({ length: 101 }, (_, index) => ({
    id: `server-${index}`, state: "connected", transport: "stdio", toolCount: 2,
    authentication: "bearer", url: "https://private.example", credentialId: "private-key",
  }));
  const bounded = value<Array<{ id: string }>>(await f.bridge.request({ type: "mcp_status" }));
  assert.equal(bounded.length, 100);
  assert.equal(bounded[99]?.id, "server-99");
  await f.bridge.close();
  failure(await f.bridge.request({ type: "mcp_status" }), "CLOSED");
});

test("Desktop Git review allows only local status/diff intents and discards late replies", async (t) => {
  const f = await fixture(t);
  failure(await f.bridge.request({ type: "git_status" }), "INVALID_MESSAGE");
  failure(await f.bridge.request({ type: "git_diff", path: "tracked.txt" }), "INVALID_MESSAGE");
  const pending = deferred<{ entries: []; truncated: boolean }>();
  let calls = 0;
  const review = new DesktopBridge(f.runtime, () => {}, { gitStatus: () => { calls++; return pending.promise; } } as never);
  t.after(() => review.close());
  for (const invalid of [{ type: "git_status", path: "other" }, { type: "git_status", args: ["reset"] },
    { type: "git_status", operation: "EXECUTE" }]) failure(await review.request(invalid), "INVALID_MESSAGE");
  assert.equal(calls, 0);
  const reply = review.request({ type: "git_status" });
  assert.equal(calls, 1);
  const closing = review.close();
  pending.resolve({ entries: [], truncated: false });
  failure(await reply, "CLOSED");
  await closing;
  let diffCalls = 0;
  const diffPending = deferred<{ path: string; diff: string }>();
  const diffBridge = new DesktopBridge(f.runtime, () => {}, { gitDiff: (_: string) => { diffCalls++; return diffPending.promise; } } as never);
  t.after(() => diffBridge.close());
  for (const invalid of [{ type: "git_diff" }, { type: "git_diff", path: "file", args: ["reset"] },
    { type: "git_diff", path: "file", operation: "WRITE" }, { type: "git_diff", path: 2 }]) {
    failure(await diffBridge.request(invalid), "INVALID_MESSAGE");
  }
  assert.equal(diffCalls, 0);
  const diffReply = diffBridge.request({ type: "git_diff", path: "tracked.txt" });
  assert.equal(diffCalls, 1);
  const diffClosing = diffBridge.close();
  diffPending.resolve({ path: "tracked.txt", diff: "fixture" });
  failure(await diffReply, "CLOSED");
  await diffClosing;
});

test("Desktop worktree discovery is local, argument-free and discards late replies", async (t) => {
  const f = await fixture(t);
  failure(await f.bridge.request({ type: "git_worktrees" }), "INVALID_MESSAGE");
  const pending = deferred<{ names: string[]; truncated: boolean }>();
  let calls = 0;
  const review = new DesktopBridge(f.runtime, () => {}, { gitWorktrees: () => { calls++; return pending.promise; } } as never);
  t.after(() => review.close());
  for (const input of [{ type: "git_worktrees", path: "/" }, { type: "git_worktrees", args: [] }]) {
    failure(await review.request(input), "INVALID_MESSAGE");
  }
  assert.equal(calls, 0);
  const reply = review.request({ type: "git_worktrees" });
  assert.equal(calls, 1);
  const closing = review.close();
  pending.resolve({ names: ["fixture"], truncated: false });
  failure(await reply, "CLOSED");
  await closing;
});

test("Desktop branch discovery is local, argument-free and discards late replies", async (t) => {
  const f = await fixture(t);
  failure(await f.bridge.request({ type: "git_branches" }), "INVALID_MESSAGE");
  const pending = deferred<{ entries: { name: string; current: boolean }[]; truncated: boolean; detached: boolean }>();
  let calls = 0;
  const review = new DesktopBridge(f.runtime, () => {}, { gitBranches: () => { calls++; return pending.promise; } } as never);
  t.after(() => review.close());
  for (const input of [{ type: "git_branches", path: "/" }, { type: "git_branches", args: ["checkout"] }]) {
    failure(await review.request(input), "INVALID_MESSAGE");
  }
  assert.equal(calls, 0);
  const reply = review.request({ type: "git_branches" });
  assert.equal(calls, 1);
  const closing = review.close();
  pending.resolve({ entries: [{ name: "main", current: true }], truncated: false, detached: false });
  failure(await reply, "CLOSED");
  await closing;
});

test("Desktop session discovery is local, argument-free and drops replies after close", async (t) => {
  const f = await fixture(t);
  failure(await f.bridge.request({ type: "session_list" }), "INVALID_MESSAGE");
  const pending = deferred<{ id: string; provider: string; updatedAt: string }[]>();
  const bridge = new DesktopBridge(f.runtime, () => {}, { sessionList: () => pending.promise } as never);
  t.after(() => bridge.close());
  for (const input of [{ type: "session_list", directory: "/private" }, { type: "session_list", all: "true" }]) {
    failure(await bridge.request(input), "INVALID_MESSAGE");
  }
  const reply = bridge.request({ type: "session_list" });
  const closing = bridge.close();
  pending.resolve([{ id: "00000000-0000-0000-0000-000000000001", provider: "local", updatedAt: "2026-10-21T00:00:00.000Z" }]);
  failure(await reply, "CLOSED");
  await closing;
});

test("Desktop profile discovery is local, argument-free and drops replies after close", async (t) => {
  const f = await fixture(t);
  failure(await f.bridge.request({ type: "profile_list" }), "INVALID_MESSAGE");
  const pending = deferred<{ current: string; names: string[] }>();
  let calls = 0;
  const bridge = new DesktopBridge(f.runtime, () => {}, { profileList: () => { calls++; return pending.promise; } } as never);
  t.after(() => bridge.close());
  for (const invalid of [{ type: "profile_list", name: "other" }, { type: "profile_list", args: ["work"] }, { type: "profile_list", operation: "WRITE" }]) {
    failure(await bridge.request(invalid), "INVALID_MESSAGE");
  }
  assert.equal(calls, 0);
  const reply = bridge.request({ type: "profile_list" });
  assert.equal(calls, 1);
  const closing = bridge.close();
  pending.resolve({ current: "default", names: ["default"] });
  failure(await reply, "CLOSED");
  await closing;
});

test("Desktop skill discovery is local, argument-free and drops replies after close", async (t) => {
  const f = await fixture(t);
  failure(await f.bridge.request({ type: "skill_list" }), "INVALID_MESSAGE");
  const pending = deferred<{ id: string; scope: "USER" | "PROJECT" }[]>();
  let calls = 0;
  const bridge = new DesktopBridge(f.runtime, () => {}, { skillList: () => { calls++; return pending.promise; } } as never);
  t.after(() => bridge.close());
  for (const invalid of [{ type: "skill_list", directory: "/private" }, { type: "skill_list", action: "activate" },
    { type: "skill_list", args: [] }]) failure(await bridge.request(invalid), "INVALID_MESSAGE");
  assert.equal(calls, 0);
  const reply = bridge.request({ type: "skill_list" });
  assert.equal(calls, 1);
  const closing = bridge.close();
  pending.resolve([{ id: "fixture", scope: "USER" }]);
  failure(await reply, "CLOSED");
  await closing;
});

test("Desktop automation discovery is local, argument-free and drops replies after close", async (t) => {
  const f = await fixture(t);
  failure(await f.bridge.request({ type: "automation_list" }), "INVALID_MESSAGE");
  const pending = deferred<{ id: string; state: "active" | "paused" | "finished"; kind: "cron" | "once"; nextRunAt?: string }[]>();
  let calls = 0;
  const bridge = new DesktopBridge(f.runtime, () => {}, { automationList: () => { calls++; return pending.promise; } } as never);
  t.after(() => bridge.close());
  for (const input of [{ type: "automation_list", action: "trigger" }, { type: "automation_list", directory: "/private" },
    { type: "automation_list", args: [] }]) failure(await bridge.request(input), "INVALID_MESSAGE");
  assert.equal(calls, 0);
  const reply = bridge.request({ type: "automation_list" });
  assert.equal(calls, 1);
  const closing = bridge.close();
  pending.resolve([{ id: "00000000-0000-0000-0000-000000000001", state: "active", kind: "cron" }]);
  failure(await reply, "CLOSED");
  await closing;
});

test("Desktop memory discovery is local, argument-free and drops replies after close", async (t) => {
  const f = await fixture(t);
  failure(await f.bridge.request({ type: "memory_list" }), "INVALID_MESSAGE");
  const pending = deferred<{ id: string; scope: "USER" | "PROJECT"; createdAt: string }[]>();
  let calls = 0;
  const bridge = new DesktopBridge(f.runtime, () => {}, { memoryList: () => { calls++; return pending.promise; } } as never);
  t.after(() => bridge.close());
  for (const input of [{ type: "memory_list", scope: "USER" }, { type: "memory_list", action: "delete" },
    { type: "memory_list", id: "anything" }]) failure(await bridge.request(input), "INVALID_MESSAGE");
  assert.equal(calls, 0);
  const reply = bridge.request({ type: "memory_list" });
  assert.equal(calls, 1);
  const closing = bridge.close();
  pending.resolve([{ id: "00000000-0000-4000-8000-000000000001", scope: "USER", createdAt: "2027-01-01T00:00:00.000Z" }]);
  failure(await reply, "CLOSED");
  await closing;
});

for (const decision of ["allow_once", "deny"] as const) {
  test(`M73 ${decision} is session/run/pending-ID bound and one-use`, { timeout: 10_000 }, async (t) => {
    let executions = 0;
    const tool: AgentTool = {
      name: "write_fixture", description: "Harmless deterministic write fixture.", operation: "WRITE",
      inputSchema: { type: "object", properties: {}, additionalProperties: false },
      async execute() { executions += 1; return { ok: true, output: "fixture written" }; },
    };
    const f = await fixture(t, { tools: [tool], createModel: () => {
      let turn = 0;
      return { async respond(request, delta) {
        if (++turn === 1) {
          delta?.("Before approval.");
          return { responseId: "first", text: "Before approval.", textWasStreamed: true,
            toolCalls: [{ callId: "write-1", name: tool.name, arguments: "{}" }] };
        }
        assert.match(request.toolOutputs[0]?.output ?? "", decision === "allow_once" ? /fixture written/ : /Authorization denied/);
        return { responseId: "last", text: "Decision completed.", toolCalls: [] };
      } };
    } });
    const foreign = await f.runtime.createSession();
    const session = await create(f.bridge);
    const run = await send(f.bridge);
    const pending = await f.log.wait("approval_requested", run.runId);
    assert.equal(executions, 0);
    const command = { type: "approve", sessionId: session.id, runId: run.runId, approvalId: pending.approvalId, decision };
    failure(await f.bridge.request({ ...command, sessionId: foreign.id }), "STALE_SESSION");
    failure(await f.bridge.request({ ...command, runId: "foreign-run" }), "NOT_OWNED");
    failure(await f.bridge.request({ ...command, approvalId: "unknown-approval" }), "NOT_PENDING");
    failure(await f.bridge.request({ ...command, decision: "allow_session" }), "INVALID_MESSAGE");
    failure(await f.bridge.request({ type: "cancel", runId: "foreign-run" }), "NOT_OWNED");
    failure(await f.bridge.request({ type: "create" }), "BUSY");
    failure(await f.bridge.request({ type: "resume", sessionId: foreign.id }), "BUSY");
    failure(await f.bridge.request({ type: "send", content: "overlap" }), "BUSY");
    assert.equal(value<RuntimeStatus>(await f.bridge.request({ type: "status" })).activeRunId, run.runId);
    const accepted = f.bridge.request(command);
    const replay = f.bridge.request(command);
    assert.equal(value(await accepted), true);
    failure(await replay, "NOT_PENDING");
    assert.equal((await f.log.wait("run_completed", run.runId)).result.finalText, "Decision completed.");
    assert.equal(executions, decision === "allow_once" ? 1 : 0);
    assert.ok(f.log.events.some((event) => event.type === "tool_activity" && event.phase === "authorization_completed" && event.allowed === (decision === "allow_once")));
    failure(await f.bridge.request(command), "NOT_OWNED");
  });
}

test("M73 provider DTOs are detached, bounded public metadata while a run is active", { timeout: 10_000 }, async (t) => {
  const started = deferred<AbortSignal>();
  const f = await fixture(t, { createModel: () => ({ async respond(request) {
    started.resolve(request.signal!);
    await new Promise<void>((resolve) => request.signal!.addEventListener("abort", () => resolve(), { once: true }));
    throw new Error("private provider failure");
  } }) });
  const session = await create(f.bridge);
  const initial = value<Array<Record<string, unknown>>>(await f.bridge.request({ type: "providers" }));
  assert.deepEqual(Object.keys(initial[0]!).sort(), ["capabilities", "credentialRequirement", "defaultModel", "id", "label"]);
  assert.equal("createModel" in initial[0]!, false);
  assert.doesNotMatch(JSON.stringify(initial), /private|factory|endpoint|token/i);
  (initial[0]!.capabilities as { streaming: boolean }).streaming = false;
  assert.equal(value<Array<{ capabilities: { streaming: boolean } }>>(await f.bridge.request({ type: "providers" }))[0]!.capabilities.streaming, true);

  const run = await send(f.bridge);
  await started.promise;
  const duringRun = value<Array<{ id: string }>>(await f.bridge.request({ type: "providers" }));
  assert.deepEqual(duringRun.map((provider) => provider.id), ["fixture"]);
  const staleSessionId = session.id.replace(/^./, session.id.startsWith("0") ? "1" : "0");
  failure(await f.bridge.request({ type: "send", sessionId: staleSessionId, content: "stale" }), "BUSY");
  assert.equal(value(await f.bridge.request({ type: "cancel", runId: run.runId })), true);
  await f.log.wait("run_cancelled", run.runId);
});

test("M73 cancellation remains available while the provider is busy", { timeout: 10_000 }, async (t) => {
  const started = deferred<AbortSignal>();
  const f = await fixture(t, { createModel: () => ({ async respond(request) {
    assert.ok(request.signal);
    started.resolve(request.signal);
    await new Promise((_resolve, reject) => request.signal!.addEventListener("abort", () => reject(new Error("private provider failure")), { once: true }));
    throw new Error("unreachable");
  } }) });
  const session = await create(f.bridge);
  const run = await send(f.bridge);
  const signal = await started.promise;
  assert.equal(value(await f.bridge.request({ type: "cancel", runId: run.runId })), true);
  assert.equal(signal.aborted, true);
  await f.log.wait("run_cancelled", run.runId);
  assert.equal((await f.store.load(session.id))?.messages.length, 0);
  assert.doesNotMatch(JSON.stringify(f.log.events), /private provider failure/);
});

test("M73 rejects malformed, non-JSON, oversized and authority-expanding messages", async (t) => {
  let calls = 0;
  const f = await fixture(t, { wrapRuntime: (runtime) => ({ ...runtime, providers() { calls += 1; return runtime.providers(); } }) });
  let getterCalls = 0;
  const accessor = Object.defineProperty({}, "type", { enumerable: true, get() { getterCalls += 1; return "providers"; } });
  const malformed: unknown[] = [
    null, undefined, [], "{\"type\":\"providers\"}", 1, {}, { type: "unknown" },
    { type: "providers", extra: true }, { type: "status", sessionId: "another-session" },
    { type: "send", content: " " }, { type: "send", content: "x".repeat(64_001) },
    { type: "send", content: "😀".repeat(32_000) + "x" },
    { type: "send", content: "\u0000".repeat(64_000) },
    { type: "send", content: { nested: "object" } }, { type: "send", content: 10n },
    { type: "create", provider: "../fixture" }, { type: "create", model: "x".repeat(257) },
    { type: "create", model: "\nmodel" }, { type: "create", workingDirectory: "/" },
    { type: "resume", sessionId: "../sessions" }, { type: "resume", sessionId: "x".repeat(1000) },
    { type: "cancel", runId: " run " }, { type: "cancel" },
    { type: "approve", sessionId: "bad", runId: "run", approvalId: "id", decision: "allow_once" },
    { type: "memory", decision: "accept" }, { type: "shell", command: "ignored" },
    Object.assign(Object.create({ inherited: true }), { type: "providers" }),
    { type: "providers", [Symbol("extra")]: "x" }, accessor,
  ];
  const circular: Record<string, unknown> = { type: "send" };
  circular.content = circular;
  malformed.push(circular);
  for (const command of malformed) failure(await f.bridge.request(command), "INVALID_MESSAGE");
  assert.equal(getterCalls, 0);
  assert.equal(calls, 0);
  failure(await f.bridge.request({ type: "send", content: "No session" }), "NO_SESSION");
  failure(await f.bridge.request({ type: "create", provider: "unregistered" }), "RUNTIME_ERROR");
  await create(f.bridge);
});

test("M73 reserves admission before awaiting store work and releases it after failure", async (t) => {
  const entered = deferred();
  const release = deferred();
  let creates = 0;
  const f = await fixture(t, { wrapStore: (store) => ({ ...store, async create(options) {
    creates += 1;
    if (creates === 1) { entered.resolve(); await release.promise; throw new Error("fixture-sensitive-store-detail"); }
    return store.create(options);
  } }) });
  const first = f.bridge.request({ type: "create" });
  await entered.promise;
  failure(await f.bridge.request({ type: "create" }), "BUSY");
  failure(await f.bridge.request({ type: "status" }), "BUSY");
  release.resolve();
  const reply = await first;
  failure(reply, "RUNTIME_ERROR");
  assert.doesNotMatch(JSON.stringify(reply), /fixture-sensitive/);
  assert.equal(creates, 1);
  await create(f.bridge);
});

test("M73 terminal callbacks can immediately admit the next send", { timeout: 10_000 }, async (t) => {
  let bridge!: DesktopBridge;
  const next = deferred<DesktopBridgeReply>();
  let completed = 0;
  const f = await fixture(t, { emit(event) {
    if (event.type === "run_completed" && ++completed === 1) next.resolve(bridge.request({ type: "send", content: "Next turn from terminal callback" }));
  } });
  bridge = f.bridge;
  await create(bridge);
  await send(bridge);
  const run = value<{ runId: string }>(await next.promise);
  await f.log.wait("run_completed", run.runId);
  assert.equal(completed, 2);
});

test("M73 explicitly rejects memory suggestions without publishing an unsupported approval UI", { timeout: 10_000 }, async (t) => {
  const f = await fixture(t, { createModel: () => {
    let turn = 0;
    return { async respond() {
      if (++turn === 1) return { responseId: "memory-first", text: "", toolCalls: [{ callId: "memory-1", name: "suggest_memory", arguments: JSON.stringify({ scope: "user", body: "Prefer deterministic tests." }) }] };
      return { responseId: "memory-last", text: "Done.", toolCalls: [] };
    } };
  } });
  await create(f.bridge);
  const run = await send(f.bridge);
  await f.log.wait("run_completed", run.runId);
  assert.equal(f.log.events.some((event) => event.type === "memory_suggestion"), false);
  assert.deepEqual(await f.memory.list(), []);
  assert.deepEqual(await f.memory.listSuggestions(), []);
});

test("M73 close is idempotent, cancels an owned run, disposes and discards subsequent events", { timeout: 10_000 }, async (t) => {
  const started = deferred<AbortSignal>();
  let disposals = 0;
  const f = await fixture(t, {
    createModel: () => ({ async respond(request) {
      assert.ok(request.signal);
      started.resolve(request.signal);
      await new Promise((_resolve, reject) => request.signal!.addEventListener("abort", () => reject(new Error("private cancellation")), { once: true }));
      throw new Error("unreachable");
    } }),
    wrapRuntime: (runtime) => ({ ...runtime, dispose() { disposals += 1; return runtime.dispose(); } }),
  });
  await create(f.bridge);
  await send(f.bridge);
  const signal = await started.promise;
  const count = f.log.events.length;
  const closing = f.bridge.close();
  const again = f.bridge.close();
  assert.equal(closing, again);
  failure(await f.bridge.request({ type: "providers" }), "CLOSED");
  await closing;
  assert.equal(signal.aborted, true);
  assert.equal(disposals, 1);
  assert.equal(f.log.events.length, count);
  assert.throws(() => f.runtime.providers(), /disposed/);
});

for (const command of ["create", "resume", "send", "status"] as const) {
  test(`M73 close discards late ${command} admission`, { timeout: 10_000 }, async (t) => {
    const entered = deferred();
    const release = deferred();
    let block = false;
    const f = await fixture(t, { wrapStore: (store) => ({ ...store,
      async create(options) {
        const session = await store.create(options);
        if (block && command === "create") { entered.resolve(); await release.promise; }
        return session;
      },
      async load(id) {
        const session = await store.load(id);
        if (block && command !== "create") { entered.resolve(); await release.promise; }
        return session;
      },
    }) });
    const session = await create(f.bridge);
    block = true;
    const request = f.bridge.request(command === "resume" ? { type: command, sessionId: session.id }
      : command === "send" ? { type: command, content: "Late admission" } : { type: command });
    await entered.promise;
    await f.bridge.close();
    release.resolve();
    failure(await request, "CLOSED");
    assert.deepEqual(f.log.events, []);
  });
}

test("M73 reserves send admission before awaiting the session store", { timeout: 10_000 }, async (t) => {
  const entered = deferred();
  const release = deferred();
  let block = false;
  const f = await fixture(t, { wrapStore: (store) => ({ ...store, async load(id) {
    const session = await store.load(id);
    if (block) { entered.resolve(); await release.promise; }
    return session;
  } }) });
  const session = await create(f.bridge);
  block = true;
  const admission = send(f.bridge);
  await entered.promise;
  failure(await f.bridge.request({ type: "send", content: "Concurrent send" }), "BUSY");
  failure(await f.bridge.request({ type: "resume", sessionId: session.id }), "BUSY");
  block = false;
  release.resolve();
  const run = await admission;
  await f.log.wait("run_completed", run.runId);
  assert.equal((await f.store.load(session.id))?.messages.length, 2);
});

test("M73 approve and cancel bypass a pending status admission", { timeout: 10_000 }, async (t) => {
  const entered = deferred();
  const release = deferred();
  let block = false;
  let executions = 0;
  const f = await fixture(t, {
    wrapStore: (store) => ({ ...store, async load(id) {
      const session = await store.load(id);
      if (block) { entered.resolve(); await release.promise; }
      return session;
    } }),
    tools: [{ name: "write_fixture", description: "Fixture", operation: "WRITE", inputSchema: { type: "object" },
      async execute() { executions += 1; return { ok: true, output: "written" }; } }],
    createModel: () => ({ async respond() {
      return { responseId: "write", text: "", toolCalls: [{ callId: "w", name: "write_fixture", arguments: "{}" }] };
    } }),
  });
  const session = await create(f.bridge);
  const run = await send(f.bridge);
  const pending = await f.log.wait("approval_requested", run.runId);
  block = true;
  const status = f.bridge.request({ type: "status" });
  await entered.promise;
  const approval = f.bridge.request({ type: "approve", sessionId: session.id, runId: run.runId, approvalId: pending.approvalId, decision: "allow_once" });
  const cancel = f.bridge.request({ type: "cancel", runId: run.runId });
  assert.equal(value(await approval), true);
  assert.equal(value(await cancel), true);
  block = false;
  release.resolve();
  assert.equal(value<RuntimeStatus>(await status).session?.id, session.id);
  await f.log.wait("run_cancelled", run.runId);
  assert.equal(executions, 0);
});

test("M73 cancellation clears pending approval and never grants it afterwards", { timeout: 10_000 }, async (t) => {
  let executions = 0;
  const f = await fixture(t, {
    tools: [{ name: "write_fixture", description: "Fixture", operation: "WRITE", inputSchema: { type: "object" },
      async execute() { executions += 1; return { ok: true, output: "written" }; } }],
    createModel: () => ({ async respond() {
      return { responseId: "write", text: "", toolCalls: [{ callId: "w", name: "write_fixture", arguments: "{}" }] };
    } }),
  });
  const session = await create(f.bridge);
  const run = await send(f.bridge);
  const pending = await f.log.wait("approval_requested", run.runId);
  const cancelled = f.bridge.request({ type: "cancel", runId: run.runId });
  const approval = f.bridge.request({ type: "approve", sessionId: session.id, runId: run.runId, approvalId: pending.approvalId, decision: "allow_once" });
  assert.equal(value(await cancelled), true);
  failure(await approval, "NOT_PENDING");
  await f.log.wait("run_cancelled", run.runId);
  assert.equal(executions, 0);
});

test("M73 ignores foreign runtime events and cannot resolve another session's actual pending approval", { timeout: 10_000 }, async (t) => {
  const foreignEvents: RuntimeEvent[] = [];
  let executions = 0;
  const f = await fixture(t, {
    tools: [{ name: "write_fixture", description: "Fixture", operation: "WRITE", inputSchema: { type: "object" },
      async execute() { executions += 1; return { ok: true, output: "written" }; } }],
    createModel: () => {
      let turn = 0;
      return { async respond() {
        return ++turn === 1
          ? { responseId: "write", text: "", toolCalls: [{ callId: "w", name: "write_fixture", arguments: "{}" }] }
          : { responseId: "done", text: "Done.", toolCalls: [] };
      } };
    },
    wrapRuntime: (runtime) => ({ ...runtime, async sendUserInput(input) {
      const handle = await runtime.sendUserInput(input);
      return { ...handle, events: (async function* () {
        yield* foreignEvents;
        yield* handle.events;
      })() };
    } }),
  });
  const foreignSession = await f.runtime.createSession();
  const foreign = await f.runtime.sendUserInput({ sessionId: foreignSession.id, content: "Foreign run" });
  void foreign.result.catch(() => {});
  let pending!: Extract<RuntimeEvent, { type: "approval_requested" }>;
  for await (const event of foreign.events) {
    foreignEvents.push(event);
    if (event.type === "approval_requested") { pending = event; break; }
  }
  const session = await create(f.bridge);
  const run = await send(f.bridge);
  const ownedApproval = await f.log.wait("approval_requested", run.runId);
  assert.ok(f.log.events.every((event) => event.sessionId === session.id && event.runId === run.runId));
  failure(await f.bridge.request({ type: "approve", sessionId: foreignSession.id, runId: foreign.id, approvalId: pending.approvalId, decision: "allow_once" }), "STALE_SESSION");
  failure(await f.bridge.request({ type: "approve", sessionId: session.id, runId: foreign.id, approvalId: pending.approvalId, decision: "allow_once" }), "NOT_OWNED");
  failure(await f.bridge.request({ type: "approve", sessionId: session.id, runId: run.runId, approvalId: pending.approvalId, decision: "allow_once" }), "NOT_PENDING");
  assert.equal(value(await f.bridge.request({ type: "approve", sessionId: session.id, runId: run.runId, approvalId: ownedApproval.approvalId, decision: "deny" })), true);
  await f.log.wait("run_completed", run.runId);
  assert.equal(executions, 0);
  assert.equal(f.runtime.resolveAuthorization({ runId: foreign.id, approvalId: pending.approvalId, decision: "deny" }), true, "foreign approval must still be pending");
  await foreign.result;
});

test("M73 observes rejected results before a stalled event consumer proceeds", { timeout: 10_000 }, async (t) => {
  const failed = deferred();
  const release = deferred();
  let handle!: RuntimeRunHandle;
  const f = await fixture(t, {
    createModel: () => ({ async respond() { failed.resolve(); throw new Error("fixture-private-rejection"); } }),
    wrapRuntime: (runtime) => ({ ...runtime, async sendUserInput(input) {
      handle = await runtime.sendUserInput(input);
      return { ...handle, events: (async function* () { await release.promise; yield* handle.events; })() };
    } }),
  });
  await create(f.bridge);
  const run = await send(f.bridge);
  await failed.promise;
  // A full event-loop checkpoint exposes unhandled rejections to node:test; do not attach
  // a test-side catch to the result until after this checkpoint.
  await new Promise<void>((resolve) => setImmediate(resolve));
  await assert.rejects(handle.result, /fixture-private-rejection/);
  release.resolve();
  assert.equal((await f.log.wait("run_failed", run.runId)).message, "Desktop run failed.");
});

test("M73 cancels a handle admitted at the caller-side close microtask boundary", { timeout: 10_000 }, async (t) => {
  let bridge!: DesktopBridge;
  let lateCancellations = 0;
  let disposals = 0;
  const f = await fixture(t, { wrapRuntime: (runtime) => ({ ...runtime,
    async sendUserInput(input) {
      const handle = await runtime.sendUserInput(input);
      queueMicrotask(() => { void bridge.close(); });
      return { ...handle, cancel() { lateCancellations += 1; return handle.cancel(); } };
    },
    dispose() { disposals += 1; return runtime.dispose(); },
  }) });
  bridge = f.bridge;
  await create(bridge);
  failure(await bridge.request({ type: "send", content: "Late handle" }), "CLOSED");
  await bridge.close();
  assert.equal(lateCancellations, 1);
  assert.equal(disposals, 1);
  assert.deepEqual(f.log.events, []);
});

test("M73 a failing event sink cancels and disposes without leaking its exception", { timeout: 10_000 }, async (t) => {
  const disposed = deferred();
  let deliveries = 0;
  const f = await fixture(t, {
    emit() { deliveries += 1; throw new Error("fixture-private-renderer-detail"); },
    wrapRuntime: (runtime) => ({ ...runtime, async dispose() { await runtime.dispose(); disposed.resolve(); } }),
  });
  await create(f.bridge);
  await send(f.bridge);
  await disposed.promise;
  failure(await f.bridge.request({ type: "status" }), "CLOSED");
  assert.equal(deliveries, 1);
});

test("LSP bridge refuses malformed/redacted/oversized scopes before the renderer", async (t) => {
  const denied: string[] = [];
  const f = await fixture(t, { wrapRuntime: runtime => ({...runtime,
    resolveAuthorization(input) { denied.push(input.decision); return true; },
    async sendUserInput(input) {
      const handle = await runtime.sendUserInput(input);
      return {...handle, events:(async function*(){
        for(const lspApproval of [undefined,{command:process.execPath,args:["token=fixture-secret"],document:"a.ts"},{command:process.execPath,args:Array(16).fill("x".repeat(500)),document:"a.ts"},{command:process.execPath,args:["x\u202ejs"],document:"a.ts"}]) {
          yield {type:"approval_requested",runId:handle.id,sessionId:handle.sessionId,approvalId:"bad",toolName:"lsp_diagnostics_start",operation:"EXECUTE",lspApproval} satisfies RuntimeEvent;
        }
        yield* handle.events;
      })()};
    },
  })});
  await create(f.bridge); await send(f.bridge);
  for(let i=0;i<100&&denied.length<4;i++) await new Promise(resolve=>setImmediate(resolve));
  assert.deepEqual(denied,["deny","deny","deny","deny"]);
  assert.equal(f.log.events.some(e=>e.type==="approval_requested"),false);
  assert.doesNotMatch(JSON.stringify(f.log.events),/fixture-secret/);
});

test("M73 provider failures emit a generic error and consume result rejection", { timeout: 10_000 }, async (t) => {
  const f = await fixture(t, { createModel: () => ({ async respond() { throw new Error("fixture-private-provider-detail api_key=fixture-secret-value"); } }) });
  await create(f.bridge);
  const run = await send(f.bridge);
  const failed = await f.log.wait("run_failed", run.runId);
  assert.equal(failed.message, "Desktop run failed.");
  assert.doesNotMatch(JSON.stringify(f.log.events), /fixture-private|fixture-secret/);
  const next = await send(f.bridge);
  await f.log.wait("run_failed", next.runId);
});
