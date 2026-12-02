import { controllerScreen } from "../fixtures/controller-screen.js";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFile } from "node:fs/promises";
import vm from "node:vm";
import { ImportedHistory } from "../../desktop/src/ImportedHistory.js";
import { SessionDetails } from "../../desktop/src/SessionDetails.js";
import { createPresentation, presentation } from "../../desktop/src/presentation.js";

const target = "11111111-1111-4111-8111-111111111111";
const other = "22222222-2222-4222-8222-222222222222";
const source = "33333333-3333-4333-8333-333333333333";
const text = '<img src="https://invalid.example/image" onerror="alert(1)"><script>evil()</script> [open](file:///private) @file(private.txt) @url(https://invalid.example) @image(secret.png)';
function present(body = text, targetId = target) {
  return { version: 1, targetId, history: { state: "present", sourceId: source,
    capturedAt: "2026-11-25T12:00:00.000Z", sourceUpdatedAt: null as string | null, text: body, displayAdjusted: true,
    sourceOmissions: { omittedMessages: 3, truncatedMessages: 2, omittedTextBytes: 40 },
    formatOmissions: { omittedMessages: 1, truncatedMessages: 1, omittedTextChars: 12 } } };
}
const absent = { version: 1, targetId: target, history: { state: "absent" } };
const reply = (snapshotDisplay: unknown) => ({ ok: true, value: { messages: [], skills: [], plan: { tasks: [] }, snapshotDisplay } });
let request: ReturnType<typeof vi.fn>;
beforeEach(() => {
  window.history.replaceState(null, "", "/");
  presentation.activity.set({ busy: false, stopped: false });
  presentation.currentSession.set(null); presentation.reset(); presentation.attachSession(target);
  presentation.pane.set(null); presentation.profiles.set({ current: "alpha", names: ["alpha", "beta"] });
  request = vi.fn().mockResolvedValue(reply(present()));
  Object.defineProperty(window, "dragons", { configurable: true, value: { request } });
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });
const flush = async () => { await act(async () => {}); };

