import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { ShellPanels } from "../../desktop/src/ShellPanels.js";
import { NavigationRail } from "../../desktop/src/NavigationRail.js";
import { customizationDraft, setCustomization } from "../../desktop/src/appearance.js";
import { loadDesktopSettings, saveDesktopLayout, settingsDefaults, settingsError, settingsNotice, settingsSnapshot, settingsStatus, invalidateDesktopSettings } from "../../desktop/src/preferences.js";
import { layoutStyle, PRESETS } from "../../desktop/src/layout.js";
import { presentation } from "../../desktop/src/presentation.js";
import { parseDesktopCustomization } from "../../src/desktop-appearance.js";

const request = vi.fn();
const snapshot = { version: 1 as const, revision: "a".repeat(64), profile: "fixture", appearance: { compactLayout: false, sidebarRight: false, hudMode: false, sidebarWidth: 224, inspectorWidth: 340 }, defaults: { provider: "fixture", model: "fixture-model", reasoning: "default" }, providers: [] };
beforeEach(() => {
  invalidateDesktopSettings(); settingsSnapshot.set(null); settingsStatus.set("ready"); settingsError.set(""); settingsNotice.set("");
  request.mockReset(); Object.defineProperty(window, "dragons", { configurable: true, value: { request } });
  presentation.showPane(null); presentation.status({ busy: false, stopped: false });
  customizationDraft.set(undefined);
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); customizationDraft.set(undefined); invalidateDesktopSettings(); Reflect.deleteProperty(window, "dragons"); });

it("opens a centered layout dialog without replacing the current pane and closes with Done", () => {
  presentation.showPane("files");
  render(<><NavigationRail /><ShellPanels onNavigate={() => {}} /></>);
  fireEvent.click(screen.getByRole("button", { name: "Layout editor" }));
  expect(screen.getByRole("dialog", { name: "Layouts" })).toBeTruthy();
  expect(presentation.pane.get()).toBe("files");
  const deck = screen.getByRole("radio", { name: "Terminal deck" });
  expect(deck.querySelector('[data-pane="terminal"]')?.textContent).toBe("Terminal");
  expect(deck.querySelector('[data-pane="sessions"]')?.textContent).toBe("Sessions");
  fireEvent.click(screen.getByRole("button", { name: "Done" }));
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(presentation.pane.get()).toBe("files");
});

it("accepts bounded persisted arrangements while preserving legacy customization omission", () => {
  expect(parseDesktopCustomization({ theme: "mono" })).toEqual({ theme: "mono" });
  expect(parseDesktopCustomization({ layout: { preset: "custom", panes: ["sessions", "agent", "terminal"], columns: 2 }, layoutTemplates: [] })).toEqual({ layout: { preset: "custom", panes: ["sessions", "agent", "terminal"], columns: 2 }, layoutTemplates: [] });
});

it("accepts real template names and rejects control characters, duplicates and over-bound collections", () => {
  const entry = { name: "My focus 1", layout: PRESETS[2]!.layout };
  expect(parseDesktopCustomization({ layoutTemplates: [entry] })).toEqual({ layoutTemplates: [entry] });
  for (const name of ["", " ", "x".repeat(41), "a\nb", "a\u0000b"]) expect(() => parseDesktopCustomization({ layoutTemplates: [{ ...entry, name }] })).toThrow();
  expect(() => parseDesktopCustomization({ layoutTemplates: [entry, entry] })).toThrow();
  expect(() => parseDesktopCustomization({ layoutTemplates: Array.from({ length: 7 }, (_, i) => ({ ...entry, name: String(i) })) })).toThrow();
});

it.each([
  { preset: "custom", columns: 4, panes: ["agent"] },
  { preset: "custom", columns: 1, panes: ["terminal"] },
  { preset: "custom", columns: 1, panes: ["agent", "agent"] },
  { preset: "custom", columns: 1, panes: ["agent", "shell"] },
  { preset: "unknown", columns: 1, panes: ["agent"] },
  { preset: "focus", columns: 1, panes: ["agent"], command: "extra" },
])("rejects unsafe or malformed layout %j", (layout) => expect(() => parseDesktopCustomization({ layout })).toThrow());

