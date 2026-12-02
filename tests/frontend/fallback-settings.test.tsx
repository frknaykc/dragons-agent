import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Settings } from "../../desktop/src/Settings.js";
import { presentation } from "../../desktop/src/presentation.js";
import { invalidateDesktopSettings, loadDesktopSettings, settingsSnapshot, settingsStatus } from "../../desktop/src/preferences.js";

const snapshot = {
  version: 1, revision: "a".repeat(64), profile: "isolated",
  appearance: { compactLayout: false, sidebarRight: false, hudMode: false, sidebarWidth: 224, inspectorWidth: 340 },
  defaults: { provider: "first", model: "custom-main", reasoning: "default" },
  fallback: { enabled: false, consent: null, targets: [] },
  providers: [
    { id: "first", label: "First", models: [{ id: "custom-main", reasoningLevels: [] }], fallbackModels: ["one", "two"] },
    { id: "second", label: "Second", models: [{ id: "three", reasoningLevels: [] }], fallbackModels: ["three"] },
  ],
};
const request = vi.fn();
let client: QueryClient;
async function mount(value: unknown = snapshot) {
  request.mockResolvedValueOnce({ ok: true, value });
  await loadDesktopSettings();
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={client}><MemoryRouter><Settings /><textarea aria-label="Draft" defaultValue="keep me" /></MemoryRouter></QueryClientProvider>);
  fireEvent.click(within(screen.getByRole("navigation", { name: "Settings navigation" })).getByRole("button", { name: "Fallback models" }));
}
const click = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
const saveButton = () => screen.getByRole("button", { name: "Save fallback settings" }) as HTMLButtonElement;
beforeEach(() => {
  invalidateDesktopSettings(); settingsSnapshot.set(null); settingsStatus.set("idle");
  presentation.status({ busy: false, stopped: false }); presentation.attachSession("11111111-1111-4111-8111-111111111111");
  request.mockReset();
  Object.defineProperty(window, "dragons", { configurable: true, value: { request } });
});
afterEach(() => { cleanup(); client?.clear(); invalidateDesktopSettings(); });

it("rejects malformed fallback snapshots instead of offering implicit consent or unsafe targets", async () => {
  const target = { provider: "first", model: "one" };
  for (const fallback of [null, {}, { enabled: true, consent: null, targets: [target] },
    { enabled: false, consent: "allow-context-sharing", targets: Array(4).fill(target) },
    { enabled: true, consent: "allow-context-sharing", targets: [target, target] },
    { enabled: true, consent: "allow-context-sharing", targets: [{ ...target, model: "bad\nmodel" }] },
    { enabled: true, consent: "allow-context-sharing", targets: [{ ...target, endpoint: "invalid" }] }]) {
    request.mockResolvedValueOnce({ ok: true, value: { ...snapshot, fallback } });
    await loadDesktopSettings();
    expect(settingsStatus.get()).toBe("unavailable");
    expect(settingsSnapshot.get()).toBeNull();
  }
});

it("requires explicit consent, limits targets, orders them and saves without touching the draft/session", async () => {
  await mount();
  click("Add fallback target");
  expect(screen.queryByRole("option", { name: "custom-main" })).toBeNull();
  expect(saveButton().disabled).toBe(true);
  fireEvent.click(screen.getByRole("checkbox", { name: /Allow request and context sharing/ }));
  fireEvent.click(screen.getByRole("checkbox", { name: "Enable fallback" }));
  click("Add fallback target");
  // Adding a new destination invalidates the staged consent.
  expect(screen.getByRole("checkbox", { name: /Allow request and context sharing/ }).getAttribute("aria-checked")).toBe("false");
  click("Add fallback target");
  expect((screen.getByRole("button", { name: "Add fallback target" }) as HTMLButtonElement).disabled).toBe(true);
  click("Move target 3 up");
  fireEvent.click(screen.getByRole("checkbox", { name: /Allow request and context sharing/ }));
  expect(saveButton().disabled).toBe(false);
  request.mockImplementationOnce(async (command) => ({ ok: true, value: { ...snapshot, ...JSON.parse(command.content), revision: "b".repeat(64) } }));
  click("Save fallback settings");
  await screen.findByText(/Saved to this profile/);
  const submitted = JSON.parse(request.mock.calls[1]![0].content);
  expect(submitted.fallback).toEqual({ enabled: true, consent: "allow-context-sharing", targets: [
    { provider: "first", model: "one" }, { provider: "second", model: "three" }, { provider: "first", model: "two" },
  ] });
  expect(request.mock.calls.map((call) => call[0].type)).toEqual(["settings_read", "settings_save"]);
  expect((screen.getByLabelText("Draft") as HTMLTextAreaElement).value).toBe("keep me");
  expect(presentation.currentSession.get()).toBe("11111111-1111-4111-8111-111111111111");
});

