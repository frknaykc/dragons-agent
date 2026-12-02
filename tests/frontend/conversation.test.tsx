import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, within, waitFor } from "@testing-library/react";
import { EmptyConversation, ComposerShortcuts, ComposerWorkspace } from "../../desktop/src/ConversationChrome.js";
import { Chat } from "../../desktop/src/Chat.js";
import { PromptInput, Confirmation } from "../../desktop/src/components/ai-elements/composer.js";
import { workspaceView, workspaceOptions } from "../../desktop/src/workspace-view.js";
import { WorkspaceOptions } from "../../desktop/src/WorkspaceCollections.js";
import { NativeSelect } from "../../desktop/src/components/ui/native-select.js";
import { controllerScreen } from "../fixtures/controller-screen.js";
import { SidebarSessions } from "../../desktop/src/SidebarSessions.js";
import { presentation } from "../../desktop/src/presentation.js";
import { ProviderConnectionEffects, invalidateConnections, connectionSnapshot } from "../../desktop/src/provider-connections.js";

beforeEach(() => {
  presentation.status({ busy: false, stopped: false });
  presentation.sessions.set([]);
  presentation.sessionsState.set("ready"); presentation.attachSession("00000000-0000-0000-0000-000000000000");
});
afterEach(() => { cleanup(); document.querySelectorAll('[data-model-controller-test]').forEach((node) => node.remove()); });

// Execute the complete production controller with real DOM nodes and a fake host.
// The lazy fixture only supplies unrelated pane markup, not controller behavior.
const modelRenderer = readFileSync("desktop/renderer.js", "utf8");
type ModelCommand = { type: string; provider?: string; model?: string; refresh?: string; content?: string };
const modelSnapshot = (provider = "codex", source = "live", id = "account-model") => ({ provider, source, models: [{ id, label: "Account model", reasoningLevels: ["low", "high"] }] });
async function modelController(discover: (command: ModelCommand) => unknown = () => modelSnapshot(), connectionHost?: (command: ModelCommand) => unknown, mountControls = false) {
  const fixture = document.createElement("div"); fixture.dataset.modelControllerTest = "true"; document.body.append(fixture);
  workspaceOptions.set({});
  render(<>
    <NativeSelect id="provider"><WorkspaceOptions field="provider" /></NativeSelect>
    <NativeSelect id="reasoning"><WorkspaceOptions field="reasoning" /></NativeSelect>
    {mountControls && <><PromptInput workspace={null} shortcuts={null} /><Confirmation /></>}
  </>, { container: fixture });
  const tags: Record<string, string> = { provider: "select", model: "input", prompt: "textarea", reasoning: "select", composer: "form", "model-refresh": "button", create: "button", send: "button", resume: "button", "resume-id": "input" };
  const node = (id: string): HTMLElement => {
    let element = fixture.querySelector<HTMLElement>(`[id="${id}"]`);
    if (!element) { element = document.createElement(tags[id] ?? "div"); element.id = id; fixture.append(element); }
    return element;
  };
  const provider = node("provider") as HTMLSelectElement;
  const view = controllerScreen(node);
  const request = vi.fn(async (command: ModelCommand) => {
    let value: unknown = [];
    if (command.type === "providers") value = ["codex", "other"].map((id) => ({ id, label: id, defaultModel: `${id}-default`, modelCatalogue: [`${id}-catalogue`], credentialRequirement: "oauth" }));
    if (command.type === "provider_connections") value = { providers: ["codex", "other"].map((id) => ({ id, connected: true })) };
    if (command.type === "settings_read") value = { defaults: { provider: "codex", model: "saved-custom" } };
    if (command.type === "settings_models") value = await discover(command);
    if (command.type === "create") value = { id: "new-session", provider: command.provider, model: command.model };
    if (mountControls && command.type === "send") value = { sessionId: "new-session", runId: "fixture-run" };
    if (command.type === "status") value = { session: { id: "new-session" } };
    if (command.type === "slash") value = { kind: "text", text: "Authoritative host status" };
    if (connectionHost && ["provider_connections", "slash"].includes(command.type)) value = await connectionHost(command);
    return { ok: true, value };
  });
  const lifecycle = new EventTarget();
  const controller = new Function("window", "document", `${modelRenderer}\nreturn { receive, useSession, current: () => session };`)(
    { dragonsPresentation: view.chat, dragonsWorkspace: { ...view.screen, options: workspaceView.options, suggestions: workspaceView.suggestions }, dragons: { request, events: () => new Promise(() => {}) }, addEventListener: lifecycle.addEventListener.bind(lifecycle), dispatchEvent: lifecycle.dispatchEvent.bind(lifecycle) },
    { getElementById: node, createElement: document.createElement.bind(document) },
  ) as { receive: (event: unknown) => void; useSession: (value: unknown) => Promise<void>; current: () => unknown };
  const settle = async () => { for (let i = 0; i < 25; i++) await Promise.resolve(); };
  await settle();
  return { ...controller, lifecycle, node, request, settle, provider, model: node("model") as HTMLInputElement, prompt: node("prompt") as HTMLTextAreaElement,
    options: () => workspaceOptions.get().model?.map(option => option.value) ?? [],
    select: async (id: string) => { provider.value = id; fireEvent.change(provider); await settle(); },
  };
}

