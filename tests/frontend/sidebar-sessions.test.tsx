import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { SidebarSessions, type SessionOrganization } from "../../desktop/src/SidebarSessions.js";
import { presentation, type SavedSession } from "../../desktop/src/presentation.js";

const one = "00000000-0000-0000-0000-000000000001";
const two = "00000000-0000-0000-0000-000000000002";
const request = vi.fn();
function entry(id: string, title: string, organization?: SessionOrganization): SavedSession & { organization?: SessionOrganization } {
  return { id, title, provider: "local", model: "model-not-for-sidebar", updatedAt: "2026-01-02T00:00:00.000Z", ...(organization ? { organization } : {}) };
}
function actions(id = one) { fireEvent.keyDown(screen.getAllByRole("button", { name: `Session actions ${id}` })[0]!, { key: "Enter" }); }
beforeEach(() => {
  request.mockReset().mockResolvedValue({ ok: true, value: true });
  window.dragons = { request, events: vi.fn() };
  presentation.status({ busy: false, stopped: false });
  presentation.currentSession.set(null);
  presentation.sessions.set([entry(one, "Review changes"), entry(two, "Write tests")]);
  presentation.sessionsState.set("ready");
  const refresh = document.createElement("button"); refresh.id = "sessions-refresh"; refresh.onclick = vi.fn(); document.body.append(refresh);
});
afterEach(() => { cleanup(); document.getElementById("sessions-refresh")?.remove(); presentation.status({ busy: false, stopped: true }); });

