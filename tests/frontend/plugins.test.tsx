import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { ShellPanels } from "../../desktop/src/ShellPanels.js";
import { ToolsNavigation } from "../../desktop/src/ToolsGallery.js";
import { NavigationRail } from "../../desktop/src/NavigationRail.js";
import { Settings } from "../../desktop/src/Settings.js";
import { MemoryRouter } from "react-router";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { presentation } from "../../desktop/src/presentation.js";
import { customizationDraft, setCustomization } from "../../desktop/src/appearance.js";
import { discardDesktopSettings, settingsDefaults, settingsSnapshot, settingsStatus } from "../../desktop/src/preferences.js";
import type { PluginManagementRequest, PluginManagementEntry, PluginManagementTarget } from "../../src/plugin-management-contracts.js";

const session = "11111111-1111-4111-8111-111111111111";
const generation = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const nextGeneration = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const target = { source: "bundled" as const, id: "hello", version: "1.0.0", sha256: "a".repeat(64) };
const next = { ...target, version: "1.1.0", sha256: "b".repeat(64) };
const body = "<script>inert</script> https://example.invalid";
let installed: PluginManagementEntry["installed"];
let enablement: PluginManagementEntry["enablement"];
let revision: string | null;
let ui: PluginManagementEntry["ui"];
let sourceState: PluginManagementEntry["sourceState"];
let request: ReturnType<typeof vi.fn>;
let host: (input: PluginManagementRequest) => unknown;
const calls = () => request.mock.calls.flatMap(([input]) => input.type === "plugins" ? [JSON.parse(input.content) as PluginManagementRequest] : []);
const mutations = () => calls().filter((input) => !["list", "show"].includes(input.action));
const entry = (pin: PluginManagementTarget): PluginManagementEntry => ({ target: pin, installed, enablement, ui, sourceState });
function visible() {
  installed = { state: "installed_unchanged", revision: target };
  ui = { state: "visible", target, contribution: { pluginId: target.id, version: target.version,
    panels: [{ id: "side", title: "Side note", slot: "sidebar", body }, { id: "detail", title: "Details note", slot: "details", body: "Detail text" }],
    slots: [{ id: "heading", slot: "header", text: "Header text" }, { id: "status", slot: "status", text: "Status text" }],
    appearance: { state: "supported", theme: "mono" }, layout: { state: "supported", preset: "focus" } } };
}
beforeEach(() => {
  installed = { state: "not_installed" }; enablement = { state: "disabled" }; revision = null; ui = { state: "none" }; sourceState = "available";
  presentation.currentSession.set(session); presentation.profileList({ current: "fixture", names: ["fixture", "other"] });
  presentation.status({ busy: false, stopped: false }); presentation.showPane("extensions"); customizationDraft.set(undefined);
  settingsSnapshot.set(null); settingsStatus.set("idle");
  host = (input) => {
    if (input.action === "list") return { ok: true, action: "list", source: "bundled", scope: "PROFILE", enablementRevision: revision, entries: [entry(target), entry(next)] };
    if (input.action === "show") {
      const pin = input.version === next.version ? next : target;
      return { ok: true, action: "show", scope: "PROFILE", enablementRevision: revision, entry: entry(pin), manifest: { apiVersion: 1, id: pin.id, version: pin.version, name: "Hello plugin", capabilities: ["tools"] } };
    }
    installed = input.action === "remove" ? { state: "not_installed" } : { state: "installed_unchanged", revision: input.target };
    enablement = input.action === "enable" ? { state: "enabled", target: input.target } : { state: "disabled" };
    revision = revision === generation ? nextGeneration : generation; ui = { state: "none" };
    return { ok: true, action: input.action, scope: "PROFILE", target: input.target, previous: input.expectedInstalled,
      current: input.action === "remove" ? null : input.target, previousEnabled: input.expectedEnabled,
      currentEnabled: input.action === "enable" ? input.target : null, enablementRevision: revision };
  };
  request = vi.fn(async (input) => input.type === "plugins" ? { ok: true, value: await host(JSON.parse(input.content)) }
    : { ok: true, value: { items: [], truncated: false } });
  Object.defineProperty(window, "dragons", { configurable: true, value: { request } });
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); Reflect.deleteProperty(window, "dragons"); customizationDraft.set(undefined); });
async function open() {
  render(<><ToolsNavigation onNavigate={(pane) => presentation.showPane(pane)} /><ShellPanels onNavigate={(pane) => presentation.showPane(pane)} /></>);
  fireEvent.click(screen.getByRole("button", { name: "Plugins" }));
  await screen.findByRole("button", { name: "Inspect hello 1.0.0" });
}
async function inspect(version = "1.0.0") {
  await waitFor(() => expect((screen.getByRole("button", { name: `Inspect hello ${version}` }) as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(screen.getByRole("button", { name: `Inspect hello ${version}` }));
  await screen.findByRole("region", { name: "Verified plugin details" });
}
async function confirm(action: string) {
  fireEvent.click(screen.getByRole("button", { name: `${action} plugin` }));
  fireEvent.click(await screen.findByRole("button", { name: `Confirm ${action.toLowerCase()}` }));
  await screen.findByText(new RegExp(`${action} committed`));
  await waitFor(() => expect((screen.getByRole("button", { name: "Refresh plugins" }) as HTMLButtonElement).disabled).toBe(false));
}
it("opens real Tools → Plugins and requires full-pin consent; install never enables", async () => {
  await open(); await inspect(); expect(mutations()).toHaveLength(0);
  fireEvent.click(screen.getByRole("button", { name: "Install plugin" }));
  const dialog = await screen.findByRole("dialog");
  expect(within(dialog).getByText(target.sha256)).toBeTruthy(); expect(within(dialog).getByText(/verified absence/i)).toBeTruthy();
  expect(mutations()).toHaveLength(0);
  fireEvent.click(within(dialog).getByRole("button", { name: "Confirm install" }));
  await screen.findByText(/Install committed/);
  expect(mutations()).toEqual([{ action: "install", scope: "PROFILE", target, expectedInstalled: null, expectedEnabled: null, expectedEnablementRevision: null, confirmed: true }]);
  expect(request.mock.calls.every(([input]) => input.type === "plugins" && input.sessionId === session)).toBe(true);
});
it("pins enable/disable/update/remove separately, with fresh profile generations", async () => {
  installed = { state: "installed_unchanged", revision: target }; revision = generation;
  await open(); await inspect(); await confirm("Enable");
  expect(mutations()[0]).toMatchObject({ action: "enable", expectedInstalled: target, expectedEnabled: null, expectedEnablementRevision: generation });
  await inspect(); await confirm("Disable");
  expect(mutations()[1]).toMatchObject({ action: "disable", target, expectedEnabled: target, expectedEnablementRevision: nextGeneration });
  await inspect("1.1.0"); expect(screen.queryByRole("button", { name: "Remove plugin" })).toBeNull(); await confirm("Update");
  expect(mutations()[2]).toMatchObject({ action: "update", target: next, expectedInstalled: target, expectedEnabled: null });
  await inspect(); expect(screen.queryByRole("button", { name: "Update plugin" })).toBeNull(); expect(screen.queryByRole("button", { name: "Remove plugin" })).toBeNull();
  await inspect("1.1.0"); expect(screen.queryByRole("button", { name: "Update plugin" })).toBeNull(); await confirm("Remove");
  expect(mutations()[3]).toMatchObject({ action: "remove", target: next, expectedInstalled: next });
});

it.each(["locally_modified", "unavailable"] as const)("protects %s installations instead of inventing absence", async (state) => {
  installed = state === "locally_modified" ? { state, reason: "FOREIGN_FILES" } : { state, reason: "CORRUPT_INSTALLATION" };
  await open(); await inspect();
  const details = screen.getByRole("region", { name: "Verified plugin details" });
  expect(within(details).queryByRole("button", { name: /^(Install|Update|Remove|Enable|Disable) plugin$/ })).toBeNull();
  expect(details.textContent).toContain(state === "locally_modified" ? "Locally modified" : "Installation unavailable");
});
it("shows invalidated eligibility and uses the real stale enabled pin, never null", async () => {
  installed = { state: "installed_unchanged", revision: next }; revision = generation;
  enablement = { state: "invalidated", target, reason: "INSTALLATION_CHANGED" };
  await open(); await inspect("1.1.0");
  expect(screen.getAllByText(/Enablement invalidated/).length).toBeGreaterThan(0);
  await confirm("Enable");
  expect(mutations()[0]).toMatchObject({ target: next, expectedEnabled: target, expectedInstalled: next, expectedEnablementRevision: generation });
});
it("source or enablement unavailability never offers mutation consent", async () => {
  sourceState = "unavailable"; await open();
  expect((screen.getByRole("button", { name: "Inspect hello 1.0.0" }) as HTMLButtonElement).disabled).toBe(true);
  sourceState = "available"; enablement = { state: "unavailable", reason: "CORRUPT_ENABLEMENT" };
  fireEvent.click(screen.getByRole("button", { name: "Refresh plugins" }));
  await waitFor(() => expect((screen.getByRole("button", { name: "Inspect hello 1.0.0" }) as HTMLButtonElement).disabled).toBe(false));
  await inspect();
  expect(screen.queryByRole("button", { name: "Install plugin" })).toBeNull();
  expect(screen.getAllByText(/Enablement unavailable/).length).toBeGreaterThan(0);
});
it("renders inert panels in host-owned slots and removes stale contribution on refresh", async () => {
  visible(); await open(); await inspect();
  const contribution = screen.getByRole("region", { name: "Installed plugin contribution" });
  expect(within(contribution).getByLabelText("Plugin header slot").textContent).toBe("Header text");
  expect(within(contribution).getByLabelText("Plugin status slot").textContent).toBe("Status text");
  expect(within(contribution).getByLabelText("Plugin sidebar panels").textContent).toContain(body);
  expect(within(contribution).getByLabelText("Plugin details panels").textContent).toContain("Detail text");
  expect(document.querySelector("script")).toBeNull(); expect(within(contribution).queryByRole("link")).toBeNull();
  expect(screen.getAllByText("Disabled for future runs").length).toBeGreaterThan(0);
  ui = { state: "none" }; installed = { state: "not_installed" };
  fireEvent.click(screen.getByRole("button", { name: "Refresh plugins" }));
  expect(screen.queryByRole("region", { name: "Installed plugin contribution" })).toBeNull();
  await inspect(); expect(screen.queryByText(body)).toBeNull();
});
it.each(["pin", "html-field", "oversize"])("rejects %s-invalid contribution data", async (kind) => {
  visible(); await open(); const original = host;
  host = (input) => {
    const result = structuredClone(original(input)) as any;
    if (input.action === "show") {
      if (kind === "pin") result.entry.ui.target = next;
      if (kind === "html-field") result.entry.ui.contribution.html = "<b>injected</b>";
      if (kind === "oversize") result.entry.ui.contribution.panels[0].body = "x".repeat(2049);
    }
    return result;
  };
  fireEvent.click(screen.getByRole("button", { name: "Inspect hello 1.0.0" }));
  expect((await screen.findByRole("alert")).textContent).toContain("INVALID_MESSAGE");
  expect(screen.queryByText(body)).toBeNull(); expect(screen.queryByRole("button", { name: "Enable plugin" })).toBeNull();
});
it("rejects changed source digest between list and show", async () => {
  await open(); const original = host;
  host = (input) => {
    const result = original(input) as any;
    if (input.action === "show") result.entry.target = { ...target, sha256: "c".repeat(64) };
    return result;
  };
  fireEvent.click(screen.getByRole("button", { name: "Inspect hello 1.0.0" }));
  expect((await screen.findByRole("alert")).textContent).toContain("SOURCE_CHANGED"); expect(mutations()).toHaveLength(0);
});
it("separates bridge and domain errors, redacts raw errors and safely retries reads", async () => {
  await open();
  request.mockResolvedValueOnce({ ok: false, error: { code: "BUSY", message: "private filesystem path" } });
  fireEvent.click(screen.getByRole("button", { name: "Refresh plugins" }));
  expect((await screen.findByRole("alert")).textContent).toContain("Bridge:"); expect(screen.queryByText(/private filesystem/)).toBeNull();
  host = () => ({ ok: false, error: { code: "CORRUPT_ENABLEMENT" } });
  fireEvent.click(screen.getByRole("button", { name: "Retry refresh" }));
  await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("Plugin:"));
  expect(screen.queryByRole("button", { name: "Install plugin" })).toBeNull();
  host = () => ({ ok: true, action: "list", source: "bundled", scope: "PROFILE", enablementRevision: null, entries: [] });
  fireEvent.click(screen.getByRole("button", { name: "Retry refresh" }));
  await screen.findByText(/No bundled plugins available/);
  request.mockRejectedValueOnce(new Error("secret raw detail"));
  fireEvent.click(screen.getByRole("button", { name: "Refresh plugins" }));
  expect((await screen.findByRole("alert")).textContent).toContain("UNAVAILABLE"); expect(screen.queryByText(/secret raw/)).toBeNull();
});
it("retries conflicts by refresh, never replays the write", async () => {
  await open(); await inspect(); const original = host;
  host = (input) => input.action === "install" ? { ok: false, error: { code: "CONFLICT" } } : original(input);
  fireEvent.click(screen.getByRole("button", { name: "Install plugin" })); fireEvent.click(await screen.findByRole("button", { name: "Confirm install" }));
  expect((await screen.findByRole("alert")).textContent).toContain("CONFLICT");
  fireEvent.click(screen.getByRole("button", { name: "Retry refresh" }));
  await screen.findByRole("button", { name: "Inspect hello 1.0.0" }); expect(mutations()).toHaveLength(1);
  expect(screen.queryByRole("button", { name: "Install plugin" })).toBeNull();
});
function awayBack(change: string) {
  if (change === "session") { presentation.currentSession.set("22222222-2222-4222-8222-222222222222"); presentation.currentSession.set(session); }
  if (change === "profile") { presentation.profileList({ current: "other", names: ["fixture", "other"] }); presentation.profileList({ current: "fixture", names: ["fixture", "other"] }); }
  if (change === "pane") { presentation.showPane("extensions"); presentation.showPane("plugins"); }
  if (change === "disconnect") { presentation.status({ busy: false, stopped: true }); presentation.status({ busy: false, stopped: false }); }
}
it.each(["session", "profile", "pane", "disconnect"])("discards same-tick %s away/back responses", async (change) => {
  await open(); const original = host; let release!: (value: unknown) => void;
  host = () => new Promise((resolve) => { release = resolve; });
  fireEvent.click(screen.getByRole("button", { name: "Inspect hello 1.0.0" }));
  act(() => awayBack(change));
  await act(async () => release(original({ action: "show", scope: "PROFILE", source: "bundled", id: target.id, version: target.version })));
  expect(screen.queryByRole("region", { name: "Verified plugin details" })).toBeNull(); expect(mutations()).toHaveLength(0);
});
it.each(["session", "profile", "pane", "disconnect"])("invalidates stale modal handlers on same-tick %s away/back", async (change) => {
  await open(); await inspect(); fireEvent.click(screen.getByRole("button", { name: "Install plugin" }));
  const stale = await screen.findByRole("button", { name: "Confirm install" });
  act(() => { awayBack(change); fireEvent.click(stale); });
  expect(mutations()).toHaveLength(0); expect(screen.queryByRole("dialog")).toBeNull();
});
it.each(["success", "failure", "disconnect"])("preserves committed truth and publishes only after refresh settles: %s", async (outcome) => {
  await open(); await inspect(); const original = host; let release!: (value: unknown) => void;
  host = (input) => input.action === "list" ? new Promise((resolve) => { release = resolve; }) : original(input);
  const changed = vi.fn(); window.addEventListener("dragons:plugins-changed", changed);
  try {
    fireEvent.click(screen.getByRole("button", { name: "Install plugin" })); const button = await screen.findByRole("button", { name: "Confirm install" });
    fireEvent.click(button); fireEvent.click(button); await screen.findByText(/Install committed/);
    expect(mutations()).toHaveLength(1); expect(changed).not.toHaveBeenCalled();
    if (outcome === "disconnect") act(() => presentation.status({ busy: false, stopped: true }));
    await act(async () => release(outcome === "failure" ? { ok: false, error: { code: "UNAVAILABLE" } } : original({ action: "list", source: "bundled", scope: "PROFILE" })));
    expect(changed).toHaveBeenCalledTimes(outcome === "disconnect" ? 0 : 1);
    if (outcome === "failure") { expect(screen.getByText(/Install committed/)).toBeTruthy(); expect(screen.getByRole("alert").textContent).toContain("UNAVAILABLE"); }
  } finally { window.removeEventListener("dragons:plugins-changed", changed); }
});
it("keeps admission across unmount and never relabels a late write as cancelled", async () => {
  await open(); await inspect(); const original = host; let release!: (value: unknown) => void;
  host = () => new Promise((resolve) => { release = resolve; });
  fireEvent.click(screen.getByRole("button", { name: "Install plugin" })); fireEvent.click(await screen.findByRole("button", { name: "Confirm install" }));
  act(() => presentation.showPane("extensions")); act(() => presentation.showPane("plugins"));
  expect(calls().filter((input) => input.action === "list")).toHaveLength(1);
  await act(async () => release(original(mutations()[0]!)));
  expect(screen.queryByText(/committed|cancelled/i)).toBeNull(); expect(mutations()).toHaveLength(1);
  host = original; fireEvent.click(screen.getByRole("button", { name: "Refresh plugins" }));
  await screen.findByRole("button", { name: "Inspect hello 1.0.0" });
});
it("Escape restores trigger focus; successful consent restores refresh focus", async () => {
  await open(); await inspect(); const trigger = screen.getByRole("button", { name: "Install plugin" }); trigger.focus(); fireEvent.click(trigger);
  await screen.findByRole("dialog"); fireEvent.keyDown(document.activeElement!, { key: "Escape" });
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull()); expect(document.activeElement).toBe(trigger); expect(mutations()).toHaveLength(0);
  await confirm("Install");
  await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("button", { name: "Refresh plugins" })));
});
it("does not admit reads without a session or while busy, and blocks busy confirmation", async () => {
  presentation.currentSession.set(null);
  render(<><ToolsNavigation onNavigate={(pane) => presentation.showPane(pane)} /><ShellPanels onNavigate={(pane) => presentation.showPane(pane)} /></>);
  fireEvent.click(screen.getByRole("button", { name: "Plugins" })); await screen.findByText(/Attach a saved session/); expect(calls()).toHaveLength(0);
  act(() => { presentation.status({ busy: true, stopped: false }); presentation.currentSession.set(session); }); expect(calls()).toHaveLength(0);
  act(() => presentation.status({ busy: false, stopped: false })); fireEvent.click(screen.getByRole("button", { name: "Refresh plugins" }));
  await screen.findByRole("button", { name: "Inspect hello 1.0.0" }); await inspect();
  fireEvent.click(screen.getByRole("button", { name: "Install plugin" }));
  act(() => presentation.status({ busy: true, stopped: false }));
  expect((screen.getByRole("button", { name: "Confirm install" }) as HTMLButtonElement).disabled).toBe(true); expect(mutations()).toHaveLength(0);
});
it("keeps Installed skill editor drafts through Tools navigation", async () => {
  render(<><NavigationRail /><ToolsNavigation onNavigate={(pane) => presentation.showPane(pane)} /><ShellPanels onNavigate={(pane) => presentation.showPane(pane)} /></>);
  fireEvent.click(screen.getByRole("button", { name: "Skills" }));
  fireEvent.click(await screen.findByRole("button", { name: "New skill" }));
  expect((screen.getByRole("button", { name: "Plugins" }) as HTMLButtonElement).disabled).toBe(true);
  expect(screen.getAllByRole("button", { name: "Tools" }).every((button) => (button as HTMLButtonElement).disabled)).toBe(true);
  fireEvent.click(screen.getByRole("button", { name: "Plugins" })); expect(presentation.pane.get()).toBe("skills");
  fireEvent.click(screen.getByRole("button", { name: "Cancel editing" }));
  fireEvent.click(screen.getByRole("button", { name: "Plugins" })); await screen.findByRole("button", { name: "Inspect hello 1.0.0" });
});
it("stages only explicit supported drafts, permits discard and preserves later choices on removal", async () => {
  visible();
  const snapshot = { version: 1 as const, revision: "d".repeat(64), profile: "fixture", appearance: { compactLayout: false, sidebarRight: false, hudMode: false, sidebarWidth: 224, inspectorWidth: 340 }, defaults: { provider: "fixture", model: "fixture-model", reasoning: "default" }, providers: [] };
  settingsSnapshot.set(snapshot); settingsDefaults.set(snapshot.defaults); settingsStatus.set("ready");
  setCustomization("theme", "ember");
  await open(); await inspect(); expect(customizationDraft.get()?.theme).toBe("ember");
  fireEvent.click(screen.getByRole("button", { name: "Stage theme mono" })); expect(customizationDraft.get()?.theme).toBe("mono");
  fireEvent.click(screen.getByRole("button", { name: "Stage layout focus" })); expect(customizationDraft.get()?.layout?.preset).toBe("focus");
  expect(request.mock.calls.some(([input]) => input.type === "settings_save")).toBe(false);
  act(() => discardDesktopSettings()); expect(customizationDraft.get()).toBeUndefined();
  fireEvent.click(screen.getByRole("button", { name: "Stage theme mono" }));
  act(() => setCustomization("theme", "github")); await confirm("Remove");
  expect(customizationDraft.get()?.theme).toBe("github"); expect(screen.queryByText(body)).toBeNull();
});
it("does not stage with unloaded settings or invent accent/split mappings", async () => {
  visible(); await open(); await inspect();
  expect((screen.getByRole("button", { name: "Stage theme mono" }) as HTMLButtonElement).disabled).toBe(true);
  if (ui.state === "visible") ui = { ...ui, contribution: { ...ui.contribution, appearance: { state: "unsupported", reason: "ACCENT_NOT_SUPPORTED" }, layout: { state: "unsupported", reason: "SPLIT_NOT_SUPPORTED" } } };
  await inspect(); await screen.findByText(/Catalog accent unsupported/); await screen.findByText(/Split layout unsupported/);
  expect(screen.queryByRole("button", { name: /^Stage/ })).toBeNull(); expect(customizationDraft.get()).toBeUndefined();
});