describe("Account-scoped conversation model selection", () => {
  it.each(["allow", "deny"] as const)("binds %s and every following gesture to one displayed approval", async first => {
    const f = await modelController(undefined, undefined, true);
    const session = { id: "session-A", provider: "codex", model: "fixture-model" };
    const scope = { sessionId: session.id, runId: "fixture-run" };
    const show = (approvalId: string) => f.receive({ type: "approval_requested", ...scope, approvalId, operation: "WRITE", toolName: `fixture_${approvalId}` });
    const decisions = () => f.request.mock.calls.map(([cmd]) => cmd).filter(cmd => cmd.type === "approve");
    const pointer = (button: HTMLElement, detail: number) => {
      fireEvent.pointerDown(button, { button: 0 }); fireEvent.pointerUp(button, { button: 0 });
      fireEvent.click(button, { detail, clientX: 42, clientY: 75 });
    };
    await f.useSession(session); f.receive({ type: "run_started", ...scope }); show("A");
    const old = f.node(first), handler = old.onclick!;
    pointer(old, 1); show("B");
    const current = f.node(first), second = first === "allow" ? "deny" : "allow";
    fireEvent.click(old); handler.call(current, new MouseEvent("click") as PointerEvent);
    expect(decisions()).toEqual([{ type: "approve", ...scope, approvalId: "A", decision: first === "allow" ? "allow_once" : "deny" }]);
    expect(current).not.toBe(old); expect(old.isConnected).toBe(false);
    // A replacement target can receive a reset click count at A's screen position.
    pointer(current, 1); pointer(current, 2);
    expect(fireEvent.keyDown(current, { key: "Enter", repeat: true })).toBe(false);
    expect(fireEvent.keyDown(current, { key: " ", repeat: true })).toBe(false);
    expect(fireEvent.keyUp(current, { key: " " })).toBe(false);
    expect(f.node("approval").hidden).toBe(false); expect(decisions()).toHaveLength(1);
    // A new single activation at the same coordinates still works in either direction.
    pointer(f.node(second), 1); fireEvent.click(f.node(second));
    expect(decisions()).toHaveLength(2); expect(decisions()[1]).toEqual({ type: "approve", ...scope, approvalId: "B", decision: second === "allow" ? "allow_once" : "deny" });
    show("B"); expect(f.node("approval").hidden).toBe(true);
    show("C"); const previousSession = f.node(first); await f.useSession(session);
    f.receive({ type: "run_started", ...scope }); show("new-session-request"); fireEvent.click(previousSession);
    expect(decisions()).toHaveLength(2); fireEvent.click(f.node(first)); expect(decisions()).toHaveLength(3);
  });

  it("keeps submit, cancel and a single scoped approval with the bound renderer controls", async () => {
    const f = await modelController(undefined, undefined, true);
    await f.useSession({ id: "new-session", provider: "codex", model: "fixture-model" });
    f.prompt.value = "explicit request"; fireEvent.input(f.prompt); fireEvent.submit(f.node("composer")); await f.settle();
    const commands = (type: string) => f.request.mock.calls.map(([c]) => c).filter(c => c.type === type);
    expect(commands("send")).toHaveLength(1); expect(commands("send")[0]).toMatchObject({ content: "explicit request", sessionId: "new-session" });
    const scope = { sessionId: "new-session", runId: "fixture-run" };
    f.receive({ type: "run_started", ...scope });
    const pending = { type: "approval_requested", ...scope, operation: "WRITE", toolName: "fixture_write", approvalId: "approval-1" };
    f.receive(pending); expect(f.node("approval").hidden).toBe(false); expect(f.node("approval-label").textContent).toBe("WRITE: fixture_write");
    const allow = f.node("allow"); fireEvent.click(allow); fireEvent.click(allow); expect(f.node("approval").hidden).toBe(true);
    f.receive({ ...pending, approvalId: "approval-2" }); fireEvent.click(f.node("deny"));
    expect(commands("approve")).toEqual([{ type: "approve", ...scope, approvalId: "approval-1", decision: "allow_once" }, { type: "approve", ...scope, approvalId: "approval-2", decision: "deny" }]);
    fireEvent.click(f.node("cancel")); expect(commands("cancel")).toEqual([{ type: "cancel", runId: "fixture-run" }]);
    f.receive({ ...pending, approvalId: "old" }); await f.useSession({ id: "other-session", provider: "codex", model: "fixture-model" });
    fireEvent.click(allow); expect(commands("approve")).toHaveLength(2); expect(f.node("approval").hidden).toBe(true);
  });

  it("composer login completion refreshes connected choices and models without an account dialog", async () => {
    vi.useFakeTimers();
    let pending = false;
    let connected = false;
    const f = await modelController(() => modelSnapshot(), (command) => {
      if (command.type === "slash") { pending = true; return { kind: "text", text: "Complete verification." }; }
      return { revision: "a".repeat(64), localEndpoint: "", providers: [{ id: "codex", label: "Account", kind: "account", connected, loginPending: pending }] };
    });
    const forwardAccount = () => window.dispatchEvent(new Event("dragons:account-changed"));
    const forwardRefresh = () => window.dispatchEvent(new Event("dragons:connections-changed"));
    const forwardSnapshot = (event: Event) => f.lifecycle.dispatchEvent(new CustomEvent("dragons:connections-updated", { detail: (event as CustomEvent).detail }));
    f.lifecycle.addEventListener("dragons:account-changed", forwardAccount);
    f.lifecycle.addEventListener("dragons:connections-changed", forwardRefresh);
    window.addEventListener("dragons:connections-updated", forwardSnapshot);
    Object.defineProperty(window, "dragons", { configurable: true, value: { request: f.request } });
    invalidateConnections();
    const effects = render(<ProviderConnectionEffects />);
    try {
      await act(async () => { await f.settle(); });
      f.prompt.value = "/login chatgpt";
      await act(async () => { fireEvent.submit(f.node("composer")); await f.settle(); });
      expect(connectionSnapshot.get()?.providers[0]).toMatchObject({ connected: false, loginPending: true });
      expect(Array.from(f.provider.options).some((option) => option.value === "codex" && !option.disabled)).toBe(false);
      f.prompt.value = "unsent draft";
      connected = true; pending = false;
      await act(async () => { await vi.advanceTimersByTimeAsync(2500); await f.settle(); });
      expect(connectionSnapshot.get()?.providers[0]).toMatchObject({ connected: true, loginPending: false });
      expect(Array.from(f.provider.options).some((option) => option.value === "codex" && !option.disabled)).toBe(true);
      expect(f.options()).toEqual(["account-model"]);
      expect(f.prompt.value).toBe("unsent draft");
      const reads = f.request.mock.calls.filter(([command]) => command.type === "provider_connections").length;
      await act(async () => { await vi.advanceTimersByTimeAsync(10000); });
      expect(f.request.mock.calls.filter(([command]) => command.type === "provider_connections")).toHaveLength(reads);
    } finally {
      effects.unmount();
      f.lifecycle.removeEventListener("dragons:account-changed", forwardAccount);
      f.lifecycle.removeEventListener("dragons:connections-changed", forwardRefresh);
      window.removeEventListener("dragons:connections-updated", forwardSnapshot);
      vi.useRealTimers();
    }
  });

  it("loads account choices, preserves drafts, refreshes explicitly and creates with the chosen ID", async () => {
    const f = await modelController();
    expect(f.request).toHaveBeenCalledWith({ type: "settings_models", provider: "codex" });
    expect(f.options()).toEqual(["account-model"]);
    expect(f.model.value).toBe("saved-custom");
    f.prompt.value = "keep my draft";
    fireEvent.input(f.model, { target: { value: "account-model" } });
    fireEvent.click(f.node("model-refresh")); await f.settle();
    expect(f.request).toHaveBeenCalledWith({ type: "settings_models", provider: "codex", refresh: "true" });
    expect(f.prompt.value).toBe("keep my draft"); expect(f.model.value).toBe("account-model");
    fireEvent.click(f.node("create")); await f.settle();
    expect(f.request.mock.calls.some(([command]) => command.type === "create")).toBe(false);
    f.prompt.value = ""; fireEvent.click(f.node("create")); await f.settle();
    expect(f.request).toHaveBeenCalledWith({ type: "create", provider: "codex", model: "account-model" });
    expect(f.current()).toEqual({ id: "new-session", provider: "codex", model: "account-model" });
  });

  it("labels stale/catalogue/empty results honestly and keeps custom IDs without adding them as account choices", async () => {
    let result: unknown = modelSnapshot("codex", "stale");
    const f = await modelController(() => result);
    expect(f.node("model-status").textContent).toMatch(/stale/i);
    expect(f.node("model-status").textContent).toMatch(/not guaranteed/i);
    result = modelSnapshot("codex", "catalogue", "catalogue-only");
    fireEvent.click(f.node("model-refresh")); await f.settle();
    expect(f.node("model-status").textContent).toMatch(/catalogue/i);
    expect(f.options()).toEqual(["catalogue-only"]);
    result = { provider: "codex", source: "live", models: [] };
    fireEvent.click(f.node("model-refresh")); await f.settle();
    expect(f.options()).toEqual([]); expect(f.node("model-status").textContent).toMatch(/0 models/);
    expect(f.model.value).toBe("saved-custom");
  });

  it("ignores late provider responses and restores each provider's model draft", async () => {
    let resolve!: (value: unknown) => void;
    const f = await modelController((command) => command.provider === "codex" ? new Promise((done) => { resolve = done; }) : modelSnapshot("other", "cache", "other-account"));
    fireEvent.input(f.model, { target: { value: "codex-custom" } });
    await f.select("other");
    expect(f.options()).toEqual(["other-account"]);
    resolve(modelSnapshot()); await f.settle();
    expect(f.options()).toEqual(["other-account"]); expect(f.provider.value).toBe("other");
    await f.select("codex"); expect(f.model.value).toBe("codex-custom");
    resolve(modelSnapshot()); await f.settle(); expect(f.options()).toEqual(["account-model"]);
    expect(f.request.mock.calls.filter(([command]) => command.type === "settings_models").every(([command]) => command.refresh === undefined)).toBe(true);
  });

  it("rejects mismatched or malformed replies and safely falls back after request failures", async () => {
    let result: unknown = modelSnapshot();
    const f = await modelController(() => { if (result instanceof Error) throw result; return result; });
    for (const invalid of [modelSnapshot("other"), { ...modelSnapshot(), models: [{ id: "bad\nmodel", label: "bad", reasoningLevels: [] }] }, new Error("Unavailable")]) {
      result = invalid; fireEvent.click(f.node("model-refresh")); await f.settle();
      expect(f.options()).toContain("codex-catalogue"); expect(f.options()).not.toContain("account-model");
      expect(f.node("model-status").textContent).toMatch(/unavailable/i);
      expect(f.model.value).toBe("saved-custom");
      expect((f.node("model-refresh") as HTMLButtonElement).disabled).toBe(false);
    }
  });

  it("clears account metadata and late replies on auth events without losing custom models or the prompt", async () => {
    let resolve!: (value: unknown) => void;
    const f = await modelController((command) => command.refresh ? new Promise((done) => { resolve = done; }) : modelSnapshot());
    fireEvent.input(f.model, { target: { value: "custom-kept" } }); f.prompt.value = "kept draft";
    fireEvent.click(f.node("model-refresh")); await f.settle();
    f.lifecycle.dispatchEvent(new Event("dragons:account-changed"));
    expect(f.options()).not.toContain("account-model");
    resolve(modelSnapshot("codex", "live", "old-account")); await f.settle();
    expect(f.options()).not.toContain("old-account");
    expect(f.model.value).toBe("custom-kept"); expect(f.prompt.value).toBe("kept draft");
    expect(f.node("model-status").textContent).toMatch(/Account changed/);
    expect((f.node("model-refresh") as HTMLButtonElement).disabled).toBe(true);
    f.lifecycle.dispatchEvent(new CustomEvent("dragons:connections-updated", { detail: { providers: [{ id: "codex", connected: true }] } }));
    await f.settle();
    expect((f.node("model-refresh") as HTMLButtonElement).disabled).toBe(false);
    expect(f.node("reasoning").childElementCount).toBe(0);
  });

  it("invalidates model metadata before and after controller login/logout slash commands", async () => {
    const f = await modelController(); const changes = vi.fn();
    f.lifecycle.addEventListener("dragons:account-changed", changes);
    for (const content of ["/login chatgpt", "/logout chatgpt"]) {
      f.prompt.value = content;
      fireEvent.submit(f.node("composer")); await f.settle();
      expect(f.request).toHaveBeenCalledWith({ type: "slash", content });
      expect(f.options()).not.toContain("account-model");
    }
    expect(changes).toHaveBeenCalledTimes(4);
  });

  it("uses attached-model account reasoning, not the draft provider, and leaves authoritative apply to the host", async () => {
    let stale = false;
    const f = await modelController((command) => modelSnapshot(command.provider, stale ? "stale" : "live"));
    await f.useSession({ id: "attached", provider: "codex", model: "account-model" });
    await f.select("other");
    const efforts = () => Array.from(f.node("reasoning").children, (option) => (option as HTMLOptionElement).value);
    expect(efforts()).toEqual(["", "default", "low", "high"]);
    const reasoning = f.node("reasoning") as HTMLSelectElement;
    reasoning.value = "high"; fireEvent.change(reasoning); fireEvent.click(f.node("apply-reasoning")); await f.settle();
    expect(f.request).toHaveBeenCalledWith({ type: "slash", content: "/reasoning high" });
    expect(f.request.mock.calls.filter(([command]) => command.type === "settings_models").at(-1)?.[0].provider).toBe("codex");
    expect(f.current()).toEqual({ id: "attached", provider: "codex", model: "account-model" });
    expect(f.request).not.toHaveBeenCalledWith(expect.objectContaining({ type: "choices", content: "/reasoning " }));
    stale = true; fireEvent.click(f.node("refresh")); await f.settle();
    expect(efforts()).toEqual(["", "default"]);
    expect(f.node("reasoning-status").textContent).toMatch(/Stale/);
  });

  it("ignores attached-model reasoning metadata arriving after an account change", async () => {
    let resolve!: (value: unknown) => void; let pending = false;
    const f = await modelController(() => pending ? new Promise((done) => { resolve = done; }) : modelSnapshot());
    await f.useSession({ id: "attached", provider: "codex", model: "account-model" });
    pending = true; fireEvent.click(f.node("refresh")); await f.settle();
    f.lifecycle.dispatchEvent(new Event("dragons:account-changed"));
    resolve(modelSnapshot()); await f.settle();
    expect(f.node("reasoning").childElementCount).toBe(0);
    expect(f.node("reasoning-status").textContent).toMatch(/Account changed/);
    pending = false; fireEvent.click(f.node("refresh")); await f.settle();
    let applyReply!: (value: { ok: boolean; value: unknown }) => void;
    f.request.mockImplementationOnce(() => new Promise((done) => { applyReply = done; }));
    (f.node("reasoning") as HTMLSelectElement).value = "high";
    fireEvent.change(f.node("reasoning")); fireEvent.click(f.node("apply-reasoning"));
    f.lifecycle.dispatchEvent(new Event("dragons:account-changed"));
    applyReply({ ok: true, value: { kind: "text", text: "Old account effort saved" } }); await f.settle();
    expect(f.node("reasoning-status").textContent).toMatch(/Account changed/);
    expect(f.node("reasoning").childElementCount).toBe(0);
  });

  it("keeps a rejected submission draft without overwriting newer text or another session", async () => {
    for (const transition of ["none", "typed", "session"]) {
      const f = await modelController();
      await f.useSession({ id: "attached", provider: "codex", model: "account-model" });
      let reject!: (reason: Error) => void;
      f.request.mockImplementationOnce(() => new Promise((_done, fail) => { reject = fail; }));
      f.prompt.value = "important unsent draft";
      fireEvent.submit(f.node("composer"));
      if (transition === "typed") f.prompt.value = "newer draft";
      if (transition === "session") await f.useSession({ id: "replacement", provider: "codex", model: "account-model" });
      reject(new Error("Another operation is pending.")); await f.settle();
      expect(f.prompt.value).toBe(transition === "none" ? "important unsent draft" : transition === "typed" ? "newer draft" : "");
      fixtureCleanup(f.node("model"));
    }
  });

  it.each(["metadata", "status"])("discards late reasoning %s across run start and completion", async (phase) => {
    let resolve!: (value: unknown) => void; let pending = false;
    const f = await modelController(() => pending ? new Promise((done) => { resolve = done; }) : modelSnapshot());
    await f.useSession({ id: "attached", provider: "codex", model: "account-model" });
    if (phase === "metadata") pending = true;
    else {
      const original = f.request.getMockImplementation()!;
      f.request.mockImplementation((command) => command.type === "slash" && command.content === "/reasoning"
        ? new Promise((done) => { resolve = done as (value: unknown) => void; }) : original(command));
    }
    fireEvent.click(f.node("refresh")); await f.settle();
    f.receive({ type: "run_started", sessionId: "attached", runId: "run-one" });
    f.receive({ type: "run_completed", sessionId: "attached", runId: "run-one", result: { finalText: "done" } });
    resolve(phase === "metadata" ? modelSnapshot() : { ok: true, value: { kind: "text", text: "OLD EFFORT" } });
    await f.settle();
    expect(f.node("reasoning").childElementCount).toBe(0);
    expect(f.node("reasoning-status").textContent).not.toContain("OLD EFFORT");
  });

  it("discards in-flight replies on session changes, run start and disconnect; busy/stopped controls do not issue requests", async () => {
    for (const transition of ["session", "run", "disconnect"]) {
      let resolve!: (value: unknown) => void;
      let pending = false;
      const f = await modelController((command) => pending && command.refresh === "true" ? new Promise((done) => { resolve = done; }) : modelSnapshot(command.provider));
      await f.useSession({ id: "attached", provider: "codex", model: "attached-model" });
      pending = true; fireEvent.click(f.node("model-refresh")); await f.settle();
      f.prompt.value = "preserved draft";
      if (transition === "session") await f.useSession({ id: "replacement", provider: "other", model: "replacement-model" });
      if (transition === "run") f.receive({ type: "run_started", sessionId: "attached", runId: "run-one" });
      if (transition === "disconnect") f.receive({ type: "client_disconnected" });
      const before = f.request.mock.calls.length;
      if (transition !== "session") {
        expect((f.node("model-refresh") as HTMLButtonElement).disabled).toBe(true);
        // Direct handler invocation also has to fail closed, not just the button.
        f.node("model-refresh").onclick?.(new MouseEvent("click") as PointerEvent);
        expect(f.request.mock.calls.length).toBe(before); expect(f.prompt.value).toBe("preserved draft");
      }
      resolve(modelSnapshot("codex", "live", "late-model")); await f.settle();
      expect(f.options()).not.toContain("late-model");
      fixtureCleanup(f.node("model"));
    }
  });
});
function fixtureCleanup(node: HTMLElement) { node.closest('[data-model-controller-test]')?.remove(); }