describe("retained imported history read-only presentation", () => {
  it("shows only the saved plan in chat when imported history is confirmed absent", async () => {
    request.mockResolvedValue({ ok: true, value: { snapshotDisplay: absent, plan: { tasks: [{ id: "1", title: "Review layout", status: "DONE" }] } } });
    render(<ImportedHistory compact />);
    const summary = await screen.findByText("Session plan · 1/1");
    expect(summary.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(summary);
    expect(screen.getByText("Review layout")).toBeTruthy();
    expect(screen.queryByLabelText("Imported historical context")).toBeNull();
    expect(request).toHaveBeenCalledTimes(1);
  });
  it("reads an empty CLI-created target on mount/restart separately from current messages, as inert bounded text", async () => {
    const view = render(<ImportedHistory />);
    await screen.findByText(/Retained imported history is present/);
    expect(screen.getByLabelText("Literal imported history").textContent).toBe(text);
    expect(view.container.querySelector("img, script, a, iframe, video, style")).toBeNull();
    expect(request.mock.calls).toEqual([[{ type: "session_transcript", sessionId: target }]]);
    expect(presentation.messages.get()).toEqual([]);
    expect(presentation.attachments.get()).toEqual([]);
    expect(window.localStorage.length).toBe(0);
    expect(screen.getByText(source)).toBeTruthy();
    expect(screen.getByText("2026-11-25T12:00:00.000Z")).toBeTruthy();
    expect(screen.getByText(/source age is unknown/)).toBeTruthy();
    expect(screen.getByText(/3 messages omitted; 2 messages truncated; 40 UTF-8 text bytes omitted/)).toBeTruthy();
    expect(screen.getByText(/1 messages omitted; 1 messages truncated; 12 UTF-16 text units omitted/)).toBeTruthy();
    expect(screen.getByText(/Display adjusted by public redaction/)).toBeTruthy();
    expect(screen.getByText(/Untrusted historical content/)).toBeTruthy();
    expect(screen.getByText(/every model request, including tool turns, retries and after restart/)).toBeTruthy();
    expect(screen.getByText(/Actual other-context displacement is not measured here/)).toBeTruthy();
    expect(screen.getByText(/potentially billed input tokens/)).toBeTruthy();
    expect(screen.getByText(/Use \/new for a snapshot-free session/)).toBeTruthy();
    view.unmount(); render(<ImportedHistory />);
    await screen.findByText(/Retained imported history is present/);
    expect(request).toHaveBeenCalledTimes(2);
  });
  it("does not merge history with a current conversation and shows known source age without claiming latest", async () => {
    presentation.message("user", "Current task only");
    const dto = present(); dto.history.sourceUpdatedAt = "2026-11-24T12:00:00.000Z";
    dto.history.displayAdjusted = false;
    request.mockResolvedValue(reply(dto)); render(<ImportedHistory />);
    await screen.findByText("2026-11-24T12:00:00.000Z");
    expect(screen.getByText(/No display adjustment reported/)).toBeTruthy();
    expect(screen.getByText(/not the latest source/)).toBeTruthy();
    expect(presentation.messages.get().map((m) => m.text)).toEqual(["Current task only"]);
  });
  it("confirms absence only from the explicit owned-read DTO", async () => {
    request.mockResolvedValue(reply(absent)); render(<ImportedHistory />);
    await screen.findByText(/No imported historical context in this saved session at this read/);
    expect(screen.queryByLabelText("Literal imported history")).toBeNull();
  });
  it.each(["missing", "wrong-target", "invalid", "oversize", "failed", "throw"])("keeps %s unknown, never absence, and supports safe read retry", async (kind) => {
    const dto = present();
    if (kind === "wrong-target") dto.targetId = other;
    if (kind === "invalid") dto.history.capturedAt = "invalid";
    if (kind === "oversize") dto.history.text = "x".repeat(16001);
    request.mockResolvedValue(kind === "failed" ? { ok: false, error: { message: "PRIVATE ERROR" } } : reply(kind === "missing" ? undefined : dto));
    if (kind === "throw") request.mockRejectedValue(new Error("PRIVATE ERROR"));
    const view = render(<ImportedHistory />);
    await screen.findByRole("button", { name: "Retry imported context read" });
    expect(screen.getByText(/does not mean it was removed/)).toBeTruthy();
    expect(screen.queryByLabelText("Literal imported history")).toBeNull();
    expect(view.container.textContent).not.toContain("PRIVATE ERROR");
    expect(screen.queryByText(/No imported historical context in this saved session/)).toBeNull();
    request.mockResolvedValue(reply(absent)); fireEvent.click(screen.getByRole("button", { name: "Retry imported context read" }));
    await screen.findByText(/No imported historical context in this saved session/);
    expect(request.mock.calls.every(([command]) => command.type === "session_transcript")).toBe(true);
  });
  it("separates loading, busy/deferred and read failure and immediately drops a previous body on refresh", async () => {
    presentation.status({ busy: true, stopped: false }); render(<ImportedHistory />);
    await screen.findByText(/inspection deferred/); expect(request).not.toHaveBeenCalled();
    act(() => presentation.status({ busy: false, stopped: false }));
    await screen.findByLabelText("Literal imported history");
    let finish!: (v: unknown) => void;
    request.mockImplementation(() => new Promise((resolve) => { finish = resolve; }));
    fireEvent.click(screen.getByRole("button", { name: "Refresh imported context" }));
    expect(screen.queryByLabelText("Literal imported history")).toBeNull();
    expect(screen.getByText(/Loading imported context status/)).toBeTruthy();
    await flush(); await act(async () => finish({ ok: false }));
    expect(screen.queryByText(text)).toBeNull();
    expect(screen.getByText(/imported context may still be sent/)).toBeTruthy();
  });
  it.each(["success", "failure"])("latest explicit refresh wins over a late older %s reply", async (outcome) => {
    const replies: ((value: unknown) => void)[] = [];
    request.mockImplementation(() => new Promise((resolve) => replies.push(resolve)));
    render(<ImportedHistory />); await flush();
    fireEvent.click(screen.getByRole("button", { name: "Refresh imported context" })); await flush();
    await act(async () => replies[1]!(reply(present("NEW BODY"))));
    await act(async () => replies[0]!(outcome === "success" ? reply(present("OLD BODY")) : { ok: false }));
    expect(screen.getByLabelText("Literal imported history").textContent).toBe("NEW BODY");
    expect(screen.queryByText("OLD BODY")).toBeNull();
  });
  const transitions = {
    "same UUID attachment": () => presentation.attachSession(target),
    "detach/reattach": () => { presentation.currentSession.set(null); presentation.attachSession(target); },
    "switch away/back": () => { presentation.attachSession(other); presentation.attachSession(target); },
    "display reset": () => presentation.reset(),
    "pane away/back": () => { presentation.showPane("files"); presentation.showPane(null); },
    "profile away/back": () => { presentation.profileList({ current: "beta", names: ["alpha", "beta"] }); presentation.profileList({ current: "alpha", names: ["alpha", "beta"] }); },
    "navigation": () => { window.dispatchEvent(new Event("hashchange")); },
    "busy/idle": () => { presentation.status({ busy: true, stopped: false }); presentation.status({ busy: false, stopped: false }); },
  };
  it.each(Object.entries(transitions))("invalidates delivered and pending private bodies synchronously across %s", async (_name, transition) => {
    const replies: ((value: unknown) => void)[] = [];
    render(<ImportedHistory />); await screen.findByLabelText("Literal imported history");
    request.mockImplementation(() => new Promise((resolve) => replies.push(resolve)));
    act(transition);
    expect(screen.queryByLabelText("Literal imported history")).toBeNull(); await flush();
    // Resolve in the same batch as another lifecycle change: effect-only guards are too late.
    await act(async () => { transition(); replies[0]!(reply(present("STALE BODY"))); });
    expect(screen.queryByText("STALE BODY")).toBeNull();
    await act(async () => replies.at(-1)!(reply(present("CURRENT BODY"))));
    expect(screen.getByLabelText("Literal imported history").textContent).toBe("CURRENT BODY");
  });
  it.each(["disconnect", "pagehide", "unmount", "preferences"])("drops pending content on %s without an implicit write or run", async (boundary) => {
    let finish!: (value: unknown) => void;
    request.mockImplementation(() => new Promise((resolve) => { finish = resolve; }));
    const view = render(<ImportedHistory />); await flush();
    await act(async () => {
      if (boundary === "disconnect") presentation.status({ busy: false, stopped: true });
      else if (boundary === "pagehide") window.dispatchEvent(new Event("pagehide"));
      else if (boundary === "unmount") view.unmount();
      else { window.history.replaceState(null, "", "/#/preferences"); window.dispatchEvent(new Event("hashchange")); }
      finish(reply(present("PRIVATE LATE BODY")));
    });
    expect(screen.queryByText("PRIVATE LATE BODY")).toBeNull();
    expect(request).toHaveBeenCalledTimes(1);
    expect(presentation.messages.get()).toEqual([]);
  });
  it("clear/reset retains the history notice after reread; a new target needs its own confirmed absence", async () => {
    render(<ImportedHistory />); await screen.findByLabelText("Literal imported history");
    act(() => presentation.reset()); await screen.findByLabelText("Literal imported history");
    expect(screen.getByText(/ordinary messages\/continuation retains imported history, including after restart/)).toBeTruthy();
    request.mockResolvedValue(reply({ ...absent, targetId: other }));
    act(() => presentation.attachSession(other));
    await screen.findByText(/No imported historical context in this saved session/);
    expect(screen.queryByLabelText("Literal imported history")).toBeNull();
    expect(request.mock.calls.at(-1)).toEqual([{ type: "session_transcript", sessionId: other }]);
  });
  it("keeps the existing context metadata functional beside the private history reader", async () => {
    request.mockResolvedValue({ ok: true, value: { skills: [{ scope: "PROJECT", id: "review" }], plan: { tasks: [] }, messages: [], snapshotDisplay: present() } });
    render(<SessionDetails context />);
    await screen.findByText("PROJECT · review");
    await screen.findByLabelText("Literal imported history");
    expect(screen.getAllByLabelText("Imported historical context")).toHaveLength(1);
    expect(request.mock.calls.every(([command]) => command.type === "session_transcript")).toBe(true);
  });
});

it("actual renderer attachment/reset and pagehide publish lifecycle invalidation into the real presentation", async () => {
  const view = createPresentation();
  const nodes = new Map<string, any>();
  const element = (id: string): any => {
    if (!nodes.has(id)) nodes.set(id, { value: "", textContent: "", children: [], dataset: {}, hidden: true,
      setAttribute() {}, removeAttribute() {}, append(n: any) { this.children.push(n); },
      replaceChildren(...items: any[]) { this.children = items; }, focus() {}, get childElementCount() { return this.children.length; } });
    return nodes.get(id);
  };
  const listeners = new Map<string, () => void>();
  const context = vm.createContext({ document: { getElementById: element, createElement: () => element(`generated-${nodes.size}`) },
    window: { dragonsWorkspace: controllerScreen(element).screen, dragonsPresentation: view, addEventListener(name: string, fn: () => void) { listeners.set(name, fn); }, dispatchEvent() {},
      dragons: { events: () => new Promise(() => {}), request: () => new Promise(() => {}) } },
    setTimeout, Error, Promise, TextEncoder, Event });
  vm.runInContext(await readFile("desktop/renderer.js", "utf8"), context);
  // Controller attachment publishes synchronously before awaiting refresh; pending host calls are inert.
  vm.runInContext(`void useSession({id:'${target}',provider:'fixture',model:'fixture'})`, context);
  const first = view.sessionLifecycle.get(); expect(first).toBeGreaterThan(0);
  vm.runInContext(`void useSession({id:'${target}',provider:'fixture',model:'fixture'})`, context);
  expect(view.sessionLifecycle.get()).toBeGreaterThan(first);
  expect(view.currentSession.get()).toBe(target);
  const second = view.sessionLifecycle.get(); listeners.get("pagehide")!();
  expect(view.sessionLifecycle.get()).toBeGreaterThan(second);
  expect(view.activity.get().stopped).toBe(true);
});
