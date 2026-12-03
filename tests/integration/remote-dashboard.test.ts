import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runInNewContext } from "node:vm";
import test from "node:test";
import { createProviderRegistry } from "../../dist/provider/registry.js";
import { createDragonsRuntime } from "../../dist/runtime.js";
import { createSessionStore } from "../../dist/session-store.js";
import { startRemoteServer } from "../../dist/remote/server.js";
import { dashboardScript } from "../../dist/remote/dashboard.js";

class Element {
  get content() { return { firstElementChild: { cloneNode: () => new Element() } }; }
  textContent = "";
  value = "";
  disabled = false;
  className = "";
  scrollTop = 0;
  scrollHeight = 0;
  children: Element[] = [];
  parent?: Element;
  handlers = new Map<string, (event?: { preventDefault(): void }) => void>();
  appendChild(child: Element) { child.parent = this; this.children.push(child); return child; }
  removeChild(child: Element) { this.children.splice(this.children.indexOf(child), 1); child.parent = undefined; }
  get firstChild() { return this.children[0]; }
  replaceChildren() { for (const child of this.children) child.parent = undefined; this.children = []; }
  remove() { this.parent?.removeChild(this); }
  addEventListener(name: string, handler: () => void) { this.handlers.set(name, handler); }
  click() { this.handlers.get("click")?.(); }
}
const waitFor = async (predicate: () => boolean) => {
  for (let i = 0; i < 200; i++) {
    if (predicate()) return;
    await new Promise<void>((resolve) => setTimeout(resolve, 10));
  }
  assert.fail("Dashboard state did not settle");
};

test("dashboard serves only fixed public shell; every runtime action still requires bearer, exact host and same-origin CSRF", { timeout: 10000 }, async (t) => {
  const token = randomBytes(32).toString("base64url");
  let factories = 0;
  const server = await startRemoteServer({ principals: [{ id: "p", token }], async createRuntime() { factories++; throw Error("not needed"); } });
  t.after(() => server.close());
  const shell = await fetch(server.url + "/dashboard");
  assert.equal(shell.status, 200);
  assert.match(shell.headers.get("content-security-policy")!, /script-src 'self'/);
  assert.match(shell.headers.get("content-security-policy")!, /frame-ancestors 'none'/);
  assert.equal(shell.headers.get("referrer-policy"), "no-referrer");
  assert.equal(shell.headers.get("cache-control"), "no-store");
  const markup = await shell.text();
  assert.match(markup, /type="password"/);
  assert.doesNotMatch(markup, new RegExp(token));
  assert.doesNotMatch(markup, /on(?:click|submit)=|localStorage|sessionStorage/i);
  assert.match(markup, /<template id="approval-allow"><button[^>]+data-slot="button"/);
  const stylesheet = await fetch(server.url + "/dashboard/style.css");
  assert.equal(stylesheet.status, 200);
  assert.match(stylesheet.headers.get("content-type")!, /^text\/css/);
  assert.match(await stylesheet.text(), /--text-body/);
  const script = await fetch(server.url + "/dashboard/app.js");
  assert.equal(script.status, 200);
  assert.equal(script.headers.get("x-content-type-options"), "nosniff");
  assert.equal(await script.text(), dashboardScript);
  for (const path of ["/connect", "/command", "/events", "/connection", "/sessions"]) {
    const response = await fetch(server.url + path, { method: "POST", headers: { origin: server.url, "content-type": "application/json" }, body: "{}" });
    assert.equal(response.status, 401);
  }
  assert.equal((await fetch(server.url + "/connect", { method: "POST", headers: { origin: "https://evil.invalid", authorization: `Bearer ${token}`, "content-type": "application/json" }, body: "{}" })).status, 403);
  assert.equal((await fetch(server.url + "/dashboard", { headers: { origin: "https://evil.invalid" } })).status, 403);
  assert.equal((await fetch(server.url + "/dashboard?token=" + token)).status, 401);
  assert.equal((await fetch(server.url + "/dashboard/other")).status, 401);
  assert.equal(factories, 0);
});