it("invalidates installed contributions and consent when another surface reports a change", async () => {
  visible(); await open(); await inspect(); fireEvent.click(screen.getByRole("button", { name: "Enable plugin" }));
  await screen.findByRole("dialog"); act(() => window.dispatchEvent(new Event("dragons:plugins-changed")));
  expect(screen.queryByRole("dialog")).toBeNull(); expect(screen.queryByText(body)).toBeNull(); expect(mutations()).toHaveLength(0);
});
it.each(["appearance", "layout"])("hands staged %s to the actual editor for explicit edit/save", async (kind) => {
  visible();
  const snapshot = { version: 1 as const, revision: "d".repeat(64), profile: "fixture", appearance: { compactLayout: false, sidebarRight: false, hudMode: false, sidebarWidth: 224, inspectorWidth: 340 }, defaults: { provider: "fixture", model: "fixture-model", reasoning: "default" }, providers: [] };
  settingsSnapshot.set(snapshot); settingsDefaults.set(snapshot.defaults); settingsStatus.set("ready");
  request.mockImplementation(async (input) => input.type === "plugins" ? { ok: true, value: await host(JSON.parse(input.content)) }
    : { ok: true, value: input.type === "settings_save" ? { ...snapshot, ...JSON.parse(input.content), revision: "e".repeat(64) } : snapshot });
  await open(); await inspect();
  fireEvent.click(screen.getByRole("button", { name: kind === "appearance" ? "Stage theme mono" : "Stage layout focus" }));
  expect(request.mock.calls.filter(([input]) => input.type === "settings_save")).toHaveLength(0);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  try {
    if (kind === "layout") {
      fireEvent.click(screen.getByRole("button", { name: "Open Layout editor" }));
      const dialog = await screen.findByRole("dialog", { name: "Layouts" });
      expect(within(dialog).getByRole("radio", { name: "Focus" }).getAttribute("aria-checked")).toBe("true");
      fireEvent.click(within(dialog).getByRole("radio", { name: "Quad" }));
      fireEvent.click(within(dialog).getByRole("button", { name: "Save arrangement" }));
    } else {
      act(() => presentation.showPane(null));
      render(<QueryClientProvider client={client}><MemoryRouter><Settings /></MemoryRouter></QueryClientProvider>);
      fireEvent.click(within(screen.getByRole("navigation", { name: "Settings navigation" })).getByRole("button", { name: "Appearance" }));
      fireEvent.click(screen.getByRole("button", { name: "Theme" }));
      expect(screen.getByRole("radio", { name: "Mono theme" }).getAttribute("aria-checked")).toBe("true");
      fireEvent.click(screen.getByRole("radio", { name: "GitHub theme" }));
      fireEvent.click(screen.getByRole("button", { name: "Save appearance" }));
    }
    await waitFor(() => expect(settingsSnapshot.get()?.revision).toBe("e".repeat(64)));
    const saved = request.mock.calls.filter(([input]) => input.type === "settings_save"); expect(saved).toHaveLength(1);
    expect(saved[0]![0].revision).toBe(snapshot.revision);
    const customization = JSON.parse(saved[0]![0].content).appearance.customization;
    expect(kind === "appearance" ? customization.theme : customization.layout.preset).toBe(kind === "appearance" ? "github" : "quad");
  } finally { cleanup(); client.clear(); }
});
