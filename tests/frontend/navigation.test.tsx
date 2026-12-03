import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter, useLocation, useNavigate } from "react-router";
import { NavigationRail } from "../../desktop/src/NavigationRail.js";
import { WindowTitlebar } from "../../desktop/src/WindowTitlebar.js";
import { presentation, sidebarCollapsed, sidebarExpanded } from "../../desktop/src/presentation.js";
import { ShellPanels } from "../../desktop/src/ShellPanels.js";
import { Sidebar } from "../../desktop/src/Shell.js";

beforeEach(() => {
  presentation.status({ busy: false, stopped: false });
  presentation.showPane(null); presentation.currentSession.set(null); presentation.tools.set([]); presentation.profiles.set(null);
  sidebarCollapsed.set(false); sidebarExpanded.set(false);
});
afterEach(cleanup);

function Chrome() {
  const location = useLocation();
  const navigate = useNavigate();
  return <><WindowTitlebar secondary={location.pathname === "/"} workspace={location.pathname === "/"} />
    <button onClick={() => navigate("/preferences")}>Preferences fixture</button>
    <output aria-label="Route">{location.pathname}</output></>;
}

describe("Icon rail and window navigation", () => {
  it("uses the shared navigation icon size and no redundant Home heading", () => {
    render(<><NavigationRail /><Sidebar><span /></Sidebar></>);
    for (const icon of document.querySelectorAll(".rail-button svg")) {
      expect(icon.getAttribute("width")).toBe("var(--icon-navigation)");
      expect(icon.getAttribute("height")).toBe("var(--icon-navigation)");
    }
    expect(screen.queryByRole("heading", { name: "Home" })).toBeNull();
    expect(screen.getByRole("button", { name: "New session" })).toBeTruthy();
  });

  it("orders the rail destinations, labels every icon and keeps profile identity at the bottom", async () => {
    render(<NavigationRail />);
    const buttons = document.querySelectorAll(".rail-destinations button, .rail-destinations a");
    expect(Array.from(buttons, (button) => button.getAttribute("aria-label"))).toEqual([
      "Home", "Tools", "Library", "Bots", "Schedules", "Statistics", "Terminal", "Layout editor", "Settings",
    ]);
    expect(screen.getByRole("button", { name: "Home" }).getAttribute("aria-current")).toBe("page");
    fireEvent.click(screen.getByRole("button", { name: "Tools" }));
    expect(presentation.pane.get()).toBe("extensions");
    fireEvent.keyDown(screen.getByRole("button", { name: "Tools" }), { key: "End" });
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("link", { name: "Settings" })));
    expect(document.querySelector(".rail-profile > button")?.textContent).toBe("D");
  });

  it("goes back/forward across local panes and Settings without changing session or draft", () => {
    presentation.currentSession.set("fixture-session");
    render(<MemoryRouter><Chrome /><textarea id="prompt" defaultValue="preserved draft" /></MemoryRouter>);
    const back = screen.getByRole("button", { name: "Go back" });
    const forward = screen.getByRole("button", { name: "Go forward" });
    expect((back as HTMLButtonElement).disabled).toBe(true);
    act(() => presentation.showPane("extensions"));
    act(() => presentation.showPane("library"));
    fireEvent.click(back);
    expect(presentation.pane.get()).toBe("extensions");
    fireEvent.click(forward);
    expect(presentation.pane.get()).toBe("library");
    fireEvent.click(screen.getByRole("button", { name: "Preferences fixture" }));
    expect(screen.getByLabelText("Route").textContent).toBe("/preferences");
    fireEvent.click(back);
    expect(screen.getByLabelText("Route").textContent).toBe("/");
    expect(presentation.pane.get()).toBe("library");
    fireEvent.click(back);
    act(() => presentation.showPane("terminal"));
    expect((forward as HTMLButtonElement).disabled).toBe(true);
    expect(presentation.currentSession.get()).toBe("fixture-session");
    expect((document.getElementById("prompt") as HTMLTextAreaElement).value).toBe("preserved draft");
  });

  it("does not consume history when a controller destination is temporarily disabled", () => {
    const fixture = (disabled: boolean) => <MemoryRouter><Chrome /><button id="tab-skills" disabled={disabled} onClick={() => presentation.showPane("skills")}>Skills fixture</button></MemoryRouter>;
    const view = render(fixture(true));
    act(() => presentation.showPane("skills"));
    act(() => presentation.showPane("library"));
    fireEvent.click(screen.getByRole("button", { name: "Go back" }));
    expect(presentation.pane.get()).toBe("library");
    view.rerender(fixture(false));
    fireEvent.click(screen.getByRole("button", { name: "Go back" }));
    expect(presentation.pane.get()).toBe("skills");
  });

  it("toggles only the secondary sidebar and disables its control on full-width pages", () => {
    const view = render(<MemoryRouter><WindowTitlebar secondary workspace /></MemoryRouter>);
    fireEvent.click(screen.getByRole("button", { name: "Collapse sidebar" }));
    expect(sidebarCollapsed.get()).toBe(true);
    view.rerender(<MemoryRouter><WindowTitlebar secondary={false} workspace /></MemoryRouter>);
    expect((screen.getByRole("button", { name: "Expand sidebar" }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByRole("button", { name: "Open right sidebar" })).toBeTruthy();
  });

  it("shows captured execution output rather than inventing an interactive terminal", () => {
    presentation.showPane("terminal");
    render(<ShellPanels onNavigate={vi.fn()} />);
    expect(screen.getByRole("region", { name: "Terminal output" }).textContent).toContain("An interactive shell is not available");
    expect(screen.queryByRole("textbox")).toBeNull();
  });
});
