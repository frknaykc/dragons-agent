import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { Inspector } from "../../desktop/src/Shell.js";
import { RightSidebarToggle, RightSidebarTabs } from "../../desktop/src/RightSidebar.js";
import { presentation } from "../../desktop/src/presentation.js";

beforeEach(() => { presentation.status({ busy: false, stopped: false }); presentation.showPane(null); });
afterEach(cleanup);

it("starts closed and reopens the last selected workspace tab without changing a draft", () => {
  const navigate = vi.fn((pane: string) => presentation.showPane(pane));
  render(<><RightSidebarToggle /><RightSidebarTabs onNavigate={navigate} /><Inspector><span>controller content</span></Inspector>
    <button id="tab-files" onClick={() => navigate("files")}>Controller Files</button>
    <button id="tab-git" onClick={() => navigate("git")}>Controller Git</button><textarea defaultValue="unsent" /></>);
  const toggle = screen.getByRole("button", { name: "Open right sidebar" });
  expect(toggle.getAttribute("aria-expanded")).toBe("false");
  expect(screen.queryByRole("complementary", { name: "Workspace panes" })).toBeNull();
  fireEvent.click(toggle);
  expect(presentation.pane.get()).toBe("files");
  expect(screen.getByRole("complementary", { name: "Workspace panes" }).classList.contains("workspace-page-content")).toBe(false);
  // The inspector owns another mounted tab strip; select this isolated one explicitly.
  fireEvent.mouseDown(screen.getAllByRole("tab", { name: "Review" })[0]!);
  expect(presentation.pane.get()).toBe("git");
  fireEvent.click(screen.getByRole("button", { name: "Close right sidebar" }));
  expect(presentation.pane.get()).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Open right sidebar" }));
  expect(presentation.pane.get()).toBe("git");
  expect((screen.getByRole("textbox") as HTMLTextAreaElement).value).toBe("unsent");
});

it("provides exactly three keyboard navigable tabs, with no Agent Activity destination", async () => {
  const navigate = vi.fn((pane: string) => presentation.showPane(pane));
  presentation.showPane("files");
  render(<RightSidebarTabs onNavigate={navigate} />);
  expect(screen.getAllByRole("tab").map((tab) => tab.textContent)).toEqual(["Files", "Review", "Branch"]);
  screen.getByRole("tab", { name: "Files" }).focus();
  fireEvent.keyDown(screen.getByRole("tab", { name: "Files" }), { key: "ArrowRight" });
  await waitFor(() => expect(navigate).toHaveBeenLastCalledWith("git"));
  expect(document.activeElement).toBe(screen.getByRole("tab", { name: "Review" }));
  act(() => presentation.status({ busy: false, stopped: true }));
  expect(screen.getAllByRole("tab").every((tab) => (tab as HTMLButtonElement).disabled)).toBe(true);
});
