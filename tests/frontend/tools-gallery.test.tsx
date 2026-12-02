import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { ShellPanels } from "../../desktop/src/ShellPanels.js";
import { presentation } from "../../desktop/src/presentation.js";

beforeEach(() => {
  presentation.status({ busy: false, stopped: false });
  presentation.showPane("extensions");
});
afterEach(cleanup);

describe("Tools workspace gallery", () => {
  it("shows existing Desktop destinations, not an invented installation catalog", () => {
    render(<ShellPanels onNavigate={vi.fn()} />);
    expect(screen.getAllByRole("article")).toHaveLength(6);
    expect(screen.getByRole("radio", { name: "All 6" }).getAttribute("aria-checked")).toBe("true");
    expect(screen.queryByText("Enabled", { exact: true })).toBeNull();
    expect(screen.queryByRole("button", { name: /Enable tool|Add tool/ })).toBeNull();
    expect(screen.getByText(/Opening a view does not grant tool permissions/)).toBeTruthy();
  });

  it("filters and sorts real destinations, with a recoverable empty state", () => {
    render(<ShellPanels onNavigate={vi.fn()} />);
    fireEvent.click(screen.getByRole("radio", { name: "Knowledge 2" }));
    expect(screen.getAllByRole("article")).toHaveLength(2);
    expect(screen.queryByRole("article", { name: "Workspace files" })).toBeNull();
    fireEvent.change(screen.getByRole("searchbox", { name: "Search tools" }), { target: { value: "SKILLS" } });
    expect(screen.getAllByRole("article")).toHaveLength(1);
    fireEvent.change(screen.getByRole("searchbox", { name: "Search tools" }), { target: { value: "nonexistent" } });
    expect(screen.getByRole("status").textContent).toContain("No matching tools");
    fireEvent.click(screen.getByRole("button", { name: "Clear filters" }));
    expect(screen.getAllByRole("article")).toHaveLength(6);
    fireEvent.change(screen.getByRole("combobox", { name: "Sort tools" }), { target: { value: "name" } });
    expect(within(screen.getAllByRole("article")[0]!).getByRole("heading").textContent).toBe("MCP servers");
  });

  it("only delegates navigation and disables host destinations on disconnection", () => {
    const navigate = vi.fn();
    render(<ShellPanels onNavigate={navigate} />);
    fireEvent.click(screen.getByRole("button", { name: "Open Workspace files" }));
    fireEvent.click(screen.getByRole("button", { name: "Open Skills" }));
    expect(navigate.mock.calls).toEqual([["files"], ["skills"]]);
    act(() => presentation.status({ busy: false, stopped: true }));
    expect((screen.getByRole("button", { name: "Open Skills" }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole("button", { name: "Browse workspace files" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Open Skills" }));
    expect(navigate).toHaveBeenCalledTimes(2);
  });
});
