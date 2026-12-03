import assert from "node:assert/strict";
import test from "node:test";
import { runAgent } from "../../dist/agent.js";
import { createComputerUseTools, type DesktopDriver, type DesktopSnapshot, type DesktopWindow,
  type DesktopConsentRequest } from "../../dist/computer-use.js";

const png = Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10, 0]);
const window: DesktopWindow = { id: "w1", applicationId: "org.example.editor", title: "Document", width: 800, height: 600, protected: false };
const snapshot = (): DesktopSnapshot => ({ window: { ...window }, revision: "r1", png,
  elements: [{ id: "e1", role: "AXTextField", label: "Notes", x: 10, y: 10,
    width: 100, height: 30, protected: false, editable: true }] });
function fixture() {
  let state = snapshot();
  let windows: DesktopWindow[] = [{ ...window }];
  const actions: string[] = [];
  const consents: DesktopConsentRequest[] = [];
  let allow = true;
  const driver: DesktopDriver = {
    async listWindows() { return windows; },
    async capture() { return state; },
    async click(request) { actions.push(`click:${request.windowId}:${request.revision}:${request.elementId}`); },
    async typeText(request) { actions.push(`type:${request.text}`); },
  };
  const tools = createComputerUseTools({ driver, allowedApplications: [window.applicationId],
    consent: async (request) => { consents.push(request); return allow; } });
  const tool = (name: string) => tools.find((item) => item.name === name)!;
  return { tool, actions, consents, get state() { return state; }, set state(value) { state = value; },
    set windows(value: DesktopWindow[]) { windows = value; }, set allow(value: boolean) { allow = value; } };
}
const target = { windowId: "w1", revision: "r1", elementId: "e1" };

test("all desktop tools require EXECUTE and fresh per-action consent; no blanket grant", async () => {
  const f = fixture();
  for (const tool of ["computer_list_windows", "computer_capture_window", "computer_click_element", "computer_type_element"])
    assert.equal(f.tool(tool).operation, "EXECUTE");
  assert.equal((await f.tool("computer_list_windows").execute({})).ok, true);
  const capture = await f.tool("computer_capture_window").execute({ windowId: "w1" });
  assert.equal(capture.ok, true);
  assert.equal(JSON.parse(capture.output).pngBase64, Buffer.from(png).toString("base64"));
  assert.equal((await f.tool("computer_click_element").execute(target)).ok, true);
  f.allow = false;
  assert.equal((await f.tool("computer_click_element").execute(target)).ok, false);
  assert.deepEqual(f.actions, ["click:w1:r1:e1"]);
  assert.deepEqual(f.consents.map(({ action }) => action), ["list", "capture", "click", "click"]);
});

test("runAgent denies without EXECUTE approval; even a session grant cannot bypass fresh host consent", async () => {
  const f = fixture();
  const args = JSON.stringify(target);
  const model = { async respond(request: { previousResponseId?: string; toolOutputs: Array<{ output: string }> }) {
    if (!request.previousResponseId) return { responseId: "first", text: "", toolCalls: [
      { callId: "a", name: "computer_click_element", arguments: args },
      { callId: "b", name: "computer_click_element", arguments: args },
    ] };
    return { responseId: "done", text: "done", toolCalls: [] };
  } };
  await runAgent({ task: "click", model, tools: [f.tool("computer_click_element")], programmaticTools: false });
  assert.deepEqual(f.actions, []);
  assert.deepEqual(f.consents, []);
  let approvals = 0;
  f.allow = false;
  await runAgent({ task: "click", model, tools: [f.tool("computer_click_element")], programmaticTools: false,
    authorize: () => { approvals++; return "session"; } });
  assert.equal(approvals, 2, "each desktop action also needs fresh agent approval");
  assert.equal(f.consents.length, 2);
  assert.deepEqual(f.actions, []);
});

test("model cannot switch application, window, revision or element without fresh capture", async () => {
  const f = fixture();
  assert.equal((await f.tool("computer_click_element").execute({ ...target, revision: "old" })).ok, false);
  assert.equal((await f.tool("computer_click_element").execute({ ...target, elementId: "missing" })).ok, false);
  f.windows = [{ ...window, applicationId: "org.other" }];
  assert.equal((await f.tool("computer_click_element").execute(target)).ok, false);
  f.windows = [{ ...window }];
  f.state = { ...snapshot(), window: { ...window, title: "Changed" } };
  assert.equal((await f.tool("computer_click_element").execute(target)).ok, false);
  assert.equal(f.actions.length, 0);
  assert.equal(f.consents.length, 0);
});

