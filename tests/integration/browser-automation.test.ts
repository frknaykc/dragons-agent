import assert from "node:assert/strict";
import test from "node:test";
import { runAgent, type AgentModel } from "../../dist/agent.js";
import { createBrowserTools, type BrowserDriver, type BrowserField, type BrowserSession } from "../../dist/browser-automation.js";

const PNG = Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10, 1, 2, 3]);
function fixture() {
  let url = "https://site.example.org/";
  const calls: string[] = [];
  let closed = 0;
  let gate: ((url: string, addresses: readonly string[]) => boolean) | undefined;
  let field: BrowserField = { tagName: "input", type: "text", name: "message" };
  let clickTarget = { tagName: "a", hasSensitiveFields: false, label: "Next" };
  const session: BrowserSession = {
    async navigate(target) { calls.push("navigate"); if (!gate?.(target, ["93.184.216.34"])) throw new Error("blocked"); url = target; return { url }; },
    async read() { calls.push("read"); return { url, text: "Hello password=private-secret and world" }; },
    async click(_selector, accept) { calls.push("click"); const accepted = accept(clickTarget); if (accepted && !gate?.("https://site.example.org/next", ["93.184.216.34"])) throw new Error("blocked"); if (accepted) url = "https://site.example.org/next"; return { url, accepted }; },
    async fill(_selector, _value, accept) { calls.push("fill"); return { url, accepted: accept(field) }; },
    async screenshot() { calls.push("screenshot"); return { url, png: PNG }; },
    async close() { closed++; },
  };
  const driver: BrowserDriver = { async open(options) { gate = options.authorizeRequest; calls.push("open"); return session; } };
  const options = { connection: { kind: "local" as const, websocketUrl: "ws://127.0.0.1:9222/devtools/browser/fixture" }, allowedOrigins: ["https://site.example.org"], driver };
  return { options, calls, get gate() { return gate!; }, get closed() { return closed; }, setField(value: BrowserField) { field = value; }, setClickTarget(value: typeof clickTarget) { clickTarget = value; } };
}
function tool(tools: ReturnType<typeof createBrowserTools>, name: string) {
  const found = tools.find((item) => item.name === name);
  assert.ok(found);
  return found;
}

test("browser tools are all EXECUTE and must pass the runtime approval gate even for reads", async () => {
  const fake = fixture();
  const tools = createBrowserTools(fake.options);
  assert.deepEqual(tools.map((item) => item.name), ["browser_navigate", "browser_read", "browser_click", "browser_fill", "browser_screenshot"]);
  assert.ok(tools.every((item) => item.operation === "EXECUTE"));
  let turn = 0;
  const model: AgentModel = { async respond(request) {
    if (++turn === 1) return { responseId: "a", text: "", toolCalls: [{ callId: "read-1", name: "browser_read", arguments: "{}" }] };
    assert.deepEqual(request.toolOutputs, [{ callId: "read-1", output: "Authorization denied for browser_read." }]);
    return { responseId: "b", text: "done", toolCalls: [] };
  } };
  await runAgent({ task: "read", model, tools });
  assert.deepEqual(fake.calls, []);
  await tools.dispose();
});

test("browser reads require distinct approvals on successive identical calls, never session grant", async () => {
  const fake = fixture(); const tools = createBrowserTools(fake.options);
  let turn = 0; let asked = 0;
  const model: AgentModel = { async respond(request) {
    if (++turn === 1) return { responseId: "first", text: "", toolCalls: [{ callId: "r1", name: "browser_read", arguments: "{}" }] };
    if (turn === 2) return { responseId: "second", text: "", toolCalls: [{ callId: "r2", name: "browser_read", arguments: "{}" }] };
    assert.equal(request.toolOutputs[0]?.callId, "r2");
    assert.match(request.toolOutputs[0]?.output ?? "", /Authorization denied/);
    return { responseId: "end", text: "done", toolCalls: [] };
  } };
  await runAgent({ task: "read twice", model, tools, authorize: () => ++asked === 1 ? "session" : false });
  assert.equal(asked, 2);
  assert.equal(fake.calls.filter((call) => call === "read").length, 1);
  await tools.dispose();
});

test("trusted CDP endpoint and destination policy rejects unsafe hosts, redirects and private resolved addresses", async () => {
  for (const websocketUrl of ["ws://localhost:9222/devtools/browser/fixture", "ws://127.0.0.1:9222/devtools/browser/fixture?token=abc", "ws://192.168.1.3:9222/devtools/browser/fixture", "http://127.0.0.1:9222/devtools/browser/fixture"]) {
    assert.throws(() => createBrowserTools({ ...fixture().options, connection: { kind: "local", websocketUrl } }));
  }
  const fake = fixture(); const tools = createBrowserTools(fake.options);
  const navigate = tool(tools, "browser_navigate");
  assert.equal((await navigate.execute({ url: "http://site.example.org/" })).ok, false);
  assert.equal((await navigate.execute({ url: "https://127.0.0.1/" })).ok, false);
  assert.equal((await navigate.execute({ url: "https://site.example.org@localhost/" })).ok, false);
  assert.equal((await navigate.execute({ url: "https://site.example.org/ok?search=hello" })).ok, true);
  assert.equal(fake.gate("https://evil.example/redirect", ["93.184.216.34"]), false);
  assert.equal(fake.gate("https://site.example.org/next", ["127.0.0.1"]), false);
  assert.equal(fake.gate("https://site.example.org/next", ["::ffff:192.168.1.2"]), false);
  assert.equal(fake.gate("https://site.example.org/next", ["64:ff9b::c0a8:102"]), false);
  assert.equal(fake.gate("https://site.example.org/next", ["2001:db8::1"]), false);
  assert.equal(fake.gate("https://site.example.org/next", ["93.184.216.34"]), true);
  await tools.dispose(); assert.equal(fake.closed, 4); // three denied navigations plus the final session
});