test("dashboard browser script connects, creates, sends, renders escaped events, refreshes and disconnects via owned protocol", { timeout: 15000 }, async (t) => {
  const root = await realpath(await mkdtemp(join(tmpdir(), "dragons-dashboard-")));
  const token = randomBytes(32).toString("base64url");
  let executions = 0;
  const registry = createProviderRegistry([{ id: "fixture", label: "<Fixture>", defaultModel: "fixture-1", credentialRequirement: "none",
    capabilities: { streaming: true, toolCalls: true, toolResultContinuation: true, usageMetadata: false },
    createModel: () => { let turn = 0; return { async respond(_request, delta) {
      if (++turn === 1) return { responseId: "approval", text: "", toolCalls: [{ callId: "write-1", name: "write_fixture", arguments: "{}" }] };
      delta?.("<script>not markup</script>");
      return { responseId: "done", text: "<script>not markup</script>", textWasStreamed: true, toolCalls: [] };
    } }; },
  }]);
  const store = createSessionStore(join(root, "sessions"), { providerIds: registry.ids() });
  const server = await startRemoteServer({ principals: [{ id: "p", token }], async createRuntime() {
    return createDragonsRuntime({ workingDirectory: root, providerRegistry: registry, sessionStore: store,
      memoryDirectory: join(root, "memory"), skillsDirectory: join(root, "skills"),
      tools: [{ name: "write_fixture", description: "Write fixture", operation: "WRITE", inputSchema: { type: "object" },
        async execute() { executions++; return { ok: true, output: "done" }; } }] });
  } });
  t.after(async () => { await server.close(); await rm(root, { recursive: true, force: true }); });
  const nodes = new Map<string, Element>();
  const get = (id: string) => { let node = nodes.get(id); if (!node) { node = new Element(); nodes.set(id, node); } return node; };
  const requests: Array<{ path: string; method: string; authorization?: string; origin?: string; command?: { type: string } }> = [];
  const browserFetch = async (path: string, init: RequestInit = {}) => {
    const headers = new Headers(init.headers);
    headers.set("origin", server.url);
    requests.push({ path, method: init.method ?? "GET", authorization: headers.get("authorization") ?? undefined,
      origin: headers.get("origin") ?? undefined, command: path === "/command" ? (JSON.parse(init.body as string) as { command: { type: string } }).command : undefined });
    return fetch(server.url + path, { ...init, headers });
  };
  runInNewContext(dashboardScript, { document: { getElementById: get, createElement: () => new Element() }, fetch: browserFetch, AbortController, AbortSignal, TextDecoder, console });
  assert.equal(get("send").disabled, true);
  get("token").value = token;
  get("login").handlers.get("submit")?.({ preventDefault() {} } as never);
  await waitFor(() => get("state").textContent === "Connected" && get("provider").children.length === 2);
  assert.equal(get("token").value, "");
  assert.equal(get("provider").children[1]!.textContent, "<Fixture>");
  assert.equal(get("provider-list").children.length, 1);
  assert.match(get("provider-list").children[0]!.textContent, /<Fixture>.*fixture-1.*none/);
  assert.equal(get("provider-list").children[0]!.children.length, 0);
  get("create").click();
  await waitFor(() => get("session-id").textContent !== "None" || get("state").textContent === "Offline");
  assert.equal(get("state").textContent, "Connected", `notice: ${get("notice").textContent}; requests: ${requests.map((r) => r.command?.type ?? r.path).join(",")}`);
  const sessionId = get("session-id").textContent;
  assert.equal(get("send").disabled, false);
  get("sessions-refresh").click();
  await waitFor(() => get("owned-sessions").children.length === 2);
  assert.equal(get("owned-sessions").children[1]?.value, sessionId);
  get("owned-sessions").value = sessionId;
  get("owned-sessions").handlers.get("change")?.({ preventDefault() {} } as never);
  assert.equal(get("resume-id").value, sessionId);
  get("message").value = "Hello";
  get("send").click();
  await waitFor(() => get("approvals").children.length === 1);
  assert.equal(executions, 0);
  assert.match(get("approvals").children[0]!.children[0]!.textContent, /WRITE.*write_fixture.*scope unavailable/is);
  assert.equal(get("approvals").children[0]!.children.length, 2);
  get("approvals").children[0]!.children[1]!.click();
  await waitFor(() => get("events").children.some((child) => child.textContent.includes("Completed:")));
  assert.equal(executions, 0);
  assert.ok(get("events").children.some((child) => child.textContent.includes("<script>not markup</script>")));
  assert.equal(get("events").children.every((child) => child.children.length === 0), true);
  await waitFor(() => !get("send").disabled);
  get("refresh").click();
  await waitFor(() => get("status").textContent.includes(sessionId));
  get("message").value = "private draft for old session";
  get("create").click();
  await waitFor(() => get("session-id").textContent !== sessionId);
  assert.equal(get("message").value, "");
  assert.equal(get("status").textContent, "Not refreshed");
  assert.equal(get("events").children.length, 1);
  assert.match(get("events").children[0]!.textContent, /Session created:/);
  get("resume-id").value = sessionId;
  get("message").value = "private draft for second session";
  get("resume").click();
  await waitFor(() => get("session-id").textContent === sessionId && get("status").textContent.includes(sessionId));
  assert.equal(get("message").value, "");
  assert.equal(get("events").children.length, 0);
  get("disconnect").click();
  await waitFor(() => get("state").textContent === "Offline");
  assert.equal(get("send").disabled, true);
  assert.equal(get("owned-sessions").children.length, 0);
  assert.equal(get("sessions-refresh").disabled, true);
  assert.equal(get("status").textContent, "Not connected");
  assert.equal(get("events").children.length, 0);
  assert.equal(get("provider-list").children.length, 0);
  assert.equal(get("message").value, "");
  assert.deepEqual(requests.filter((entry) => entry.path === "/command").map((entry) => entry.command?.type), ["providers", "create", "send", "approve", "status", "create", "resume", "status"]);
  assert.ok(requests.some((entry) => entry.path === "/connection" && entry.method === "DELETE"));
  assert.ok(requests.every((entry) => entry.authorization === `Bearer ${token}` && entry.origin === server.url && !entry.path.includes(token)));
});

