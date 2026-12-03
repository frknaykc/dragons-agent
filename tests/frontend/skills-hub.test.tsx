import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { SkillsPanel } from "../../desktop/src/KnowledgePanels.js";
import { presentation } from "../../desktop/src/presentation.js";
import type { DesktopCommand } from "../../dist/desktop/bridge.js";
import type { SkillHubInstalledState, SkillHubRequest } from "../../src/extension-management-contracts.js";

const session = "11111111-1111-4111-8111-111111111111";
const target = { source: "bundled" as const, id: "quick-notes", version: "1.0.0", sha256: "a".repeat(64) };
const next = { ...target, version: "1.1.0", sha256: "b".repeat(64) };
const content = "---\nname: Notes\ndescription: Notes\n---\n<script>inert</script> https://example.invalid\nComplete ending.";
let installed: SkillHubInstalledState;
let request: ReturnType<typeof vi.fn>;
let hub: (input: SkillHubRequest) => unknown;
const calls = () => request.mock.calls.flatMap(([command]) => command.type === "skills_hub" ? [JSON.parse(command.content) as SkillHubRequest] : []);
const mutations = () => calls().filter((item) => ["install", "update", "remove"].includes(item.action));
beforeEach(() => {
  presentation.status({ busy: false, stopped: false }); presentation.currentSession.set(session);
  presentation.profileList({ current: "default", names: ["default", "other"] }); presentation.showPane("skills");
  installed = { state: "not_installed" };
  hub = (input) => {
    if (input.action === "list") return { ok: true, action: "list", source: "bundled", scope: "USER", entries: [target, next].map((pin) => ({ target: pin, sourceState: "available", installed })) };
    if (input.action === "preview") return { ok: true, action: "preview", scope: "USER", target: input.version === target.version ? target : next, installed, content };
    const previous = input.expectedInstalled;
    installed = input.action === "remove" ? { state: "not_installed" } : { state: "installed_unchanged", revision: input.target };
    return { ok: true, action: input.action, scope: "USER", target: input.target, previous, current: input.action === "remove" ? null : input.target };
  };
  request = vi.fn(async (command: DesktopCommand) => {
    if (command.type === "skills_hub") return { ok: true, value: await hub(JSON.parse(command.content)) };
    if (command.type === "knowledge_list") return { ok: true, value: { items: [], truncated: false } };
    return { ok: true, value: true };
  });
  Object.defineProperty(window, "dragons", { value: { request }, configurable: true });
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });
async function openHub() {
  render(<SkillsPanel />);
  fireEvent.mouseDown(screen.getByRole("tab", { name: "Hub" }), { button: 0, ctrlKey: false });
  return screen.findByRole("button", { name: "Preview quick-notes 1.0.0" });
}
async function preview(version = "1.0.0") {
  fireEvent.click(await screen.findByRole("button", { name: `Preview quick-notes ${version}` }));
  await screen.findByText(content, { normalizer: (text) => text });
}
it("opens real Installed/Hub tabs without replacing authoring or inventing Learning", async () => {
  render(<SkillsPanel />); await screen.findByRole("button", { name: "New skill" });
  fireEvent.click(screen.getByRole("button", { name: "New skill" }));
  expect((screen.getByRole("tab", { name: "Hub" }) as HTMLButtonElement).disabled).toBe(true);
  expect((screen.getByRole("tab", { name: /Learning/ }) as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(screen.getByRole("button", { name: "Cancel editing" }));
  fireEvent.mouseDown(screen.getByRole("tab", { name: "Hub" }), { button: 0, ctrlKey: false });
  await screen.findByRole("button", { name: "Preview quick-notes 1.0.0" });
  expect(calls()).toEqual([{ action: "list", source: "bundled", scope: "USER" }]);
});
it("requires verified plaintext preview and consent, pins install and never activates", async () => {
  await openHub(); expect(mutations()).toHaveLength(0); await preview();
  expect(screen.queryByRole("link")).toBeNull(); expect(document.querySelector("script")).toBeNull();
  expect(screen.getByText(target.sha256)).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Install skill" }));
  const dialog = await screen.findByRole("dialog"); expect(mutations()).toHaveLength(0);
  expect(within(dialog).getByText(target.sha256)).toBeTruthy();
  fireEvent.click(within(dialog).getByRole("button", { name: "Confirm install" }));
  await screen.findByText(/Install committed/);
  expect(mutations()).toEqual([{ action: "install", scope: "USER", target, expectedInstalled: null, confirmed: true }]);
  expect(calls().filter((item) => item.action === "list")).toHaveLength(2);
  expect(request.mock.calls.some(([command]) => command.type === "session_skill")).toBe(false);
  fireEvent.mouseDown(screen.getByRole("tab", { name: "Installed" }), { button: 0, ctrlKey: false });
  await waitFor(() => expect(request.mock.calls.filter(([command]) => command.type === "knowledge_list")).toHaveLength(2));
});
it("pins update and remove to the full inspected installed revision", async () => {
  installed = { state: "installed_unchanged", revision: target }; await openHub(); await preview("1.1.0");
  expect(screen.getByText(target.sha256)).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Update skill" }));
  fireEvent.click(await screen.findByRole("button", { name: "Confirm update" })); await screen.findByText(/Update committed/);
  expect(mutations()[0]).toEqual({ action: "update", scope: "USER", target: next, expectedInstalled: target, confirmed: true });
  await preview("1.1.0"); fireEvent.click(screen.getByRole("button", { name: "Remove installed skill" }));
  fireEvent.click(await screen.findByRole("button", { name: "Confirm remove" })); await screen.findByText(/Remove committed/);
  expect(mutations()[1]).toEqual({ action: "remove", scope: "USER", target: next, expectedInstalled: next, confirmed: true });
});
it.each(["locally_modified", "unavailable"] as const)("never treats %s as absence", async (state) => {
  installed = state === "locally_modified" ? { state, reason: "FOREIGN_FILES" } : { state, reason: "CORRUPT_INSTALLATION" };
  await openHub(); await preview();
  expect(screen.getAllByText(new RegExp(state === "locally_modified" ? "Locally modified" : "Installation unavailable")).length).toBeGreaterThan(0);
  expect(screen.queryByRole("button", { name: "Install skill" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Update skill" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Remove installed skill" })).toBeNull();
});
it("handles outer, inner and malformed replies without leaking raw host errors; retry works", async () => {
  request.mockImplementationOnce(async () => ({ ok: true, value: { items: [], truncated: false } }));
  request.mockImplementationOnce(async () => ({ ok: false, error: { code: "BUSY", message: "private host detail" } }));
  render(<SkillsPanel />); fireEvent.mouseDown(screen.getByRole("tab", { name: "Hub" }), { button: 0, ctrlKey: false });
  expect((await screen.findByRole("alert")).textContent).toContain("BUSY"); expect(screen.queryByText(/private host detail/)).toBeNull();
  hub = () => ({ ok: false, error: { code: "SOURCE_CHANGED" } }); fireEvent.click(screen.getByRole("button", { name: "Retry" }));
  await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("SOURCE_CHANGED"));
  hub = () => ({ ok: true, action: "list", source: "bundled", scope: "USER", entries: [], extra: true });
  fireEvent.click(screen.getByRole("button", { name: "Retry" })); await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("INVALID_MESSAGE"));
  hub = () => ({ ok: true, action: "list", source: "bundled", scope: "USER", entries: [] });
  fireEvent.click(screen.getByRole("button", { name: "Retry" })); await screen.findByText(/No bundled skills/);
});
it("Escape declines consent and restores focus", async () => {
  await openHub(); await preview(); const trigger = screen.getByRole("button", { name: "Install skill" }); trigger.focus(); fireEvent.click(trigger);
  await screen.findByRole("dialog"); fireEvent.keyDown(document.activeElement!, { key: "Escape" });
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(document.activeElement).toBe(trigger); expect(mutations()).toHaveLength(0);
});
it.each(["session", "profile", "tab", "disconnect"])("discards a delayed preview after %s navigation", async (change) => {
  await openHub(); let release!: (value: unknown) => void;
  const original = hub;
  hub = (input) => input.action === "preview" ? new Promise((resolve) => { release = resolve; }) : original(input);
  fireEvent.click(screen.getByRole("button", { name: "Preview quick-notes 1.0.0" }));
  act(() => {
    if (change === "session") presentation.currentSession.set("22222222-2222-4222-8222-222222222222");
    if (change === "profile") presentation.profileList({ current: "other", names: ["default", "other"] });
    if (change === "disconnect") presentation.status({ busy: false, stopped: true });
    if (change === "tab") fireEvent.mouseDown(screen.getByRole("tab", { name: "Installed" }), { button: 0, ctrlKey: false });
  });
  await act(async () => release({ ok: true, action: "preview", scope: "USER", target, installed, content }));
  expect(screen.queryByText(content, { normalizer: (text) => text })).toBeNull(); expect(mutations()).toHaveLength(0);
});
it.each(["success", "failure", "disconnect"])("publishes committed skill changes after refresh settles: %s", async (outcome) => {
  await openHub(); await preview();
  let release!: (value: unknown) => void;
  const original = hub;
  hub = (input) => input.action === "list" ? new Promise((resolve) => { release = resolve; }) : original(input);
  const changed = vi.fn(); window.addEventListener("dragons:skills-changed", changed);
  try {
    fireEvent.click(screen.getByRole("button", { name: "Install skill" }));
    fireEvent.click(await screen.findByRole("button", { name: "Confirm install" }));
    await screen.findByText(/Install committed/);
    expect(changed).not.toHaveBeenCalled();
    if (outcome === "disconnect") act(() => presentation.status({ busy: false, stopped: true }));
    await act(async () => release(outcome === "failure" ? { ok: false, error: { code: "UNAVAILABLE" } }
      : original({ action: "list", source: "bundled", scope: "USER" })));
    expect(changed).toHaveBeenCalledTimes(outcome === "disconnect" ? 0 : 1);
    if (outcome === "failure") {
      expect(screen.getByRole("alert").textContent).toContain("UNAVAILABLE");
      expect(screen.getByText(/Install committed/)).toBeTruthy();
    }
    expect(mutations()).toHaveLength(1);
  } finally { window.removeEventListener("dragons:skills-changed", changed); }
});

