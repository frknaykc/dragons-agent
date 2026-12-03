import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act, cleanup, render } from "@testing-library/react";
import { PanelResize } from "../../desktop/src/PanelResize.js";
import { compactLayout, hudMode, inspectorWidth, presentation, sidebarRight, sidebarWidth } from "../../desktop/src/presentation.js";
import { discardDesktopSettings, invalidateDesktopSettings, loadDesktopSettings, saveDesktopSettings, settingsDefaults, settingsError, settingsSnapshot, settingsStatus } from "../../desktop/src/preferences.js";

const appearance = { compactLayout: true, sidebarRight: true, hudMode: false, sidebarWidth: 260, inspectorWidth: 420 };
const defaults = { provider: "fixture", model: "fixture-model", reasoning: "default" };
const snapshot = { version: 1, revision: "a".repeat(64), profile: "isolated", appearance, defaults, providers: [{ id: "fixture", label: "Fixture", models: [{ id: "fixture-model", reasoningLevels: ["low", "high"] }] }] };
const request = vi.fn();
beforeEach(() => {
  invalidateDesktopSettings(); settingsSnapshot.set(null); settingsDefaults.set(null);
  settingsStatus.set("idle"); settingsError.set("");
  compactLayout.set(false); sidebarRight.set(false); hudMode.set(false); sidebarWidth.set(240); inspectorWidth.set(340);
  presentation.status({ busy: false, stopped: false });
  request.mockReset();
  Object.defineProperty(window, "dragons", { configurable: true, value: { request } });
});
afterEach(() => { cleanup(); invalidateDesktopSettings(); Reflect.deleteProperty(window, "dragons"); });

it("discards a sidebar resize without overwriting saved preferences", async () => {
  request.mockResolvedValue({ ok: true, value: snapshot });
  await loadDesktopSettings();
  render(<PanelResize kind="sidebar" enabled side={<aside />}><main /></PanelResize>);
  act(() => sidebarWidth.set(240));
  expect(sidebarWidth.get()).toBe(240);
  expect(document.documentElement.style.getPropertyValue("--sidebar-width")).toBe("240px");
  discardDesktopSettings();
  expect(sidebarWidth.get()).toBe(260);
  expect(request).toHaveBeenCalledTimes(1);
});

it("hydrates host profile appearance and shared resize state, then discards unsaved widths", async () => {
  request.mockResolvedValue({ ok: true, value: snapshot });
  await loadDesktopSettings();
  expect(compactLayout.get()).toBe(true); expect(sidebarWidth.get()).toBe(260);
  render(<PanelResize kind="inspector" enabled reverse side={<aside />}><main /></PanelResize>);
  expect(document.documentElement.style.getPropertyValue("--inspector-width")).toBe("420px");
  act(() => inspectorWidth.set(520)); expect(inspectorWidth.get()).toBe(520);
  discardDesktopSettings(); expect(inspectorWidth.get()).toBe(420);
  expect(request).toHaveBeenCalledTimes(1);
});

it("explicitly saves current widths and supported defaults without running or changing a session", async () => {
  request.mockResolvedValueOnce({ ok: true, value: snapshot }); await loadDesktopSettings();
  sidebarWidth.set(300); settingsDefaults.set({ ...defaults, reasoning: "high" });
  request.mockResolvedValueOnce({ ok: true, value: { ...snapshot, revision: "b".repeat(64), appearance: { ...appearance, sidebarWidth: 300 }, defaults: { ...defaults, reasoning: "high" } } });
  await saveDesktopSettings();
  expect(request.mock.calls[1]![0]).toEqual({ type: "settings_save", revision: snapshot.revision, content: JSON.stringify({ appearance: { ...appearance, sidebarWidth: 300 }, defaults: { ...defaults, reasoning: "high" } }) });
  expect(settingsSnapshot.get()?.revision).toBe("b".repeat(64)); expect(settingsError.get()).toBe("");
  expect(request).toHaveBeenCalledTimes(2);
});

it("preserves unsaved edits on conflict and never silently retries a write", async () => {
  request.mockResolvedValueOnce({ ok: true, value: snapshot }); await loadDesktopSettings(); sidebarWidth.set(300);
  request.mockResolvedValueOnce({ ok: false, error: { code: "invalid_input", message: "stale" } });
  await saveDesktopSettings();
  expect(sidebarWidth.get()).toBe(300); expect(settingsSnapshot.get()?.revision).toBe(snapshot.revision);
  expect(settingsError.get()).toMatch(/not saved/i); expect(request).toHaveBeenCalledTimes(2);
});

it("ignores stale hydration after disconnect and preserves appearance edited during loading", async () => {
  let resolve!: (value: unknown) => void;
  request.mockImplementationOnce(() => new Promise((done) => { resolve = done; }));
  const loading = loadDesktopSettings(); compactLayout.set(true); sidebarWidth.set(310);
  resolve({ ok: true, value: snapshot }); await loading;
  expect(sidebarWidth.get()).toBe(310);
  request.mockImplementationOnce(() => new Promise((done) => { resolve = done; }));
  const stale = loadDesktopSettings(); invalidateDesktopSettings();
  resolve({ ok: true, value: { ...snapshot, appearance: { ...appearance, sidebarWidth: 280 } } }); await stale;
  expect(sidebarWidth.get()).toBe(310);
});

it("rejects malformed snapshots and prevents writes while busy or disconnected", async () => {
  request.mockResolvedValueOnce({ ok: true, value: { ...snapshot, appearance: { ...appearance, inspectorWidth: 9000 } } });
  await loadDesktopSettings(); expect(settingsSnapshot.get()).toBeNull(); expect(inspectorWidth.get()).toBe(340);
  request.mockResolvedValueOnce({ ok: true, value: snapshot }); await loadDesktopSettings();
  presentation.status({ busy: true, stopped: false }); await saveDesktopSettings();
  presentation.status({ busy: false, stopped: true }); await saveDesktopSettings();
  expect(request).toHaveBeenCalledTimes(2);
});