test("dashboard drops queued commands from a previous connection after reconnecting", async () => {
  const nodes = new Map<string, Element>();
  const get = (id: string) => { let node = nodes.get(id); if (!node) { node = new Element(); nodes.set(id, node); } return node; };
  const sent: string[] = [];
  let connects = 0;
  let finishStatus: ((value: unknown) => void) | undefined;
  let finishSessions: ((value: unknown) => void) | undefined;
  const browserFetch = async (path: string, init: RequestInit = {}) => {
    if (path === "/connect") return { ok: true, json: async () => ({ ok: true, value: { connectionId: ++connects === 1 ? "old" : "new" } }) };
    if (path === "/events") return { ok: true, body: { getReader: () => ({ read: () => new Promise(() => {}), cancel: async () => {} }) }, headers: { get: () => "text/event-stream" } };
    if (path === "/connection") return { ok: true };
    if (path === "/sessions") return new Promise((resolve) => { finishSessions = resolve; });
    if (path === "/command") {
      const headers = new Headers(init.headers);
      const input = JSON.parse(init.body as string) as { command: { type: string } };
      sent.push(`${headers.get("x-dragons-connection")}:${input.command.type}`);
      if (input.command.type === "status") return new Promise((resolve) => { finishStatus = resolve; });
      return { ok: true, json: async () => ({ ok: true, value: input.command.type === "providers" ? [] : {} }) };
    }
    throw Error("Unexpected endpoint");
  };
  runInNewContext(dashboardScript, { document: { getElementById: get, createElement: () => new Element() }, fetch: browserFetch, AbortController, AbortSignal, TextDecoder });
  get("token").value = "a".repeat(40);
  get("login").handlers.get("submit")?.({ preventDefault() {} } as never);
  await waitFor(() => get("state").textContent === "Connected");
  get("sessions-refresh").click();
  await waitFor(() => !!finishSessions);
  get("refresh").click();
  await waitFor(() => !!finishStatus);
  get("create").click();
  get("disconnect").click();
  await waitFor(() => get("state").textContent === "Offline");
  get("token").value = "b".repeat(40);
  get("login").handlers.get("submit")?.({ preventDefault() {} } as never);
  await waitFor(() => get("state").textContent === "Connected" && connects === 2);
  finishSessions!({ ok: true, json: async () => ({ ok: true, value: ["12345678-1234-1234-1234-123456789abc"] }) });
  finishStatus!({ ok: true, json: async () => ({ ok: true, value: { activeRunId: null } }) });
  await new Promise<void>((resolve) => setTimeout(resolve, 20));
  assert.deepEqual(sent, ["old:providers", "old:status", "new:providers"]);
  assert.equal(get("state").textContent, "Connected");
  assert.equal(get("session-id").textContent, "None");
  assert.equal(get("owned-sessions").children.length, 0);
});