function openEditor() {
  render(<><NavigationRail /><ShellPanels onNavigate={() => {}} /></>);
  fireEvent.click(screen.getByRole("button", { name: "Layout editor" }));
}
it("supports presets, reorder handles, keyboard alternatives, pane add/remove and Simple/Advanced", () => {
  openEditor();
  fireEvent.click(screen.getByRole("radio", { name: "Quad" }));
  expect(customizationDraft.get()?.layout?.panes).toEqual(["sessions", "agent", "terminal", "inspector"]);
  fireEvent.click(screen.getByRole("button", { name: "Move Sessions later" }));
  expect(customizationDraft.get()?.layout?.panes[0]).toBe("agent");
  expect(screen.getByRole("button", { name: "Reorder Terminal output" }).getAttribute("aria-describedby")).toBeTruthy();
  // The pointer path is exercised against the real Electron window in providers-layout.spec.ts.
  fireEvent.click(screen.getByRole("button", { name: "Move Terminal output earlier" }));
  fireEvent.click(screen.getByRole("button", { name: "Move Terminal output earlier" }));
  expect(customizationDraft.get()?.layout?.panes[0]).toBe("terminal");
  fireEvent.click(screen.getByRole("button", { name: "Remove Terminal output" }));
  fireEvent.click(screen.getByRole("button", { name: "Add Terminal output" }));
  expect(customizationDraft.get()?.layout?.panes.at(-1)).toBe("terminal");
  expect((screen.getByRole("button", { name: "Remove Conversation" }) as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(screen.getByRole("radio", { name: /^Simple/ }));
  expect(customizationDraft.get()?.interfaceMode).toBe("simple");
  expect(document.querySelectorAll(".layout-pane-tile")).toHaveLength(2);
  fireEvent.click(screen.getByRole("radio", { name: /^Advanced/ }));
  expect(document.querySelectorAll(".layout-pane-tile")).toHaveLength(4);
  expect(request).not.toHaveBeenCalled();
});

it("removes the currently open inspector when a preset excludes it", () => {
  presentation.showPane("files"); openEditor();
  expect(presentation.pane.get()).toBe("files");
  fireEvent.click(screen.getByRole("radio", { name: "Focus" }));
  expect(presentation.pane.get()).toBeNull();
});

it("adds and reapplies templates, resets without deleting them, and deletes explicitly", () => {
  openEditor(); fireEvent.click(screen.getByRole("radio", { name: "Focus" }));
  fireEvent.change(screen.getByRole("textbox", { name: "Template name" }), { target: { value: "My focus 1" } });
  fireEvent.click(screen.getByRole("button", { name: "Add template" }));
  expect(customizationDraft.get()?.layoutTemplates).toHaveLength(1);
  fireEvent.click(screen.getByRole("button", { name: "Reset" }));
  expect(customizationDraft.get()?.layout).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Apply My focus 1" }));
  expect(customizationDraft.get()?.layout?.panes).toEqual(["agent"]);
  fireEvent.click(screen.getByRole("button", { name: "Delete template My focus 1" }));
  expect(customizationDraft.get()?.layoutTemplates).toEqual([]);
});

it("saves only layout fields via revision-checked IPC and restores them on reload", async () => {
  settingsSnapshot.set(snapshot);
  settingsDefaults.set({ ...snapshot.defaults, model: "unsaved-model" });
  setCustomization("theme", "mono"); setCustomization("layout", PRESETS[3]!.layout);
  setCustomization("layoutTemplates", [{ name: "My deck", layout: PRESETS[3]!.layout }]);
  let saved = snapshot;
  request.mockImplementation(async (input) => {
    if (input.type === "settings_save") saved = { ...snapshot, ...JSON.parse(input.content), revision: "b".repeat(64) };
    return { ok: true, value: saved };
  });
  const connectionsChanged = vi.fn();
  window.addEventListener("dragons:connections-changed", connectionsChanged, { once: true });
  expect(await saveDesktopLayout()).toBe(true);
  expect(connectionsChanged).toHaveBeenCalledTimes(1);
  const sent = JSON.parse(request.mock.calls[0]![0].content);
  expect(request.mock.calls[0]![0].revision).toBe(snapshot.revision);
  expect(sent.appearance.customization.theme).toBeUndefined();
  expect(sent.defaults.model).toBe("fixture-model");
  expect(customizationDraft.get()?.theme).toBe("mono");
  expect(settingsDefaults.get()?.model).toBe("unsaved-model");
  customizationDraft.set(undefined); await loadDesktopSettings();
  expect(customizationDraft.get()?.layout).toEqual(PRESETS[3]!.layout);
  expect(customizationDraft.get()?.layoutTemplates?.[0]?.name).toBe("My deck");
});

it("preserves preview on save conflict, blocks busy writes, and ignores late replies", async () => {
  settingsSnapshot.set(snapshot); setCustomization("layout", PRESETS[2]!.layout);
  request.mockResolvedValue({ ok: false });
  expect(await saveDesktopLayout()).toBe(false);
  expect(settingsError.get()).toContain("not saved"); expect(customizationDraft.get()?.layout).toEqual(PRESETS[2]!.layout);
  presentation.status({ busy: true, stopped: false }); expect(await saveDesktopLayout()).toBe(false);
  expect(request).toHaveBeenCalledTimes(1);
  presentation.status({ busy: false, stopped: false });
  let reply!: (value: unknown) => void;
  request.mockImplementation(() => new Promise((resolve) => { reply = resolve; }));
  const pending = saveDesktopLayout(); invalidateDesktopSettings();
  reply({ ok: true, value: { ...snapshot, revision: "c".repeat(64) } });
  expect(await pending).toBe(false); expect(settingsSnapshot.get()?.revision).toBe(snapshot.revision);
});

it("maps live panes to CSS grid cells with a full-width terminal deck and protected composer row", () => {
  expect(layoutStyle(PRESETS[2]!.layout)).toMatchObject({ "--layout-agent-column": "1 / -1", "--layout-chat-row": "1", "--layout-composer-row": "2" });
  expect(layoutStyle(PRESETS[3]!.layout)).toMatchObject({ "--layout-terminal-column": "1 / -1", "--layout-terminal-row": "3 / span 2" });
});