describe("Conversation entry points", () => {
  it("shows the wordmark only on an empty transcript, without starters or saved sessions in chat", async () => {
    presentation.currentSession.set(null);
    render(<Chat />);
    const chat = within(screen.getByRole("log", { name: "Conversation" }));
    const brand = chat.getByRole("heading", { name: "Dragons Agent" });
    expect(brand.querySelector("img")?.getAttribute("alt")).toBe("");
    expect(chat.queryByText("What would you like to build?")).toBeNull();
    for (const name of ["Build something", "Explore a codebase", "Research a topic", "Automate a task", "View all saved sessions"]) {
      expect(chat.queryByRole("button", { name })).toBeNull();
    }
    expect(chat.queryByRole("region", { name: "Recent sessions" })).toBeNull();
    act(() => presentation.attachSession("attached"));
    expect(chat.getByRole("heading", { name: "Dragons Agent" })).toBeTruthy();
    act(() => presentation.message("user", "First actual turn"));
    expect(await chat.findByText("First actual turn", { selector: "p" })).toBeTruthy();
    expect(chat.queryByRole("heading", { name: "Dragons Agent" })).toBeNull();
  });

  it("leaves the controller draft untouched and saved session access in the sidebar", async () => {
    const f = await modelController();
    const saved = { id: "00000000-0000-0000-0000-000000000001", provider: "fixture", title: "Fixture conversation", updatedAt: "2026-11-01T12:00:00.000Z" };
    presentation.currentSession.set(null);
    presentation.sessionList([saved]);
    f.prompt.value = "Keep this draft";
    f.node("resume-id");
    const files = vi.fn();
    window.addEventListener("dragons:navigate-pane", files, { once: true });
    render(<><EmptyConversation /><SidebarSessions /><ComposerWorkspace /></>);
    expect(screen.getAllByText(saved.title)).toHaveLength(1);
    expect(screen.queryByRole("button", { name: `Continue session ${saved.id}` })).toBeNull();
    fireEvent.click(screen.getByRole("heading", { name: "Dragons Agent" }));
    fireEvent.click(screen.getByRole("button", { name: "Browse launch workspace" }));
    expect(files).toHaveBeenCalledTimes(1);
    const resume = screen.getByRole("button", { name: `Resume session ${saved.id}` });
    fireEvent.click(resume);
    expect(screen.getByText("Send or clear your draft before changing sessions.")).toBeTruthy();
    expect(f.prompt.value).toBe("Keep this draft");
    for (const type of ["create", "resume", "send"]) expect(f.request).not.toHaveBeenCalledWith(expect.objectContaining({ type }));
    f.prompt.value = "";
    f.request.mockResolvedValueOnce({ ok: true, value: { ...saved, model: "fixture" } });
    fireEvent.click(resume);
    expect(f.request).toHaveBeenCalledWith(expect.objectContaining({ type: "resume", sessionId: saved.id }));
    await f.settle();
  });
  it("opens slash completion through the existing input event without sending", () => {
    const input = vi.fn();
    render(<><ComposerShortcuts /><textarea id="prompt" onInput={input} /></>);
    fireEvent.click(screen.getByRole("button", { name: "Slash commands" }));
    expect((document.getElementById("prompt") as HTMLTextAreaElement).value).toBe("/");
    expect(input).toHaveBeenCalledTimes(1);
  });
  it("dismisses composer menus outside, on Escape, and when execution starts without resetting policy", async () => {
    render(<><ComposerShortcuts /><textarea id="prompt" defaultValue="preserved draft" /></>);
    const policy = document.querySelector<HTMLButtonElement>(".composer-policy")!;
    const add = document.querySelector<HTMLButtonElement>(".composer-add")!;
    fireEvent.click(policy);
    fireEvent.change(screen.getByLabelText("Tools"), { target: { value: "read" } });
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
    fireEvent.pointerDown(document.getElementById("prompt")!);
    fireEvent.click(document.getElementById("prompt")!);
    await waitFor(() => expect(policy.getAttribute("aria-expanded")).toBe("false"));
    fireEvent.click(add);
    fireEvent.keyDown(document, { key: "Escape" });
    expect(add.getAttribute("aria-expanded")).toBe("false");
    await waitFor(() => expect(document.activeElement).toBe(add));
    fireEvent.click(policy);
    act(() => presentation.status({ busy: true, stopped: false }));
    await waitFor(() => expect(policy.getAttribute("aria-expanded")).toBe("false"));
    expect((document.getElementById("run-tools") as HTMLSelectElement).value).toBe("read");
    expect((document.getElementById("prompt") as HTMLTextAreaElement).value).toBe("preserved draft");
  });
  it("closes the add menu when a destination is chosen", () => {
    render(<ComposerShortcuts />);
    const add = document.querySelector<HTMLButtonElement>(".composer-add")!;
    fireEvent.click(add);
    fireEvent.click(screen.getByRole("button", { name: "View available tools" }));
    expect(add.getAttribute("aria-expanded")).toBe("false");
    expect(presentation.pane.get()).toBe("extensions");
  });
  it("mounts host-gated dictation in the real composer shortcuts", async () => {
    const request = vi.fn().mockResolvedValue({ ok: true, value: { available: false, state: "idle", reason: "disabled", recordingMs: 10000, stopBehavior: "cancel-and-discard" } });
    Object.defineProperty(window, "dragons", { configurable: true, value: { request } });
    render(<ComposerShortcuts />);
    await act(async () => {});
    expect(request).toHaveBeenCalledWith({ type: "voice_status" });
    expect((screen.getByRole("button", { name: "Dictate a draft" }) as HTMLButtonElement).disabled).toBe(true);
    expect(request).not.toHaveBeenCalledWith(expect.objectContaining({ type: "voice_start" }));
    Reflect.deleteProperty(window, "dragons");
  });
});