test("dashboard provider catalogue is bounded, inert and connection-scoped", async () => {
  const nodes = new Map<string, Element>();
  const get = (id: string) => { let node = nodes.get(id); if (!node) { node = new Element(); nodes.set(id, node); } return node; };
  const providers = Array.from({ length: 70 }, (_, i) => ({ id: `provider-${i}`, label: i === 0 ? "<img src=x onerror=alert(1)>" : `Provider ${i}`,
    defaultModel: "m".repeat(300), credentialRequirement: i === 0 ? "<secret>" : "none", credential: "DO_NOT_DISPLAY" }));
  const browserFetch = async (path: string, init: RequestInit = {}) => {
    if (path === "/connect") return { ok: true, json: async () => ({ ok: true, value: { connectionId: "owned" } }) };
    if (path === "/events") return { ok: true, body: { getReader: () => ({ read: () => new Promise(() => {}), cancel: async () => {} }) }, headers: { get: () => "text/event-stream" } };
    if (path === "/connection") return { ok: true };
    if (path === "/command") {
      assert.equal((JSON.parse(init.body as string) as { command: { type: string } }).command.type, "providers");
      return { ok: true, json: async () => ({ ok: true, value: providers }) };
    }
    throw Error("Unexpected endpoint");
  };
  runInNewContext(dashboardScript, { document: { getElementById: get, createElement: () => new Element() }, fetch: browserFetch, AbortController, AbortSignal, TextDecoder });
  get("token").value = "a".repeat(40);
  get("login").handlers.get("submit")?.({ preventDefault() {} } as never);
  await waitFor(() => get("state").textContent === "Connected");
  assert.equal(get("provider-list").children.length, 64);
  assert.equal(get("provider").children.length, 65);
  assert.match(get("provider-list").children[0]!.textContent, /^<img src=x onerror=alert\(1\)> · m+ · unknown$/);
  assert.ok(get("provider-list").children[0]!.textContent.length < 300);
  assert.equal(get("provider-list").children[0]!.children.length, 0);
  assert.ok(get("provider-list").children.every((entry) => !entry.textContent.includes("DO_NOT_DISPLAY")));
  get("disconnect").click();
  await waitFor(() => get("state").textContent === "Offline");
  assert.equal(get("provider-list").children.length, 0);
});