describe("Sidebar session organization", () => {
  it("renders clean session rows and persists pins only after explicit selection", async () => {
    render(<SidebarSessions />);
    expect(screen.queryByText(/model-not-for-sidebar|2026-01-02/)).toBeNull();
    expect(screen.queryByRole("menu")).toBeNull(); actions();
    expect(request).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("menuitem", { name: "Pin session" }));
    await waitFor(() => expect(request).toHaveBeenCalledWith({ type: "session_organize", sessionId: one, content: '{"pinned":true}' }));
    expect(presentation.pinned.get()).toEqual([]);
  });
  it("opens the same actions at the pointer using the shared context menu", async () => {
    render(<SidebarSessions />);
    const row = screen.getByRole("button", { name: `Resume session ${one}` });
    fireEvent.contextMenu(row, { clientX: 30, clientY: 50 });
    const menu = await screen.findByRole("menu", { name: "Session actions" });
    expect(menu.dataset.slot).toBe("context-menu-content");
    fireEvent.click(screen.getByRole("menuitem", { name: "Pin session" }));
    await waitFor(() => expect(request).toHaveBeenCalledWith({ type: "session_organize", sessionId: one, content: '{"pinned":true}' }));
  });
  it("resumes only on row activation and opens branch review only on explicit menu selection", () => {
    const resume = vi.fn();
    const branch = vi.fn();
    window.addEventListener("dragons:session-branch", branch);
    try {
      render(<><SidebarSessions /><input id="resume-id" aria-label="Requested session" /><button id="resume" onClick={resume}>Resume request</button></>);
      const row = screen.getByRole("button", { name: `Resume session ${one}` });
      expect(screen.queryByRole("menu")).toBeNull();
      fireEvent.contextMenu(row);
      expect(resume).not.toHaveBeenCalled();
      expect(branch).not.toHaveBeenCalled();
      expect(request).not.toHaveBeenCalled();
      fireEvent.click(screen.getByRole("menuitem", { name: "Branch session" }));
      expect(branch).toHaveBeenCalledOnce();
      expect((branch.mock.calls[0]![0] as CustomEvent).detail).toEqual({ sessionId: one });
      fireEvent.click(row);
      expect(resume).toHaveBeenCalledOnce();
      expect((screen.getByLabelText("Requested session") as HTMLInputElement).value).toBe(one);
    } finally {
      window.removeEventListener("dragons:session-branch", branch);
    }
  });
  it("dismisses the pointer menu with Escape and prevents actions while the host is busy or disconnected", async () => {
    render(<SidebarSessions />);
    const row = screen.getByRole("button", { name: `Resume session ${one}` });
    fireEvent.contextMenu(row);
    fireEvent.keyDown(screen.getByRole("menu"), { key: "Escape" });
    expect(screen.queryByRole("menu")).toBeNull();
    for (const status of [{ busy: true, stopped: false }, { busy: false, stopped: true }]) {
      presentation.status(status);
      await waitFor(() => expect(row.hasAttribute("disabled")).toBe(true));
      fireEvent.contextMenu(row);
      fireEvent.click(row);
      expect(screen.queryByRole("menu")).toBeNull();
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(request).not.toHaveBeenCalled();
    }
  });
  it("requires delete confirmation and never removes the attached session", async () => {
    render(<SidebarSessions />); actions(); fireEvent.click(screen.getByRole("menuitem", { name: "Delete session" }));
    expect(request).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" })); expect(request).not.toHaveBeenCalled();
    actions(); fireEvent.click(screen.getByRole("menuitem", { name: "Delete session" }));
    fireEvent.click(screen.getByRole("button", { name: "Delete permanently" }));
    await waitFor(() => expect(request).toHaveBeenCalledWith({ type: "session_remove", sessionId: one }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    presentation.currentSession.set(one);
    actions(); fireEvent.click(screen.getByRole("menuitem", { name: "Delete session" }));
    expect(screen.getByRole("button", { name: "Delete permanently" }).hasAttribute("disabled")).toBe(true);
    expect(screen.getByText(/Switch to another session/)).toBeTruthy();
  });
  it("creates and assigns a workspace-relative project", async () => {
    render(<SidebarSessions />); actions(); fireEvent.click(screen.getByRole("menuitem", { name: "Add Project" }));
    fireEvent.change(screen.getByLabelText("Project name"), { target: { value: "Runtime" } });
    fireEvent.change(screen.getByLabelText("Workspace folder"), { target: { value: "src" } });
    fireEvent.click(screen.getByRole("button", { name: "Create and assign" }));
    await waitFor(() => expect(request).toHaveBeenCalledWith({ type: "session_organize", sessionId: one, content: '{"project":{"name":"Runtime","folder":"src"}}' }));
  });
  it("groups real sessions, selects an existing project, reviews its folder and ungroups", async () => {
    const project = { name: "Runtime", folder: "src" };
    presentation.sessions.set([entry(one, "Review changes", { project, color: "blue", icon: "code" }), entry(two, "Write tests")]);
    const review = vi.fn(); render(<SidebarSessions onReviewFolder={review} />);
    expect(screen.getByText("Runtime")).toBeTruthy();
    fireEvent.keyDown(screen.getByRole("button", { name: "Project actions Runtime" }), { key: "Enter" });
    fireEvent.click(screen.getByRole("menuitem", { name: "Review Folder" })); expect(review).toHaveBeenCalledWith("src"); expect(request).not.toHaveBeenCalled();
    actions(two); fireEvent.click(screen.getByRole("menuitem", { name: "Add Project" }));
    fireEvent.change(screen.getByLabelText("Project", { selector: "select" }), { target: { value: JSON.stringify(["Runtime", "src"]) } });
    fireEvent.click(screen.getByRole("button", { name: "Assign project" }));
    await waitFor(() => expect(request).toHaveBeenCalledWith({ type: "session_organize", sessionId: two, content: JSON.stringify({ project }) }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    actions(); fireEvent.click(screen.getByRole("menuitem", { name: "Remove from project" }));
    await waitFor(() => expect(request).toHaveBeenCalledWith({ type: "session_organize", sessionId: one, content: '{"project":null}' }));
  });
  it("keeps failed changes visible and blocks disconnected or busy actions", async () => {
    request.mockResolvedValue({ ok: false, error: { code: "INVALID_MESSAGE" } });
    render(<SidebarSessions />); actions(); fireEvent.click(screen.getByRole("menuitem", { name: "Add Project" }));
    fireEvent.change(screen.getByLabelText("Project name"), { target: { value: "Outside" } });
    fireEvent.change(screen.getByLabelText("Workspace folder"), { target: { value: "../outside" } });
    fireEvent.click(screen.getByRole("button", { name: "Create and assign" }));
    await waitFor(() => expect(screen.getAllByText(/Could not save this change/).length).toBeGreaterThan(0));
    expect(screen.getByRole("dialog")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    presentation.status({ busy: true, stopped: false });
    await waitFor(() => expect(screen.getByRole("button", { name: `Session actions ${one}` }).hasAttribute("disabled")).toBe(true));
  });
  it("persists bounded color and icon selections", async () => {
    render(<SidebarSessions />); actions();
    fireEvent.keyDown(screen.getByRole("menuitem", { name: "Color" }), { key: "ArrowRight" });
    fireEvent.click(await screen.findByRole("menuitem", { name: "blue" }));
    await waitFor(() => expect(request).toHaveBeenCalledWith({ type: "session_organize", sessionId: one, content: '{"color":"blue"}' }));
    await waitFor(() => expect(screen.getByRole("button", { name: `Session actions ${one}` }).hasAttribute("disabled")).toBe(false));
    actions(); fireEvent.keyDown(screen.getByRole("menuitem", { name: "Icon" }), { key: "ArrowRight" });
    fireEvent.click(await screen.findByRole("menuitem", { name: "star" }));
    await waitFor(() => expect(request).toHaveBeenCalledWith({ type: "session_organize", sessionId: one, content: '{"icon":"star"}' }));
  });
  it("preserves rename and exposes bounded color/icon choices", async () => {
    render(<SidebarSessions />); actions();
    expect(screen.getByRole("menuitem", { name: "Color" })).toBeTruthy();
    expect(screen.getByRole("menuitem", { name: "Icon" })).toBeTruthy();
    fireEvent.click(screen.getByRole("menuitem", { name: "Rename" }));
    fireEvent.change(screen.getByLabelText("Session title"), { target: { value: "Renamed" } });
    fireEvent.click(screen.getByRole("button", { name: "Save details" }));
    await waitFor(() => expect(request).toHaveBeenCalledWith({ type: "session_metadata", sessionId: one, title: "Renamed", tags: "[]" }));
  });
});
