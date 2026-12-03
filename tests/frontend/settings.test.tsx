import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter, useLocation } from "react-router";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Settings } from "../../desktop/src/Settings.js";
import { connectionSnapshot, invalidateConnections } from "../../desktop/src/provider-connections.js";
import { compactLayout, hudMode, inspectorWidth, presentation, sessionConfiguration, sidebarRight, sidebarWidth } from "../../desktop/src/presentation.js";
import { invalidateDesktopSettings, loadDesktopSettings, settingsDefaults, settingsError, settingsNotice, settingsSnapshot, settingsStatus } from "../../desktop/src/preferences.js";

const clients: QueryClient[] = [];
const sessionId = "11111111-1111-4111-8111-111111111111";
function Route() { return <span aria-label="Route">{useLocation().pathname}</span>; }
function mount() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  clients.push(client);
  return render(<QueryClientProvider client={client}><MemoryRouter initialEntries={["/preferences"]}>
    <Settings /><Route /><textarea id="prompt" aria-label="Unsent draft" defaultValue="keep this draft" />
  </MemoryRouter></QueryClientProvider>);
}
const choose = (name: string) => fireEvent.click(within(screen.getByRole("navigation", { name: "Settings navigation" })).getByRole("button", { name }));
const request = vi.fn();
beforeEach(() => {
  presentation.status({ busy: false, stopped: false });
  presentation.currentSession.set(null); presentation.model(null); presentation.sessions.set([]); presentation.profiles.set(null); presentation.showPane(null);
  compactLayout.set(false); sidebarRight.set(false); hudMode.set(false); sessionConfiguration.set(null);
  sidebarWidth.set(224); inspectorWidth.set(340); invalidateDesktopSettings();
  invalidateConnections();
  settingsSnapshot.set(null); settingsDefaults.set(null); settingsStatus.set("idle"); settingsError.set(""); settingsNotice.set("");
  request.mockReset(); request.mockResolvedValue({ ok: true, value: [{ id: "local", label: "Local adapter" }] });
  Object.defineProperty(window, "dragons", { configurable: true, value: { request } });
});
afterEach(() => { cleanup(); clients.splice(0).forEach((client) => client.clear()); vi.restoreAllMocks(); });