test("dashboard MCP status is bounded, inert and cleared across reconnects", async () => {
  const nodes = new Map<string, Element>();
  const get = (id: string) => { let node = nodes.get(id); if (!node) { node = new Element(); nodes.set(id, node); } return node; };
  let connection = 0;
  let refreshes = 0;
  let finishOld: ((value: unknown) => void) | undefined;
  const browserFetch = async (path: string, init: RequestInit = {}) => {
    if (path === "/connect") return { ok: true, json: async () => ({ ok: true, value: { connectionId: `owned-${++connection}` } }) };
    if (path === "/events") return { ok: true, body: { getReader: () => ({ read: () => new Promise(() => {}), cancel: async () => {} }) }, headers: { get: () => "text/event-stream" } };
    if (path === "/connection") return { ok: true };
    if (path === "/command") {
      const type = (JSON.parse(init.body as string) as { command: { type: string } }).command.type;
      if (type === "providers") return { ok: true, json: async () => ({ ok: true, value: [] }) };
      assert.equal(type, "mcp_status");
      if (connection === 1) return new Promise((resolve) => { finishOld = resolve; });
      const safe = { id: "safe-server", state: "connected", transport: "stdio", toolCount: 3, token: "DO_NOT_DISPLAY" };
      const value = ++refreshes === 1
        ? [{ id: "<script>", state: "connected", transport: "stdio", toolCount: 1 }, safe]
        : [safe];
      return { ok: true, json: async () => ({ ok: true, value }) };
    }
    throw Error("Unexpected endpoint");
  };
  runInNewContext(dashboardScript, { document: { getElementById: get, createElement: () => new Element() }, fetch: browserFetch, AbortController, AbortSignal, TextDecoder });
  get("token").value = "a".repeat(40);
  get("login").handlers.get("submit")?.({ preventDefault() {} } as never);
  await waitFor(() => get("state").textContent === "Connected");
  get("mcp-refresh").click();
  await waitFor(() => !!finishOld);
  get("disconnect").click();
  assert.equal(get("mcp-list").children.length, 0);
  get("token").value = "b".repeat(40);
  get("login").handlers.get("submit")?.({ preventDefault() {} } as never);
  await waitFor(() => get("state").textContent === "Connected");
  get("mcp-refresh").click();
  await waitFor(() => get("mcp-status").textContent === "MCP status unavailable in this connection.");
  assert.equal(get("mcp-list").children.length, 0, "malformed snapshots are rejected in full");
  assert.equal(get("mcp-refresh").disabled, false);
  get("mcp-refresh").click();
  await waitFor(() => get("mcp-list").children.length === 1);
  assert.match(get("mcp-list").children[0]!.textContent, /safe-server · connected · stdio · 3 tools/);
  assert.ok(!get("mcp-list").children[0]!.textContent.includes("DO_NOT_DISPLAY"));
  finishOld!({ ok: true, json: async () => ({ ok: true, value: [{ id: "old", state: "disconnected", transport: "http", toolCount: 1 }] }) });
  await new Promise<void>((resolve) => setTimeout(resolve, 20));
  assert.equal(get("mcp-list").children.length, 1);
  assert.match(get("mcp-list").children[0]!.textContent, /^safe-server ·/);
  get("disconnect").click();
  assert.equal(get("mcp-list").children.length, 0);
});

test("dashboard ignores an older status snapshot after a terminal run event", async () => {
  const nodes = new Map<string, Element>();
  const get = (id: string) => { let node = nodes.get(id); if (!node) { node = new Element(); nodes.set(id, node); } return node; };
  const sessionId = "12345678-1234-1234-1234-123456789abc";
  let deliver: ((frame: unknown) => void) | undefined;
  let finishStatus: ((value: unknown) => void) | undefined;
  const browserFetch = async (path: string, init: RequestInit = {}) => {
    if (path === "/connect") return { ok: true, json: async () => ({ ok: true, value: { connectionId: "owned" } }) };
    if (path === "/events") return { ok: true, body: { getReader: () => ({ read: () => new Promise((resolve) => { deliver = resolve; }), cancel: async () => {} }) }, headers: { get: () => "text/event-stream" } };
    if (path === "/connection") return { ok: true };
    if (path === "/command") {
      const command = (JSON.parse(init.body as string) as { command: { type: string } }).command;
      if (command.type === "status") return new Promise((resolve) => { finishStatus = resolve; });
      const value = command.type === "providers" ? [] : command.type === "create" ? { id: sessionId }
        : command.type === "send" ? { runId: "run-1", sessionId } : {};
      return { ok: true, json: async () => ({ ok: true, value }) };
    }
    throw Error("Unexpected endpoint");
  };
  runInNewContext(dashboardScript, { document: { getElementById: get, createElement: () => new Element() }, fetch: browserFetch, AbortController, AbortSignal, TextDecoder, TextEncoder });
  get("token").value = "a".repeat(40);
  get("login").handlers.get("submit")?.({ preventDefault() {} } as never);
  await waitFor(() => get("state").textContent === "Connected");
  get("create").click();
  await waitFor(() => get("session-id").textContent === sessionId);
  get("message").value = "run"; get("send").click();
  await waitFor(() => get("cancel").disabled === false);
  get("refresh").click();
  await waitFor(() => !!finishStatus && !!deliver);
  const next = deliver!; deliver = undefined;
  next({ done: false, value: new TextEncoder().encode(`data: ${JSON.stringify({ type: "run_completed", sessionId, runId: "run-1", result: { finalText: "done" } })}\n\n`) });
  await waitFor(() => get("cancel").disabled && !get("send").disabled);
  finishStatus!({ ok: true, json: async () => ({ ok: true, value: { id: sessionId, activeRunId: "run-1" } }) });
  await new Promise<void>((resolve) => setTimeout(resolve, 20));
  assert.equal(get("cancel").disabled, true);
  assert.equal(get("send").disabled, false);
  assert.ok(!get("status").textContent.includes("run-1"));
  get("disconnect").click();
});