it("serializes duplicate confirmation and preserves committed success if refresh fails", async () => {
  await openHub(); await preview(); let release!: (value: unknown) => void;
  hub = (input) => input.action === "list" ? { ok: false, error: { code: "UNAVAILABLE" } } : new Promise((resolve) => { release = resolve; });
  fireEvent.click(screen.getByRole("button", { name: "Install skill" })); const confirm = await screen.findByRole("button", { name: "Confirm install" });
  fireEvent.click(confirm); fireEvent.click(confirm); expect(mutations()).toHaveLength(1);
  await act(async () => release({ ok: true, action: "install", scope: "USER", target, previous: null, current: target }));
  await screen.findByText(/Install committed/); expect((await screen.findByRole("alert")).textContent).toContain("UNAVAILABLE");
  expect(mutations()).toHaveLength(1);
});
it.each(["identity", "oversize"])("rejects a %s-invalid preview without offering consent", async (variant) => {
  await openHub();
  hub = () => ({ ok: true, action: "preview", scope: "USER", target: variant === "identity" ? next : target, installed, content: variant === "oversize" ? "x".repeat(16_385) : content });
  fireEvent.click(screen.getByRole("button", { name: "Preview quick-notes 1.0.0" }));
  expect((await screen.findByRole("alert")).textContent).toContain("INVALID_MESSAGE");
  expect(screen.queryByRole("button", { name: "Install skill" })).toBeNull();
  expect(mutations()).toHaveLength(0);
});
it("blocks unavailable source previews and does not offer downgrade or mismatched removal", async () => {
  const original = hub;
  hub = (input) => input.action === "list" ? { ok: true, action: "list", source: "bundled", scope: "USER", entries: [{ target, sourceState: "unavailable", installed }] } : original(input);
  await openHub(); expect((screen.getByRole("button", { name: "Preview quick-notes 1.0.0" }) as HTMLButtonElement).disabled).toBe(true);
  installed = { state: "installed_unchanged", revision: next }; hub = original;
  fireEvent.click(screen.getByRole("button", { name: "Refresh Hub" })); await preview();
  expect(screen.queryByRole("button", { name: "Update skill" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Remove installed skill" })).toBeNull();
});
it("retries conflict by reading again, never by silently repeating the mutation", async () => {
  await openHub(); await preview(); const original = hub;
  hub = (input) => input.action === "install" ? { ok: false, error: { code: "CONFLICT" } } : original(input);
  fireEvent.click(screen.getByRole("button", { name: "Install skill" }));
  fireEvent.click(await screen.findByRole("button", { name: "Confirm install" }));
  expect((await screen.findByRole("alert")).textContent).toContain("CONFLICT");
  fireEvent.click(screen.getByRole("button", { name: "Retry" }));
  await screen.findByRole("button", { name: "Preview quick-notes 1.0.0" });
  expect(mutations()).toHaveLength(1); expect(screen.queryByRole("button", { name: "Install skill" })).toBeNull();
});
it("does not read without a session or while busy and disables confirmation on run start", async () => {
  presentation.currentSession.set(null); render(<SkillsPanel />);
  fireEvent.mouseDown(screen.getByRole("tab", { name: "Hub" }), { button: 0, ctrlKey: false });
  await screen.findByText(/Attach a saved session/); expect(calls()).toHaveLength(0);
  act(() => { presentation.status({ busy: true, stopped: false }); presentation.currentSession.set(session); });
  expect((screen.getByRole("button", { name: "Refresh Hub" }) as HTMLButtonElement).disabled).toBe(true); expect(calls()).toHaveLength(0);
  act(() => presentation.status({ busy: false, stopped: false }));
  fireEvent.click(screen.getByRole("button", { name: "Refresh Hub" })); await preview();
  fireEvent.click(screen.getByRole("button", { name: "Install skill" }));
  act(() => presentation.status({ busy: true, stopped: false }));
  expect((screen.getByRole("button", { name: "Confirm install" }) as HTMLButtonElement).disabled).toBe(true);
  expect(mutations()).toHaveLength(0);
});
it("invalidates even a same-tick session away-and-back reply and drops navigation completions", async () => {
  await openHub(); let release!: (value: unknown) => void; const original = hub;
  hub = (input) => input.action === "preview" ? new Promise((resolve) => { release = resolve; }) : original(input);
  fireEvent.click(screen.getByRole("button", { name: "Preview quick-notes 1.0.0" }));
  act(() => { presentation.currentSession.set("22222222-2222-4222-8222-222222222222"); presentation.currentSession.set(session); });
  await act(async () => release({ ok: true, action: "preview", scope: "USER", target, installed, content }));
  expect(screen.queryByText(content, { normalizer: (text) => text })).toBeNull();
  hub = original; fireEvent.click(screen.getByRole("button", { name: "Refresh Hub" })); await preview();
  hub = () => new Promise((resolve) => { release = resolve; });
  fireEvent.click(screen.getByRole("button", { name: "Preview quick-notes 1.1.0" }));
  act(() => { presentation.showPane("extensions"); presentation.showPane("skills"); });
  await act(async () => release({ ok: true, action: "preview", scope: "USER", target: next, installed, content }));
  expect(screen.queryByText(content, { normalizer: (text) => text })).toBeNull();
});
it("does not relabel a late committed write as cancellation after leaving the Hub", async () => {
  await openHub(); await preview(); let release!: (value: unknown) => void;
  hub = () => new Promise((resolve) => { release = resolve; });
  fireEvent.click(screen.getByRole("button", { name: "Install skill" }));
  fireEvent.click(await screen.findByRole("button", { name: "Confirm install" }));
  fireEvent.mouseDown(screen.getByRole("tab", { name: "Installed" }), { button: 0, ctrlKey: false });
  await act(async () => release({ ok: true, action: "install", scope: "USER", target, previous: null, current: target }));
  expect(screen.queryByRole("alert")).toBeNull(); expect(screen.queryByText(/cancelled|committed/i)).toBeNull();
  expect(mutations()).toHaveLength(1);
});
it("restores keyboard focus after a committed mutation closes its dialog", async () => {
  await openHub(); await preview();
  let release!: (value: unknown) => void; const original = hub;
  hub = (input) => input.action === "install" ? new Promise((resolve) => { release = resolve; }) : original(input);
  fireEvent.click(screen.getByRole("button", { name: "Install skill" }));
  fireEvent.click(await screen.findByRole("button", { name: "Confirm install" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  await act(async () => release({ ok: true, action: "install", scope: "USER", target, previous: null, current: target }));
  await screen.findByText(/Install committed/);
  await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("button", { name: "Refresh Hub" })));
});
