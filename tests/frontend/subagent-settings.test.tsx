import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Settings } from "../../desktop/src/Settings.js";
import { compactLayout, presentation, sessionConfiguration } from "../../desktop/src/presentation.js";
import * as preferences from "../../desktop/src/preferences.js";

const request = vi.fn();
const clients: QueryClient[] = [];
const target = { provider: "chatgpt", model: "account-only/exact", consent: "allow-context-sharing" as const };
function snapshot(subagent: unknown = null) {
  return { version: 1, revision: "a".repeat(64), profile: "isolated", appearance: { compactLayout: false, sidebarRight: false, hudMode: false, sidebarWidth: 224, inspectorWidth: 340 }, defaults: { provider: "local", model: "main-a", reasoning: "default" }, fallback: { enabled: false, consent: null, targets: [] }, subagent, providers: [
    { id: "local", label: "Local", models: [{ id: "main-a", reasoningLevels: [] }, { id: "child-b", reasoningLevels: ["high"] }] },
    { id: "chatgpt", label: "ChatGPT", models: [{ id: "static-model", reasoningLevels: [] }] },
  ] };
}
function mount() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } }); clients.push(client);
  render(<QueryClientProvider client={client}><MemoryRouter><Settings /><textarea aria-label="Unsent draft" defaultValue="keep this draft" /></MemoryRouter></QueryClientProvider>);
  fireEvent.click(within(screen.getByRole("navigation", { name: "Settings navigation" })).getByRole("button", { name: "Subagents" }));
}
async function load(value = snapshot()) {
  request.mockResolvedValueOnce({ ok: true, value });
  await preferences.loadDesktopSettings();
}
const separate = () => fireEvent.change(screen.getByRole("combobox", { name: "Subagent model mode" }), { target: { value: "separate" } });
const consent = () => screen.getByRole("checkbox", { name: /Allow request and context sharing/ });
const save = () => screen.getByRole("button", { name: "Save subagent settings" }) as HTMLButtonElement;
beforeEach(() => {
  presentation.status({ busy: false, stopped: false }); presentation.currentSession.set(null); presentation.model(null); sessionConfiguration.set(null);
  preferences.invalidateDesktopSettings(); preferences.settingsSnapshot.set(null); preferences.settingsDefaults.set(null); preferences.settingsFallback.set(undefined); preferences.settingsStatus.set("idle"); preferences.settingsError.set(""); preferences.settingsNotice.set("");
  request.mockReset(); Object.defineProperty(window, "dragons", { configurable: true, value: { request } });
});
afterEach(() => { cleanup(); clients.splice(0).forEach((client) => client.clear()); });