test("dashboard shows uninspectable approvals without Allow and permits inspected LSP/URL scopes", async () => {
  const nodes = new Map<string, Element>();
  const get = (id: string) => { let node = nodes.get(id); if (!node) { node = new Element(); nodes.set(id, node); } return node; };
  const sent: Array<{ type: string; decision?: string; approvalId?: string }> = [];
  let deliver: ((frame: unknown) => void) | undefined;
  const browserFetch = async (path: string, init: RequestInit = {}) => {
    if (path === "/connect") return { ok: true, json: async () => ({ ok: true, value: { connectionId: "owned" } }) };
    if (path === "/events") return { ok: true, body: { getReader: () => ({ read: () => new Promise((resolve) => { deliver = resolve; }), cancel: async () => {} }) }, headers: { get: () => "text/event-stream" } };
    if (path === "/connection") return { ok: true };
    if (path === "/command") {
      const command = (JSON.parse(init.body as string) as { command: { type: string; decision?: string; approvalId?: string } }).command;
      sent.push(command);
      const value = command.type === "providers" ? [] : command.type === "create" ? { id: "12345678-1234-1234-1234-123456789abc" }
        : command.type === "send" ? { runId: "run", sessionId: "12345678-1234-1234-1234-123456789abc" } : {};
      return { ok: true, json: async () => ({ ok: true, value }) };
    }
    throw Error("Unexpected endpoint");
  };
  runInNewContext(dashboardScript, { document: { getElementById: get, createElement: () => new Element() }, fetch: browserFetch, AbortController, AbortSignal, TextDecoder, TextEncoder, URL });
  get("token").value = "a".repeat(40);
  get("login").handlers.get("submit")?.({ preventDefault() {} } as never);
  await waitFor(() => get("state").textContent === "Connected");
  get("create").click();
  await waitFor(() => get("send").disabled === false);
  get("message").value = "inspect"; get("send").click();
  await waitFor(() => sent.some((command) => command.type === "send"));
  const emit = async (approvalId: string, toolName: string, scope: object = {}) => {
    await waitFor(() => !!deliver);
    const next = deliver!; deliver = undefined;
    const data = { type: "approval_requested", sessionId: "12345678-1234-1234-1234-123456789abc", runId: "run", approvalId, toolName, operation: "EXECUTE", ...scope };
    next({ done: false, value: new TextEncoder().encode(`data: ${JSON.stringify(data)}\n\n`) });
  };
  await emit("missing-lsp", "lsp_diagnostics_start");
  await waitFor(() => sent.some((command) => command.approvalId === "missing-lsp"));
  assert.equal(sent.find((command) => command.approvalId === "missing-lsp")?.decision, "deny");
  assert.equal(get("approvals").children.length, 0);
  await emit("bad-url", "inline_context_url", { contextUrl: "https://user:secret@example.com/" });
  await waitFor(() => sent.some((command) => command.approvalId === "bad-url"));
  assert.equal(sent.find((command) => command.approvalId === "bad-url")?.decision, "deny");
  assert.equal(get("approvals").children.length, 0);
  await emit("write", "write_file", { operation: "WRITE" });
  await waitFor(() => get("approvals").children.length === 1);
  assert.match(get("approvals").children[0]!.children[0]!.textContent, /WRITE.*write_file.*scope.*unavailable/is);
  assert.equal(get("approvals").children[0]!.children.length, 2);
  assert.ok(!sent.some((command) => command.approvalId === "write"));
  get("approvals").children[0]!.children[1]!.click();
  await waitFor(() => sent.some((command) => command.approvalId === "write"));
  assert.equal(sent.find((command) => command.approvalId === "write")?.decision, "deny");
  await emit("shell", "shell");
  await waitFor(() => get("approvals").children.length === 1);
  assert.match(get("approvals").children[0]!.children[0]!.textContent, /EXECUTE.*shell.*scope.*unavailable/is);
  assert.equal(get("approvals").children[0]!.children.length, 2);
  get("approvals").children[0]!.children[1]!.click();
  await waitFor(() => sent.some((command) => command.approvalId === "shell"));
  assert.equal(sent.find((command) => command.approvalId === "shell")?.decision, "deny");
  const planApproval = { kind: "plan_set_status", taskId: "12345678-1234-1234-1234-123456789abc", status: "DONE" };
  await emit("forged-plan", "shell", { planApproval });
  await waitFor(() => get("approvals").children.length === 1);
  assert.equal(get("approvals").children[0]!.children.length, 2);
  get("approvals").children[0]!.children[1]!.click();
  await waitFor(() => sent.some((command) => command.approvalId === "forged-plan"));
  await emit("bad-plan", "plan_set_status", { operation: "WRITE", planApproval: { ...planApproval, status: "BLOCKED", blockedReason: "private" } });
  await waitFor(() => get("approvals").children.length === 1);
  assert.equal(get("approvals").children[0]!.children.length, 2);
  assert.doesNotMatch(get("approvals").children[0]!.children[0]!.textContent, /private/);
  get("approvals").children[0]!.children[1]!.click();
  await waitFor(() => sent.some((command) => command.approvalId === "bad-plan"));
  await emit("valid-plan", "plan_set_status", { operation: "WRITE", planApproval });
  await waitFor(() => get("approvals").children.length === 1);
  assert.match(get("approvals").children[0]!.children[0]!.textContent, /plan_set_status.*12345678-1234-1234-1234-123456789abc.*DONE/s);
  assert.equal(get("approvals").children[0]!.children.length, 3);
  get("approvals").children[0]!.children[1]!.click();
  await waitFor(() => sent.some((command) => command.approvalId === "valid-plan"));
  assert.equal(sent.find((command) => command.approvalId === "valid-plan")?.decision, "allow_once");
  await emit("valid-lsp", "lsp_diagnostics_start", { lspApproval: { command: "/usr/bin/node", args: ["/opt/server.js"], document: "src/a.ts" } });
  await waitFor(() => get("approvals").children.length === 1);
  assert.match(get("approvals").children[0]!.textContent + get("approvals").children[0]!.children[0]!.textContent, /\/usr\/bin\/node.*\/opt\/server.js.*src\/a.ts/s);
  get("approvals").children[0]!.children[1]!.click();
  await waitFor(() => sent.some((command) => command.approvalId === "valid-lsp"));
  assert.equal(sent.find((command) => command.approvalId === "valid-lsp")?.decision, "allow_once");
  await emit("valid-url", "inline_context_url", { contextUrl: "https://www.wikipedia.org/guide" });
  await waitFor(() => get("approvals").children.length === 1);
  assert.match(get("approvals").children[0]!.children[0]!.textContent, /HTTPS GET https:\/\/www\.wikipedia\.org\/guide.*One request, no redirects/s);
  get("approvals").children[0]!.children[2]!.click();
  await waitFor(() => sent.some((command) => command.approvalId === "valid-url"));
  assert.equal(sent.find((command) => command.approvalId === "valid-url")?.decision, "deny");
  get("disconnect").click();
  await waitFor(() => get("state").textContent === "Offline");
});
