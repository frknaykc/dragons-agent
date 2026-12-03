import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { HashRouter, useNavigate } from "react-router";
import { App } from "../../desktop/src/App.js";
import { presentation } from "../../desktop/src/presentation.js";
import { customizationDraft } from "../../desktop/src/appearance.js";
import { SESSION_SNAPSHOT_PIN_TTL_MS, type SessionSnapshotRequest, type SessionSnapshotPreview } from "../../src/session-snapshot-contracts.js";

vi.mock("../../desktop/renderer.js", () => ({}));
vi.mock("../../desktop/src/Settings.js", () => ({ Settings: () => <h1>Preferences fixture</h1> }));
const source = "11111111-1111-4111-8111-111111111111";
const attached = "22222222-2222-4222-8222-222222222222";
const target = "33333333-3333-4333-8333-333333333333";
const literal = '<img src="file:///private/example" onerror="alert(1)"> @file(secret) https://example.invalid';
function preview(): SessionSnapshotPreview {
  const captured = Date.now();
  const capturedAt = new Date(captured).toISOString();
  return { pin: { generation: attached, snapshot: target, sourceDigest: "a".repeat(64), bindingDigest: "b".repeat(64) },
    expiresAt: new Date(captured + SESSION_SNAPSHOT_PIN_TTL_MS).toISOString(), selection: { provider: "fixture", model: "host-default" },
    history: { version: 1, sourceId: source, sourceDigest: "a".repeat(64), capturedAt, sourceUpdatedAt: null,
      messages: [{ role: "user", content: literal }], omittedMessages: 2, truncatedMessages: 1, omittedTextBytes: 5, contextBudgetChars: 16000 },
    presentation: { title: "Snapshot fixture", tags: ["example"] },
    warnings: ["historical_snapshot", "source_unchanged", "omitted_authority", "inert_references"] };
}
let request: ReturnType<typeof vi.fn>;
let handler: (body: SessionSnapshotRequest) => Promise<unknown>;
let shown: SessionSnapshotPreview;
const calls = () => request.mock.calls.filter(([c]) => c.type === "session_snapshot");
const flush = async () => { await act(async () => {}); };
function Navigation() {
  const navigate = useNavigate();
  return <><button onClick={() => navigate("/preferences")}>Away</button><button onClick={() => navigate("/")}>Home</button>
    <button onClick={() => { navigate("/preferences"); navigate("/"); }}>Round trip</button></>;
}
function mount() { return render(<HashRouter><Navigation /><App /></HashRouter>); }
beforeEach(() => {
  window.history.replaceState(null, "", "/#/");
  presentation.status({ busy: false, stopped: false }); presentation.reset(); presentation.attachSession(attached);
  presentation.showPane(null); presentation.profiles.set({ current: "default", names: ["default", "other"] });
  presentation.sessionList([{ id: source, provider: "fixture", model: "source-model", updatedAt: "2026-11-25T12:00:00.000Z", title: "Source fixture" }]);
  customizationDraft.set(undefined); shown = preview();
  handler = async body => ({ ok: true, value: body.action === "preview" ? { ok: true, action: "preview", sourceId: body.sourceId, preview: shown }
    : { ok: true, action: "fork", sourceId: body.sourceId, expected: body.expected, committed: true,
      target: { id: target, selection: body.selection, createdAt: new Date().toISOString() }, sourcePreserved: true, runStarted: false, durability: "confirmed" } });
  request = vi.fn((command: { type: string; content?: string }) => command.type === "session_snapshot" ? handler(JSON.parse(command.content!)) : Promise.resolve({ ok: false }));
  Object.defineProperty(window, "dragons", { configurable: true, value: { request } });
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks(); customizationDraft.set(undefined); });
async function inspect() {
  fireEvent.click(screen.getByRole("button", { name: "Import session snapshot" }));
  expect(calls()).toHaveLength(0);
  fireEvent.change(screen.getByLabelText("Snapshot source"), { target: { value: source } });
  fireEvent.click(screen.getByRole("button", { name: "Preview snapshot" }));
  await screen.findByRole("checkbox", { name: /I approve creating/ });
}
async function consent() {
  fireEvent.click(screen.getByRole("checkbox", { name: /I approve creating/ }));
  fireEvent.click(screen.getByRole("button", { name: "Create snapshot session" })); await flush();
}
it("uses a real explicit preview, fresh consent, pinned fork and a separate Open gesture", async () => {
  mount(); await inspect();
  expect(calls()[0]![0]).toEqual({ type: "session_snapshot", sessionId: attached, content: JSON.stringify({ action: "preview", sourceId: source, selection: null }) });
  expect(screen.getByRole("button", { name: "Create snapshot session" }).hasAttribute("disabled")).toBe(true);
  expect(screen.getByLabelText("Literal snapshot preview").textContent).toContain(literal);
  expect(document.querySelector('.snapshot-dialog pre img, .snapshot-dialog pre a')).toBeNull();
  const open = vi.fn((event: Event) => (event as CustomEvent).detail.complete(true));
  window.addEventListener("dragons:snapshot-open", open);
  try {
    await consent(); expect(calls()).toHaveLength(2);
    expect(JSON.parse(calls()[1]![0].content)).toEqual({ action: "fork", sourceId: source, expected: shown.pin, selection: shown.selection, confirmed: true });
    expect(open).not.toHaveBeenCalled(); expect(presentation.currentSession.get()).toBe(attached);
    expect(screen.queryByLabelText("Literal snapshot preview")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Open created session" })); await flush();
    expect(open).toHaveBeenCalledOnce(); expect(open.mock.calls[0]![0]).toHaveProperty("detail.sessionId", target);
    expect(request.mock.calls.some(([c]) => ["send", "session_branch", "create", "session_remove"].includes(c.type))).toBe(false);
  } finally { window.removeEventListener("dragons:snapshot-open", open); }
});

it("discloses age, omissions, repeated cost, non-inherited authority and literal-text limits", async () => {
  mount(); await inspect();
  const text = screen.getByRole("dialog").textContent!;
  for (const part of ["source age is unknown", "fixture / host-default", "2 messages omitted", "1 messages truncated", "5 UTF-8 text bytes",
    "not copied recursively", "Approvals, native continuation, tool state, learning, skills and plans are not inherited",
    "every model request", "actual other-context displacement is not measured here", "Clear retains imported history", "not a guarantee"]) expect(text).toContain(part);
  expect(presentation.messages.get()).toHaveLength(0);
  expect(document.getElementById("prompt")).toHaveProperty("value", "");
});

it.each(["same-ID", "switchback", "profile", "disconnect", "busy", "pane", "defaults", "source-list", "selection-input", "pagehide"])("invalidates delivered preview and consent on %s", async transition => {
  mount(); await inspect(); fireEvent.click(screen.getByRole("checkbox"));
  act(() => {
    if (transition === "same-ID") presentation.attachSession(attached);
    if (transition === "switchback") { presentation.attachSession(target); presentation.attachSession(attached); }
    if (transition === "profile") { presentation.profiles.set({ current: "other", names: ["other"] }); presentation.profiles.set({ current: "default", names: ["default"] }); }
    if (transition === "disconnect") { presentation.status({ busy: false, stopped: true }); presentation.status({ busy: false, stopped: false }); }
    if (transition === "busy") { presentation.status({ busy: true, stopped: false }); presentation.status({ busy: false, stopped: false }); }
    if (transition === "pane") presentation.showPane("context");
    if (transition === "defaults") window.dispatchEvent(new Event("dragons:defaults-saved"));
    if (transition === "source-list") presentation.sessionList([]);
    if (transition === "selection-input") fireEvent.input(document.getElementById("model")!, { target: { value: "another-model" } });
    if (transition === "pagehide") window.dispatchEvent(new Event("pagehide"));
  });
  expect(screen.queryByLabelText("Literal snapshot preview")).toBeNull();
  expect(document.body.textContent).not.toContain(literal);
  expect(screen.queryByRole("checkbox")).toBeNull(); expect(calls()).toHaveLength(1);
});

it.each(["Away", "Round trip"])("real router %s drops private preview without unmounting controller", async action => {
  mount(); await inspect(); const prompt = document.getElementById("prompt")!;
  fireEvent.click(screen.getByText(action));
  expect(screen.queryByLabelText("Literal snapshot preview")).toBeNull();
  expect(document.body.textContent).not.toContain(literal); expect(document.getElementById("prompt")).toBe(prompt);
});

it.each(["close", "same-ID", "route", "unmount"])("discards pending preview after %s, never reviving its body", async transition => {
  let resolve!: (value: unknown) => void; handler = () => new Promise(done => { resolve = done; });
  const view = mount(); fireEvent.click(screen.getByRole("button", { name: "Import session snapshot" }));
  fireEvent.change(screen.getByLabelText("Snapshot source"), { target: { value: source } });
  fireEvent.click(screen.getByRole("button", { name: "Preview snapshot" }));
  if (transition === "close") fireEvent.click(screen.getByRole("button", { name: "Close" }));
  if (transition === "same-ID") act(() => presentation.attachSession(attached));
  if (transition === "route") fireEvent.click(screen.getByText("Round trip"));
  if (transition === "unmount") view.unmount();
  await act(async () => resolve({ ok: true, value: { ok: true, action: "preview", sourceId: source, preview: shown } }));
  expect(document.body.textContent).not.toContain(literal); expect(calls()).toHaveLength(1);
});

it("source changes and read errors discard consent/body; safe read retry cannot fork", async () => {
  mount(); await inspect(); fireEvent.click(screen.getByRole("checkbox"));
  fireEvent.change(screen.getByLabelText("Snapshot source"), { target: { value: "" } });
  expect(screen.queryByRole("checkbox")).toBeNull(); expect(screen.queryByLabelText("Literal snapshot preview")).toBeNull();
  fireEvent.change(screen.getByLabelText("Snapshot source"), { target: { value: source } });
  handler = async () => { throw new Error("PRIVATE RESPONSE BODY"); };
  fireEvent.click(screen.getByRole("button", { name: "Preview snapshot" })); await flush();
  expect(screen.getByText(/Preview unavailable\. No creation/)).toBeTruthy();
  expect(document.body.textContent).not.toContain("PRIVATE RESPONSE BODY"); expect(screen.queryByRole("checkbox")).toBeNull();
  handler = async body => ({ ok: true, value: { ok: true, action: "preview", sourceId: body.sourceId, preview: shown } });
  fireEvent.click(screen.getByRole("button", { name: "Preview snapshot" })); await screen.findByLabelText("Literal snapshot preview");
  expect(screen.getByRole("checkbox").getAttribute("aria-checked")).toBe("false");
});

it("rejects malformed or mismatched preview without presenting its body", async () => {
  shown.history.sourceId = target;
  mount(); fireEvent.click(screen.getByRole("button", { name: "Import session snapshot" }));
  fireEvent.change(screen.getByLabelText("Snapshot source"), { target: { value: source } });
  fireEvent.click(screen.getByRole("button", { name: "Preview snapshot" })); await flush();
  expect(document.body.textContent).not.toContain(literal); expect(screen.getByText(/Preview unavailable\. No creation/)).toBeTruthy();
});

it("expires the preview and consent rather than dispatching a stale pin", async () => {
  mount(); await inspect(); fireEvent.click(screen.getByRole("checkbox"));
  vi.spyOn(Date, "now").mockReturnValue(Date.parse(shown.expiresAt));
  fireEvent.click(screen.getByRole("button", { name: "Create snapshot session" }));
  expect(calls()).toHaveLength(1); expect(screen.queryByRole("checkbox")).toBeNull();
  expect(screen.getByText(/Preview expired/)).toBeTruthy();
});

it.each(["EXPIRED", "CONFLICT", "STALE_SESSION", "PIN_UNAVAILABLE", "SELECTION_UNAVAILABLE", "CANCELLED"])("host %s requires new inspection and consent, not replay", async code => {
  mount(); await inspect(); handler = async body => ({ ok: true, value: { ok: false, action: "fork", sourceId: body.sourceId, code } });
  await consent(); expect(screen.getByText(new RegExp(`Creation was not confirmed \\(${code}\\)`))).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Create snapshot session" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Open created session" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Dismiss result" }));
  fireEvent.click(screen.getByRole("button", { name: "Import session snapshot" }));
  expect(screen.queryByRole("checkbox")).toBeNull(); expect(calls()).toHaveLength(2);
});

it.each(["unconfirmed", "unknown", "lost", "malformed", "outer-failure"])("preserves %s outcome without offering a fork retry", async kind => {
  mount(); await inspect(); const normal = handler;
  handler = async body => {
    if (kind === "lost") throw new Error("PRIVATE REPLY");
    if (kind === "outer-failure") return { ok: false, error: "PRIVATE REPLY" };
    if (kind === "malformed") return { ok: true, value: { private: "PRIVATE REPLY" } };
    if (kind === "unknown") return { ok: true, value: { ok: false, action: "fork", sourceId: body.sourceId, code: "COMMIT_UNKNOWN", targetId: target } };
    const reply = await normal(body) as { value: { durability: string } }; reply.value.durability = "unconfirmed"; return reply;
  };
  await consent(); const text = screen.getByRole("dialog").textContent!;
  expect(text).toContain(kind === "unconfirmed" ? "Publication committed; crash durability is unconfirmed" : kind === "unknown" ? "Publication outcome unknown" : "Creation reply unavailable");
  expect(text).not.toContain("PRIVATE REPLY"); expect(screen.queryByRole("button", { name: "Preview snapshot" })).toBeNull();
  if (kind !== "unconfirmed") { expect(screen.queryByRole("button", { name: "Dismiss result" })).toBeNull(); expect(screen.queryByRole("button", { name: "Open created session" })).toBeNull(); }
  fireEvent.click(screen.getByRole("button", { name: "Close" }));
  fireEvent.click(screen.getByRole("button", { name: "Inspect snapshot outcome" }));
  expect(screen.queryByLabelText("Literal snapshot preview")).toBeNull(); expect(calls()).toHaveLength(2);
});

it.each(["close", "route", "disconnect"])("double-click guard and late committed result survive %s without private preview resurrection", async transition => {
  mount(); await inspect(); let resolve!: (value: unknown) => void; const normal = handler;
  let body!: SessionSnapshotRequest; handler = request => { body = request; return new Promise(done => { resolve = done; }); };
  fireEvent.click(screen.getByRole("checkbox")); const button = screen.getByRole("button", { name: "Create snapshot session" });
  fireEvent.click(button); fireEvent.click(button); expect(calls()).toHaveLength(2);
  if (transition === "close") fireEvent.click(screen.getByRole("button", { name: "Close" }));
  if (transition === "route") fireEvent.click(screen.getByText("Away"));
  if (transition === "disconnect") act(() => presentation.status({ busy: false, stopped: true }));
  await act(async () => resolve(await normal(body)));
  fireEvent.click(screen.getByRole("button", { name: "Inspect snapshot outcome" }));
  expect(screen.getByText(/Snapshot session created/)).toBeTruthy(); expect(document.body.textContent).not.toContain(literal);
  if (transition !== "close") expect(screen.getByRole("button", { name: "Open created session" }).hasAttribute("disabled")).toBe(true);
  expect(presentation.currentSession.get()).toBe(transition === "disconnect" ? null : attached);
});

it("Open failure keeps committed identity and retries only guarded Open", async () => {
  mount(); await inspect(); await consent();
  const open = vi.fn((event: Event) => (event as CustomEvent).detail.complete(false)); window.addEventListener("dragons:snapshot-open", open);
  try {
    fireEvent.click(screen.getByRole("button", { name: "Open created session" })); await flush();
    expect(screen.getByText(/Could not open the created session/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Open created session" })); await flush();
    expect(open).toHaveBeenCalledTimes(2); expect(calls()).toHaveLength(2); expect(screen.getByText(target)).toBeTruthy();
  } finally { window.removeEventListener("dragons:snapshot-open", open); }
});

it("empty source list has no implicit inspection or creation", () => {
  presentation.sessionList([]); mount(); fireEvent.click(screen.getByRole("button", { name: "Import session snapshot" }));
  expect(screen.getByText(/No saved sources available/)).toBeTruthy();
  expect(screen.getByRole("button", { name: "Preview snapshot" })).toHaveProperty("disabled", true);
  expect(calls()).toHaveLength(0);
});

it("sessionless inspection uses null attachment and allows an explicit empty-history preview", async () => {
  presentation.reset(); presentation.currentSession.set(null);
  shown.history.messages = []; shown.history.truncatedMessages = 0;
  mount(); await inspect();
  expect(calls()[0]![0].sessionId).toBeNull();
  expect(screen.getByText("No eligible messages retained.").closest('[data-slot="empty"]')).toBeTruthy();
  expect(screen.queryByLabelText("Literal snapshot preview")).toBeNull();
  expect(screen.getByRole("checkbox").getAttribute("aria-checked")).toBe("false"); expect(calls()).toHaveLength(1);
});

it("a later preview wins over an old pending response after close/reopen", async () => {
  let first!: (value: unknown) => void; let second!: (value: unknown) => void;
  handler = () => new Promise(resolve => { if (!first) first = resolve; else second = resolve; });
  mount();
  for (let index = 0; index < 2; index++) {
    fireEvent.click(screen.getByRole("button", { name: "Import session snapshot" }));
    fireEvent.change(screen.getByLabelText("Snapshot source"), { target: { value: source } });
    fireEvent.click(screen.getByRole("button", { name: "Preview snapshot" }));
    if (!index) fireEvent.click(screen.getByRole("button", { name: "Close" }));
  }
  const newer = structuredClone(shown); newer.history.messages[0].content = "fresh preview";
  await act(async () => second({ ok: true, value: { ok: true, action: "preview", sourceId: source, preview: newer } }));
  await act(async () => first({ ok: true, value: { ok: true, action: "preview", sourceId: source, preview: shown } }));
  expect(screen.getByLabelText("Literal snapshot preview").textContent).toContain("fresh preview");
  expect(document.body.textContent).not.toContain(literal); expect(calls()).toHaveLength(2);
});

it("Escape removes preview, restores entry focus and performs no mutation", async () => {
  mount(); const entry = screen.getByRole("button", { name: "Import session snapshot" }); entry.focus(); await inspect();
  fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" }); await flush();
  expect(screen.queryByRole("dialog")).toBeNull(); await waitFor(() => expect(document.activeElement).toBe(entry)); expect(calls()).toHaveLength(1);
});

it("returns focus to the outcome entry after inspection, and to Import after dismissing the result", async () => {
  mount(); const entry = screen.getByRole("button", { name: "Import session snapshot" }); entry.focus();
  await inspect(); await consent();
  fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" }); await flush();
  for (let repeat = 0; repeat < 2; repeat++) {
    const outcomeEntry = screen.getByRole("button", { name: "Inspect snapshot outcome" });
    outcomeEntry.focus(); fireEvent.click(outcomeEntry);
    expect(screen.queryByLabelText("Literal snapshot preview")).toBeNull();
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" }); await flush();
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("button", { name: "Inspect snapshot outcome" })));
  }
  fireEvent.click(screen.getByRole("button", { name: "Inspect snapshot outcome" }));
  fireEvent.click(screen.getByRole("button", { name: "Dismiss result" })); await flush();
  await waitFor(() => expect(document.activeElement).toBe(entry));
  expect(screen.queryByRole("button", { name: "Inspect snapshot outcome" })).toBeNull();
  expect(calls()).toHaveLength(2);
});