it("disables saved fallback while keeping targets, preserves edits on failure and supports discard", async () => {
  const fallback = { enabled: true, consent: "allow-context-sharing", targets: [{ provider: "first", model: "two" }] };
  await mount({ ...snapshot, fallback });
  fireEvent.click(screen.getByRole("checkbox", { name: "Enable fallback" }));
  request.mockResolvedValueOnce({ ok: false, error: { code: "RUNTIME_ERROR", message: "stale" } });
  click("Save fallback settings");
  await screen.findByText(/Settings were not saved/);
  expect(JSON.parse(request.mock.calls[1]![0].content).fallback).toEqual({ ...fallback, enabled: false });
  expect((screen.getByRole("combobox", { name: "Target 1 model" }) as HTMLSelectElement).value).toBe("two");
  click("Discard unsaved changes");
  expect(screen.getByRole("checkbox", { name: "Enable fallback" }).getAttribute("aria-checked")).toBe("true");
  click("Remove target 1");
  expect(screen.getByRole("checkbox", { name: "Enable fallback" }).getAttribute("aria-checked")).toBe("false");
  expect(saveButton().disabled).toBe(false);
});

it("provider/model changes require renewed consent and duplicate choices cannot be selected", async () => {
  await mount({ ...snapshot, fallback: { enabled: true, consent: "allow-context-sharing", targets: [{ provider: "first", model: "one" }] } });
  fireEvent.change(screen.getByRole("combobox", { name: "Target 1 model" }), { target: { value: "two" } });
  expect(saveButton().disabled).toBe(true);
  fireEvent.click(screen.getByRole("checkbox", { name: /Allow request and context sharing/ }));
  fireEvent.change(screen.getByRole("combobox", { name: "Target 1 provider" }), { target: { value: "second" } });
  expect(saveButton().disabled).toBe(true);
  click("Add fallback target");
  expect((within(screen.getByRole("combobox", { name: "Target 2 provider" })).getByRole("option", { name: "Second" }) as HTMLOptionElement).disabled).toBe(true);
  click("Add fallback target");
  expect((within(screen.getByRole("combobox", { name: "Target 3 model" })).getByRole("option", { name: "one" }) as HTMLOptionElement).disabled).toBe(true);
});

it("blocks edits and writes while busy or disconnected and hides disconnected target metadata", async () => {
  await mount(); click("Add fallback target");
  act(() => presentation.status({ busy: true, stopped: false }));
  expect(saveButton().disabled).toBe(true);
  expect((screen.getByRole("button", { name: "Add fallback target" }) as HTMLButtonElement).disabled).toBe(true);
  expect((screen.getByRole("combobox", { name: "Target 1 provider" }) as HTMLSelectElement).disabled).toBe(true);
  act(() => presentation.status({ busy: false, stopped: true }));
  expect(screen.queryByRole("combobox", { name: "Target 1 provider" })).toBeNull();
  expect(saveButton().disabled).toBe(true);
  expect(request).toHaveBeenCalledTimes(1);
});