describe("Settings", () => {
  it("opens Main model with grouped navigation, accurate scope and no invented saved defaults", () => {
    mount();
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Main model");
    expect(screen.getByRole("navigation", { name: "Settings breadcrumb" }).textContent).toBe("SettingsModelMain model");
    expect(within(screen.getByRole("complementary", { name: "Settings categories" })).getAllByRole("heading").map((heading) => heading.textContent)).toEqual(["Model", "Chat", "Tools", "System", "Advanced"]);
    expect(screen.getByText("Profile not reported")).toBeTruthy();
    expect(screen.getByText(/Every new session uses them without restarting Desktop/)).toBeTruthy();
    expect((screen.getByRole("button", { name: "Save profile defaults" }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.queryByRole("button", { name: "Apply changes" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Reset to default" })).toBeNull();
    for (const name of ["Context length", "Response style", "Temperature", "Top p", "Stream responses", "Use structured output", "Main model context window (override)"]) {
      const control = screen.getByRole("combobox", { name }) as HTMLSelectElement;
      expect(control.disabled).toBe(true);
      expect(document.getElementById(control.getAttribute("aria-describedby")!)?.textContent).toBeTruthy();
    }
    expect(request).not.toHaveBeenCalled();
  });

  it("filters categories and gives an actionable empty search without changing settings", () => {
    mount();
    fireEvent.change(screen.getByRole("searchbox", { name: "Search settings" }), { target: { value: "appearance" } });
    expect(within(screen.getByRole("navigation", { name: "Settings navigation" })).getAllByRole("button")).toHaveLength(7);
    choose("Appearance");
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Appearance");
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "does-not-exist" } });
    expect(screen.getByRole("status").textContent).toBe("No matching settings.");
    fireEvent.click(screen.getByRole("button", { name: "Clear search" }));
    expect(within(screen.getByRole("navigation", { name: "Settings navigation" })).getByRole("button", { name: "Main model" })).toBeTruthy();
    expect(request).not.toHaveBeenCalled();
  });

  it("projects only reported current-profile and attached-session metadata, then clears it on disconnect", () => {
    presentation.profileList({ current: "work", names: ["work", "other"] });
    presentation.sessionList([{ id: sessionId, provider: "local", updatedAt: "2026-10-30T10:00:00.000Z" }]);
    presentation.attachSession(sessionId); presentation.model("reported-model");
    mount();
    expect(screen.getByText("work", { selector: ".settings-scope-chip" })).toBeTruthy();
    expect(screen.queryByText("other")).toBeNull();
    expect((screen.getByRole("combobox", { name: "Provider" }) as HTMLSelectElement).value).toBe("local");
    expect((screen.getByRole("combobox", { name: "Model" }) as HTMLSelectElement).value).toBe("reported-model");
    act(() => presentation.status({ busy: false, stopped: true }));
    expect(screen.queryByText("reported-model")).toBeNull();
    expect(screen.queryByText("work")).toBeNull();
    expect(screen.getByRole("alert").textContent).toContain("Disconnected");
  });

  it("opens existing session configuration without sending, creating a session or changing a draft", () => {
    presentation.attachSession(sessionId); presentation.showPane("library"); hudMode.set(true);
    mount();
    fireEvent.click(screen.getByRole("button", { name: "Open session configuration" }));
    expect(sessionConfiguration.get()).toBe("model");
    expect(screen.getByLabelText("Route").textContent).toBe("/");
    expect(hudMode.get()).toBe(false);
    expect(presentation.pane.get()).toBeNull();
    expect(presentation.currentSession.get()).toBe(sessionId);
    expect((screen.getByLabelText("Unsent draft") as HTMLTextAreaElement).value).toBe("keep this draft");
    expect(request).not.toHaveBeenCalled();
  });

  it("opens the existing reasoning controls without applying reasoning itself", () => {
    mount();
    fireEvent.click(screen.getByRole("button", { name: "Configure reasoning" }));
    expect(sessionConfiguration.get()).toBe("reasoning");
    expect(request).not.toHaveBeenCalled();
  });

  it.each([{ busy: true, stopped: false }, { busy: false, stopped: true }])("preserves session configuration guards: %j", (status) => {
    presentation.status(status); mount();
    const open = screen.getByRole("button", { name: "Open session configuration" }) as HTMLButtonElement;
    const reasoning = screen.getByRole("button", { name: "Configure reasoning" }) as HTMLButtonElement;
    expect(open.disabled).toBe(true); expect(reasoning.disabled).toBe(true);
    fireEvent.click(open); fireEvent.click(reasoning);
    expect(sessionConfiguration.get()).toBeNull();
    expect(screen.getByLabelText("Route").textContent).toBe("/preferences");
    expect(request).not.toHaveBeenCalled();
  });

  it("previews appearance without an implicit profile write", () => {
    const storage = vi.spyOn(Storage.prototype, "setItem");
    mount(); choose("Appearance"); choose("Window & layout");
    expect(screen.getByText(/Preview changes immediately/)).toBeTruthy();
    fireEvent.click(screen.getByRole("switch", { name: "Compact workspace spacing" }));
    fireEvent.click(screen.getByRole("switch", { name: "Sidebar on the right" }));
    fireEvent.click(screen.getByRole("switch", { name: "HUD mode" }));
    expect(compactLayout.get()).toBe(true); expect(sidebarRight.get()).toBe(true); expect(hudMode.get()).toBe(true);
    act(() => compactLayout.set(false));
    expect(screen.getByRole("switch", { name: "Compact workspace spacing" }).getAttribute("aria-checked")).toBe("false");
    expect(screen.getByText(/Unsaved changes remain window-local/)).toBeTruthy();
    expect(storage).not.toHaveBeenCalled(); expect(request).not.toHaveBeenCalled();
  });

  it("stages supported profile defaults, saves explicitly and preserves the draft/session", async () => {
    const saved = { version: 1, revision: "a".repeat(64), profile: "isolated", appearance: { compactLayout: false, sidebarRight: false, hudMode: false, sidebarWidth: 224, inspectorWidth: 340 }, defaults: { provider: "local", model: "model-a", reasoning: "default" }, providers: [
      { id: "local", label: "Local", models: [{ id: "model-a", reasoningLevels: [] }, { id: "model-b", reasoningLevels: ["low", "high"] }] },
    ] };
    request.mockResolvedValueOnce({ ok: true, value: saved });
    await loadDesktopSettings(); presentation.attachSession(sessionId); mount();
    expect((screen.getByRole("combobox", { name: "Default reasoning" }) as HTMLSelectElement).disabled).toBe(true);
    request.mockResolvedValueOnce({ ok: true, value: { provider: "local", source: "catalogue", models: saved.providers[0]!.models.map((model) => ({ ...model, label: model.id })) } });
    act(() => connectionSnapshot.set({ revision: saved.revision, localEndpoint: "http://127.0.0.1:1/v1", providers: [{ id: "local", label: "Local", kind: "local", connected: true }] }));
    await waitFor(() => expect((screen.getByRole("combobox", { name: "Default model" }) as HTMLSelectElement).disabled).toBe(false));
    fireEvent.change(screen.getByRole("combobox", { name: "Default model" }), { target: { value: "model-b" } });
    expect((screen.getByRole("combobox", { name: "Default reasoning" }) as HTMLSelectElement).disabled).toBe(false);
    fireEvent.change(screen.getByRole("combobox", { name: "Default reasoning" }), { target: { value: "high" } });
    expect(request).toHaveBeenCalledTimes(2);
    const defaults = { provider: "local", model: "model-b", reasoning: "high" };
    request.mockResolvedValueOnce({ ok: true, value: { ...saved, defaults, revision: "b".repeat(64) } });
    fireEvent.click(screen.getByRole("button", { name: "Save profile defaults" }));
    await screen.findByText(/Saved to this profile/);
    expect(request.mock.calls[2]![0]).toEqual({ type: "settings_save", revision: saved.revision, content: JSON.stringify({ appearance: saved.appearance, defaults }) });
    expect(presentation.currentSession.get()).toBe(sessionId);
    expect((screen.getByLabelText("Unsent draft") as HTMLTextAreaElement).value).toBe("keep this draft");
    choose("Appearance");
    choose("Window & layout");
    fireEvent.change(screen.getByRole("spinbutton", { name: "Sidebar width" }), { target: { value: "290" } });
    expect(sidebarWidth.get()).toBe(290);
    fireEvent.click(screen.getByRole("button", { name: "Discard unsaved changes" }));
    expect(sidebarWidth.get()).toBe(224); expect(request).toHaveBeenCalledTimes(3);
  });

  it("loads account-only models, stages their supported effort and saves without changing the attached conversation", async () => {
    const saved = { version: 1, revision: "a".repeat(64), profile: "isolated", appearance: { compactLayout: false, sidebarRight: false, hudMode: false, sidebarWidth: 224, inspectorWidth: 340 }, defaults: { provider: "chatgpt", model: "static-model", reasoning: "default" }, providers: [
      { id: "chatgpt", label: "ChatGPT", models: [{ id: "static-model", reasoningLevels: [] }] },
    ] };
    request.mockResolvedValueOnce({ ok: true, value: saved });
    await loadDesktopSettings(); presentation.attachSession(sessionId); mount();
    request.mockResolvedValueOnce({ ok: true, value: { provider: "chatgpt", source: "live", models: [{ id: "account-only", label: "Account only", reasoningLevels: ["low", "high"] }] } });
    act(() => connectionSnapshot.set({ revision: saved.revision, localEndpoint: "", providers: [{ id: "chatgpt", label: "ChatGPT", kind: "account", connected: true }] }));
    await screen.findByRole("option", { name: "account-only" });
    expect((screen.getByRole("combobox", { name: "Default model" }) as HTMLSelectElement).value).toBe("static-model");
    fireEvent.change(screen.getByRole("combobox", { name: "Default model" }), { target: { value: "account-only" } });
    fireEvent.change(screen.getByRole("combobox", { name: "Default reasoning" }), { target: { value: "high" } });
    const defaults = { provider: "chatgpt", model: "account-only", reasoning: "high" };
    request.mockResolvedValueOnce({ ok: true, value: { ...saved, defaults, revision: "b".repeat(64) } });
    fireEvent.click(screen.getByRole("button", { name: "Save profile defaults" }));
    await screen.findByText(/Saved to this profile/);
    expect(request.mock.calls.map((call) => call[0].type)).toEqual(["settings_read", "settings_models", "settings_save"]);
    expect(JSON.parse(request.mock.calls[2]![0].content).defaults).toEqual(defaults);
    expect(presentation.currentSession.get()).toBe(sessionId);
    expect((screen.getByLabelText("Unsent draft") as HTMLTextAreaElement).value).toBe("keep this draft");
  });

  it("shows a saved discovery-only reasoning level without offering it as supported and permits clearing it", async () => {
    const saved = { version: 1, revision: "a".repeat(64), profile: "isolated", appearance: { compactLayout: false, sidebarRight: false, hudMode: false, sidebarWidth: 224, inspectorWidth: 340 }, defaults: { provider: "local", model: "model-a", reasoning: "high" }, providers: [
      { id: "local", label: "Local", models: [{ id: "model-a", reasoningLevels: [] }] },
    ] };
    request.mockResolvedValueOnce({ ok: true, value: saved });
    await loadDesktopSettings(); mount();
    const reasoning = screen.getByRole("combobox", { name: "Default reasoning" }) as HTMLSelectElement;
    expect(reasoning.value).toBe("high"); expect(reasoning.disabled).toBe(false);
    expect((screen.getByRole("option", { name: "Saved: high (unverified)" }) as HTMLOptionElement).disabled).toBe(true);
    fireEvent.change(reasoning, { target: { value: "default" } });
    expect(settingsDefaults.get()?.reasoning).toBe("default"); expect(reasoning.disabled).toBe(true);
    expect(request).toHaveBeenCalledTimes(1);
  });

  it("shows explicit disabled controls for unsupported categories instead of fake apply actions", () => {
    mount();
    expect(screen.queryByRole("button", { name: "Billing" })).toBeNull();
    for (const name of ["Auxiliary models", "Mixture of Agents", "Chat", "Integrations", "MCP Servers", "Browser", "Memory & Context", "Voice", "Notifications", "Gateways", "Developer"]) {
      choose(name);
      expect(screen.getByRole("heading", { level: 1 }).textContent).toBe(name);
      const control = screen.getByRole("combobox", { name }) as HTMLSelectElement;
      expect(control.disabled).toBe(true);
      expect(control.value).toBe("Unavailable in Settings");
      expect(document.getElementById(control.getAttribute("aria-describedby")!)?.textContent?.length).toBeGreaterThan(25);
      expect(screen.getByText("No changes can be applied from this section.")).toBeTruthy();
    }
    expect(request).not.toHaveBeenCalled();
  });

  it("reads connection metadata, exposes four provider pages, retries errors and hides cached records on disconnect", async () => {
    request.mockRejectedValueOnce(new Error("fixture connection failure"));
    request.mockResolvedValueOnce({ ok: true, value: { revision: "a".repeat(64), localEndpoint: "", providers: [{ id: "chatgpt", label: "ChatGPT", kind: "account", connected: false }] } });
    mount(); choose("Providers");
    for (const name of ["Accounts", "API Keys", "Custom Endpoint", "Local"]) expect(within(screen.getByRole("navigation", { name: "Settings navigation" })).getByRole("button", { name })).toBeTruthy();
    expect(await screen.findByText(/Connection status unavailable/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Refresh connections" }));
    expect(await screen.findByRole("button", { name: "Connect ChatGPT" })).toBeTruthy();
    expect(screen.getByText(/not verified quota or model access/)).toBeTruthy();
    expect(request.mock.calls.map((call) => call[0])).toEqual([{ type: "provider_connections" }, { type: "provider_connections" }]);
    act(() => presentation.status({ busy: false, stopped: true }));
    expect(screen.queryByRole("button", { name: "Connect ChatGPT" })).toBeNull();
    expect((screen.getByRole("button", { name: "Refresh connections" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("renders provider loading and empty states honestly", async () => {
    let resolve!: (value: unknown) => void;
    request.mockImplementationOnce(() => new Promise((done) => { resolve = done; }));
    mount(); choose("Providers");
    const connections = within(screen.getByRole("region", { name: "Provider connections" }));
    expect(connections.getAllByRole("status").map((node) => node.textContent)).toEqual([
      "Checking provider connections…",
      "Connection status unknown. Refresh connections to enable sign-in.",
    ]);
    expect((connections.getByRole("button", { name: "Connect ChatGPT Subscription" }) as HTMLButtonElement).disabled).toBe(true);
    await act(async () => { resolve({ ok: true, value: { revision: "a".repeat(64), localEndpoint: "", providers: [] } }); });
    expect(await screen.findByText("No supported providers are available for this connection method.")).toBeTruthy();
    expect(connections.queryAllByRole("status")).toEqual([]);
    expect(connections.queryByRole("button", { name: "Connect ChatGPT Subscription" })).toBeNull();
  });
});
