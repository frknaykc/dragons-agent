import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Workspace } from "../../desktop/src/Workspace.js";
import { customizationDraft, setCustomization } from "../../desktop/src/appearance.js";
import { presentation } from "../../desktop/src/presentation.js";
import { PRESETS } from "../../desktop/src/layout.js";

vi.mock("../../desktop/renderer.js", () => ({}));
beforeEach(() => {
  customizationDraft.set(undefined); presentation.showPane(null); presentation.status({ busy: false, stopped: false });
  Object.defineProperty(window, "dragons", { configurable: true, value: { request: vi.fn().mockResolvedValue({ ok: false }) } });
});
afterEach(() => { cleanup(); customizationDraft.set(undefined); Reflect.deleteProperty(window, "dragons"); });

it("applies presets to the actual workspace without unmounting the composer, approvals or controller panels", async () => {
  const { container } = render(<div className="desktop-app"><Workspace /></div>);
  const prompt = document.getElementById("prompt") as HTMLTextAreaElement;
  prompt.value = "preserve draft";
  const approval = document.getElementById("approval");
  const board = document.getElementById("kanban-board");
  const workspace = container.querySelector(".workspace") as HTMLElement;
  await act(async () => { setCustomization("layout", PRESETS[3]!.layout); });
  expect(workspace.classList.contains("arranged-workspace")).toBe(true);
  expect(workspace.style.getPropertyValue("--layout-terminal-column")).toBe("1 / -1");
  expect(screen.getByRole("region", { name: "Docked terminal output" }).textContent).toContain("No interactive shell");
  act(() => setCustomization("layout", PRESETS[2]!.layout));
  expect(workspace.dataset.layoutSessions).toBe("false");
  expect(screen.queryByRole("region", { name: "Docked terminal output" })).toBeNull();
  expect(document.getElementById("prompt")).toBe(prompt); expect(prompt.value).toBe("preserve draft");
  expect(document.getElementById("approval")).toBe(approval); expect(document.getElementById("kanban-board")).toBe(board);
  act(() => presentation.showPane("files"));
  expect(workspace.style.getPropertyValue("--layout-inspector-column")).toBe("2");
  expect(container.querySelector(".inspector")?.hasAttribute("hidden")).toBe(false);
  act(() => presentation.showPane("extensions"));
  expect(workspace.classList.contains("workspace-page")).toBe(true);
  expect(workspace.classList.contains("arranged-workspace")).toBe(false);
  act(() => { presentation.showPane(null); setCustomization("interfaceMode", "simple"); });
  expect(workspace.dataset.layoutPreset).toBe("basic");
  expect(workspace.dataset.layoutSessions).toBe("true");
  expect(document.getElementById("prompt")).toBe(prompt);
});