describe("Desktop subagent settings", () => {
  it("stages a separate target with consent, saves all drafts and leaves session/defaults untouched", async () => {
    await load(); presentation.attachSession("11111111-1111-4111-8111-111111111111"); presentation.model("attached-model"); mount();
    expect((screen.getByRole("combobox", { name: "Subagent model mode" }) as HTMLSelectElement).value).toBe("inherit");
    separate(); expect(save().disabled).toBe(true);
    fireEvent.change(screen.getByRole("combobox", { name: "Subagent model" }), { target: { value: "child-b" } });
    fireEvent.click(consent());
    act(() => { compactLayout.set(true); preferences.settingsFallback.set({ enabled: false, consent: "allow-context-sharing", targets: [{ provider: "local", model: "main-a" }] }); });
    const subagent = { provider: "local", model: "child-b", consent: "allow-context-sharing" };
    const saved = { ...snapshot(subagent), appearance: { ...snapshot().appearance, compactLayout: true }, fallback: preferences.settingsFallback.get() };
    request.mockResolvedValueOnce({ ok: true, value: saved }); fireEvent.click(save());
    await screen.findByText(/Saved to this profile/);
    expect(JSON.parse(request.mock.calls[1]![0].content)).toEqual({ appearance: saved.appearance, defaults: saved.defaults, fallback: saved.fallback, subagent });
    expect(preferences.settingsDefaults.get()).toEqual(snapshot().defaults);
    expect(presentation.currentSession.get()).toBe("11111111-1111-4111-8111-111111111111"); expect(presentation.sessionModel.get()).toBe("attached-model"); expect(sessionConfiguration.get()).toBeNull();
    expect((screen.getByLabelText("Unsent draft") as HTMLTextAreaElement).value).toBe("keep this draft");
    expect(screen.queryByRole("combobox", { name: /reasoning/i })).toBeNull();
    expect(request.mock.calls.map((call) => call[0].type)).toEqual(["settings_read", "settings_save"]);
  });

  it("invalidates consent on model and provider changes", async () => {
    await load({ ...snapshot(), subagent: { provider: "local", model: "main-a", consent: "allow-context-sharing" } }); mount();
    fireEvent.change(screen.getByRole("combobox", { name: "Subagent model" }), { target: { value: "child-b" } });
    expect(consent().getAttribute("aria-checked")).toBe("false"); expect(save().disabled).toBe(true);
    fireEvent.click(consent());
    fireEvent.change(screen.getByRole("combobox", { name: "Subagent provider" }), { target: { value: "chatgpt" } });
    expect(consent().getAttribute("aria-checked")).toBe("false"); expect(save().disabled).toBe(true);
  });

  it("uses exact live account IDs without switching the staged selection on refresh", async () => {
    await load(snapshot(target)); mount();
    expect(screen.getByRole("option", { name: /account-only\/exact.*unverified/ })).toBeTruthy();
    request.mockResolvedValueOnce({ ok: true, value: { provider: "chatgpt", source: "live", models: [{ id: "account-new/exact", label: "Account new", reasoningLevels: ["high"] }] } });
    fireEvent.click(screen.getByRole("button", { name: "Refresh subagent account models" }));
    await screen.findByRole("option", { name: "account-new/exact" });
    expect((screen.getByRole("combobox", { name: "Subagent model" }) as HTMLSelectElement).value).toBe(target.model);
    expect(consent().getAttribute("aria-checked")).toBe("true");
    fireEvent.change(screen.getByRole("combobox", { name: "Subagent model" }), { target: { value: "account-new/exact" } });
    expect(consent().getAttribute("aria-checked")).toBe("false"); fireEvent.click(consent());
    const subagent = { ...target, model: "account-new/exact" }; request.mockResolvedValueOnce({ ok: true, value: snapshot(subagent) });
    fireEvent.click(save()); await screen.findByText(/Saved to this profile/);
    expect(request.mock.calls[1]![0]).toEqual({ type: "settings_models", provider: "chatgpt", refresh: "true" });
    expect(JSON.parse(request.mock.calls[2]![0].content).subagent).toEqual(subagent);
  });

  it("preserves an unverified saved target while saving appearance, or clears it with inherit", async () => {
    await load(snapshot(target)); mount(); act(() => compactLayout.set(true));
    request.mockResolvedValueOnce({ ok: true, value: { ...snapshot(target), appearance: { ...snapshot().appearance, compactLayout: true } } });
    fireEvent.click(save()); await screen.findByText(/Saved to this profile/);
    expect(JSON.parse(request.mock.calls[1]![0].content).subagent).toEqual(target);
    fireEvent.change(screen.getByRole("combobox", { name: "Subagent model mode" }), { target: { value: "inherit" } });
    expect(screen.queryByRole("combobox", { name: "Subagent model" })).toBeNull();
    request.mockResolvedValueOnce({ ok: true, value: snapshot() }); fireEvent.click(save()); await screen.findByText(/Saved to this profile/);
    expect(JSON.parse(request.mock.calls[2]![0].content).subagent).toBeNull();
  });

  it("keeps failed-save edits, discards to saved selection and reloads without stale consent", async () => {
    await load(snapshot(target)); mount();
    fireEvent.change(screen.getByRole("combobox", { name: "Subagent provider" }), { target: { value: "local" } }); fireEvent.click(consent());
    request.mockResolvedValueOnce({ ok: false }); fireEvent.click(save()); await screen.findByText(/Settings were not saved/);
    expect((screen.getByRole("combobox", { name: "Subagent provider" }) as HTMLSelectElement).value).toBe("local");
    fireEvent.click(screen.getByRole("button", { name: "Discard unsaved changes" }));
    expect((screen.getByRole("combobox", { name: "Subagent model" }) as HTMLSelectElement).value).toBe(target.model); expect(consent().getAttribute("aria-checked")).toBe("true");
    request.mockResolvedValueOnce({ ok: true, value: snapshot() }); fireEvent.click(screen.getByRole("button", { name: "Reload saved settings" }));
    await screen.findByText("Saved profile settings");
    expect((screen.getByRole("combobox", { name: "Subagent model mode" }) as HTMLSelectElement).value).toBe("inherit");
  });

  it.each(["busy", "loading", "saving", "unavailable", "stopped"])("blocks changes and requests when %s", async (state) => {
    await load(snapshot(target)); mount();
    act(() => {
      if (state === "busy" || state === "stopped") presentation.status({ busy: state === "busy", stopped: state === "stopped" });
      else preferences.settingsStatus.set(state as "loading" | "saving" | "unavailable");
    });
    expect(save().disabled).toBe(true);
    const mode = screen.queryByRole("combobox", { name: "Subagent model mode" }) as HTMLSelectElement | null;
    if (state === "stopped") expect(mode).toBeNull();
    else { expect(mode?.disabled).toBe(true); fireEvent.change(mode!, { target: { value: "inherit" } }); }
    await act(async () => { await preferences.saveDesktopSettings(); });
    expect(preferences.settingsSubagent.get()).toEqual(target);
    expect(request).toHaveBeenCalledTimes(1);
  });

  it("blocks every settings Save until the staged target has consent", async () => {
    await load(); mount(); separate();
    await act(async () => { await preferences.saveDesktopSettings(); });
    expect(request).toHaveBeenCalledTimes(1);
    fireEvent.click(within(screen.getByRole("navigation", { name: "Settings navigation" })).getByRole("button", { name: "Main model" }));
    expect((screen.getByRole("button", { name: "Save profile defaults" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Discard unsaved changes" }));
    expect(preferences.settingsSubagent.get()).toBeNull();
  });

  it("keeps the saved target and consent when discovery fails", async () => {
    await load(snapshot(target)); mount(); request.mockRejectedValueOnce(new Error("offline"));
    fireEvent.click(screen.getByRole("button", { name: "Refresh subagent account models" }));
    await screen.findByText(/Models unavailable/);
    expect(preferences.settingsSubagent.get()).toEqual(target); expect(save().disabled).toBe(true);
  });

  it("discovers a provider with no curated models without fabricating a target", async () => {
    const value = snapshot(); value.providers[1]!.models = []; await load(value); mount(); separate();
    fireEvent.change(screen.getByRole("combobox", { name: "Subagent provider" }), { target: { value: "chatgpt" } });
    expect(preferences.settingsSubagent.get()).toEqual({ provider: "chatgpt", model: "", consent: null });
    expect(save().disabled).toBe(true); expect((consent() as HTMLInputElement).disabled).toBe(true);
    request.mockResolvedValueOnce({ ok: true, value: { provider: "chatgpt", source: "live", models: [{ id: "discovered-only", label: "Discovered", reasoningLevels: [] }] } });
    fireEvent.click(screen.getByRole("button", { name: "Refresh subagent account models" }));
    await screen.findByRole("option", { name: "discovered-only" });
    expect(preferences.settingsSubagent.get()?.model).toBe("");
    fireEvent.change(screen.getByRole("combobox", { name: "Subagent model" }), { target: { value: "discovered-only" } });
    fireEvent.click(consent()); expect(save().disabled).toBe(false);
  });

  it("rejects a malformed save reply without discarding the staged target", async () => {
    await load(); mount(); separate(); fireEvent.click(consent());
    const staged = preferences.settingsSubagent.get();
    request.mockResolvedValueOnce({ ok: true, value: snapshot({ ...target, consent: null }) });
    fireEvent.click(save()); await screen.findByText(/Settings were not saved/);
    expect(preferences.settingsSubagent.get()).toEqual(staged); expect(preferences.settingsSnapshot.get()?.subagent).toBeNull();
  });

  it.each([
    { ...target, consent: null }, { ...target, consent: "yes" }, { ...target, model: "bad\nmodel" }, { ...target, provider: "../provider" }, { ...target, reasoning: "high" }, [], "model", { provider: "local", consent: "allow-context-sharing" },
  ].map((subagent) => ({ subagent })))("rejects malformed subagent snapshots: %j", async ({ subagent }) => {
    await load(snapshot(target)); await load(snapshot(subagent));
    expect(preferences.settingsStatus.get()).toBe("unavailable"); expect(preferences.settingsSubagent.get()).toBeUndefined();
  });

  it("keeps older DTOs optional and omits subagent from unrelated saves", async () => {
    const value = snapshot(); delete (value as { subagent?: unknown }).subagent;
    await load(value); mount(); expect(screen.getByText(/Subagent settings are unavailable from this host/)).toBeTruthy();
    act(() => compactLayout.set(true)); request.mockResolvedValueOnce({ ok: true, value });
    await act(async () => { await preferences.saveDesktopSettings(); });
    expect(JSON.parse(request.mock.calls[1]![0].content)).not.toHaveProperty("subagent");
  });

  it("clears the subagent draft on invalidation and ignores delayed replies", async () => {
    await load(snapshot(target)); let resolve!: (value: unknown) => void;
    request.mockImplementationOnce(() => new Promise((done) => { resolve = done; }));
    const pending = preferences.loadDesktopSettings(); preferences.invalidateDesktopSettings(); resolve({ ok: true, value: snapshot(target) }); await pending;
    expect(preferences.settingsSubagent.get()).toBeUndefined();
  });
});