test("protected windows, credential surfaces and invalid captures fail closed", async () => {
  const f = fixture();
  f.state = { ...snapshot(), elements: [{ ...snapshot().elements[0], label: "Password" }] };
  assert.equal((await f.tool("computer_capture_window").execute({ windowId: "w1" })).ok, false);
  assert.equal((await f.tool("computer_click_element").execute(target)).ok, false);
  f.state = { ...snapshot(), png: new Uint8Array(24_577) };
  assert.equal((await f.tool("computer_capture_window").execute({ windowId: "w1" })).ok, false);
  f.windows = [{ ...window, title: "System Settings" }];
  assert.equal((await f.tool("computer_list_windows").execute({})).output, "[]");
  assert.equal((await f.tool("computer_click_element").execute(target)).ok, false);
  assert.deepEqual(f.actions, []);
});

test("text entry is limited to safe editable elements and rejects obvious secrets", async () => {
  const f = fixture();
  const type = f.tool("computer_type_element");
  for (const text of ["123456", "4242 4242 4242 4242", "BEGIN PRIVATE KEY", "api_key=abc", "a".repeat(300), "line\nnext"])
    assert.equal((await type.execute({ ...target, text })).ok, false);
  assert.equal(f.consents.length, 0);
  f.state = { ...snapshot(), elements: [{ ...snapshot().elements[0], editable: false }] };
  assert.equal((await type.execute({ ...target, text: "hello" })).ok, false);
  f.state = snapshot();
  assert.equal((await type.execute({ ...target, text: "hello" })).ok, true);
  assert.deepEqual(f.actions, ["type:hello"]);
  assert.equal(f.consents[0].text, "hello");
  assert.equal((await type.execute({ ...target, text: "hello", extra: "x" })).ok, false);
});

test("pre-abort prevents consent and dispatch; direct tool execution does not grant ambient consent", async () => {
  const f = fixture();
  const controller = new AbortController();
  controller.abort();
  assert.equal((await f.tool("computer_click_element").execute(target, { signal: controller.signal })).ok, false);
  assert.deepEqual(f.consents, []);
  assert.deepEqual(f.actions, []);
  f.allow = false;
  assert.equal((await f.tool("computer_type_element").execute({ ...target, text: "safe note" })).ok, false);
  assert.deepEqual(f.actions, []);
});

test("timeout and cancellation fail closed and do not allow overlapping actions while driver is pending", async () => {
  let enter!: () => void;
  let finish!: () => void;
  const entered = new Promise<void>((resolve) => { enter = resolve; });
  const pending = new Promise<void>((resolve) => { finish = resolve; });
  const actions: string[] = [];
  const driver: DesktopDriver = { listWindows: async () => [window], capture: async () => snapshot(),
    click: async () => { enter(); await pending; actions.push("late"); }, typeText: async () => {} };
  const tool = createComputerUseTools({ driver, allowedApplications: [window.applicationId], consent: async () => true })
    .find((item) => item.name === "computer_click_element")!;
  const controller = new AbortController();
  const first = tool.execute(target, { signal: controller.signal });
  await entered;
  controller.abort();
  assert.equal((await first).ok, false);
  assert.match((await tool.execute(target)).output, /already in progress/);
  finish();
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.equal(actions.length, 1); // non-cooperative drivers are unsafe: dispatch may still occur late
});

test("invalid host composition is rejected; driver errors do not leak sensitive data", async () => {
  const f = fixture();
  assert.throws(() => createComputerUseTools({ driver: {} as DesktopDriver, allowedApplications: [window.applicationId], consent: async () => true }));
  assert.throws(() => createComputerUseTools({ driver: { listWindows: async () => [], capture: async () => snapshot(),
    click: async () => {}, typeText: async () => {} }, allowedApplications: [], consent: async () => true }));
  const driver: DesktopDriver = { listWindows: async () => [window], capture: async () => snapshot(),
    click: async () => { throw new Error("secret-host-error"); }, typeText: async () => {} };
  const tool = createComputerUseTools({ driver, allowedApplications: [window.applicationId], consent: async () => true })
    .find((item) => item.name === "computer_click_element")!;
  const result = await tool.execute(target);
  assert.equal(result.ok, false);
  assert.doesNotMatch(result.output, /secret-host-error/);
  assert.equal(f.actions.length, 0);
});