test("cloud CDP endpoint is opt-in WSS with exact trusted hostname and never returned", async () => {
  const fake = fixture();
  const secret = "cloud-secret-marker";
  const connection = { kind: "cloud" as const, websocketUrl: `wss://browser.vendor.example/connect?token=${secret}`, trustedHost: "browser.vendor.example" };
  const tools = createBrowserTools({ ...fake.options, connection });
  const result = await tool(tools, "browser_read").execute({});
  assert.equal(result.ok, true);
  assert.doesNotMatch(result.output, /cloud-secret-marker|private-secret/);
  assert.throws(() => createBrowserTools({ ...fake.options, connection: { ...connection, trustedHost: "other.vendor.example" } }));
  assert.throws(() => createBrowserTools({ ...fake.options, connection: { ...connection, websocketUrl: "ws://browser.vendor.example/connect" } }));
  await tools.dispose();
});

test("form filtering rejects password, payment and OTP fields without passing their values back", async () => {
  const fake = fixture(); const tools = createBrowserTools(fake.options);
  const fill = tool(tools, "browser_fill");
  for (const field of [
    { tagName: "input", type: "password" },
    { tagName: "input", type: "text", autocomplete: "one-time-code" },
    { tagName: "input", type: "text", name: "cardNumber" },
    { tagName: "input", type: "text", label: "CVV" },
    { tagName: "input", type: "text", formAction: "/payment/submit" },
    { tagName: "div", type: "text" },
  ]) { fake.setField(field); assert.equal((await fill.execute({ selector: "#generic", value: "fixture-value" })).ok, false); }
  fake.setField({ tagName: "textarea", name: "comment" });
  assert.equal((await fill.execute({ selector: "#comment", value: "ordinary note" })).ok, true);
  const rejected = await fill.execute({ selector: "#password", value: "private-value" });
  assert.equal(rejected.ok, false);
  assert.doesNotMatch(rejected.output, /private-value/);
  fake.setClickTarget({ tagName: "button", label: "Pay now", hasSensitiveFields: true });
  assert.equal((await tool(tools, "browser_click").execute({ selector: "#generic" })).ok, false);
  fake.setClickTarget({ tagName: "a", label: "Next", hasSensitiveFields: false });
  assert.equal((await tool(tools, "browser_click").execute({ selector: "#next" })).ok, true);
  await tools.dispose();
});

test("read text is redacted, screenshot bounded, navigation URLs suppress query", async () => {
  const fake = fixture(); const tools = createBrowserTools(fake.options);
  assert.equal((await tool(tools, "browser_navigate").execute({ url: "https://site.example.org/page?token=hidden" })).output, "Navigated to https://site.example.org");
  const read = await tool(tools, "browser_read").execute({});
  assert.equal(read.ok, true); assert.doesNotMatch(read.output, /private-secret|token=hidden/);
  const shot = await tool(tools, "browser_screenshot").execute({});
  assert.equal(shot.ok, true); assert.match(shot.output, /image\/png;base64,/);
  await tools.dispose();
});

test("malformed and oversized screenshots are rejected without returning image bytes", async () => {
  const fake = fixture(); const tools = createBrowserTools({ ...fake.options, driver: { async open(config) {
    const base = await fake.options.driver.open(config);
    return { ...base, async screenshot() { return { url: "https://site.example.org/", png: new Uint8Array(131_073) }; } };
  } } });
  const result = await tool(tools, "browser_screenshot").execute({});
  assert.equal(result.ok, false);
  assert.doesNotMatch(result.output, /image\/png/);
  await tools.dispose();
});

test("a failed operation discards its CDP session before the next request", async () => {
  const fake = fixture(); let opens = 0;
  const tools = createBrowserTools({ ...fake.options, driver: { async open(config) {
    const base = await fake.options.driver.open(config);
    return ++opens === 1 ? { ...base, async read() { throw new Error("CDP disconnected"); } } : base;
  } } });
  assert.equal((await tool(tools, "browser_read").execute({})).ok, false);
  assert.equal(fake.closed, 1);
  assert.equal((await tool(tools, "browser_read").execute({})).ok, true);
  assert.equal(opens, 2);
  await tools.dispose();
});

test("abort and deadline cut off a non-cooperative driver, close session and prevent reuse", async () => {
  for (const kind of ["abort", "deadline"] as const) {
    const fake = fixture(); const tools = createBrowserTools({ ...fake.options, timeoutMilliseconds: 100, driver: {
      async open(config) {
        const base = await fake.options.driver.open(config);
        return { ...base, async read() { return new Promise<never>(() => {}); } };
      },
    } });
    const controller = new AbortController(); let timeoutCount = 0;
    const pending = tool(tools, "browser_read").execute({}, { signal: controller.signal, onTimeout: () => timeoutCount++ });
    if (kind === "abort") controller.abort();
    const result = await pending;
    assert.equal(result.ok, false);
    assert.equal((await tool(tools, "browser_read").execute({})).ok, false);
    assert.equal(timeoutCount, kind === "deadline" ? 1 : 0);
    await tools.dispose();
  }
});
