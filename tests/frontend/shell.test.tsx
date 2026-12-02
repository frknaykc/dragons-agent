import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useState } from "react";
import { Inspector, Sidebar } from "../../desktop/src/Shell.js";
import { NavigationRail } from "../../desktop/src/NavigationRail.js";
import { customizationDraft } from "../../desktop/src/appearance.js";
import { hudMode, presentation, profileDialogOpen, sidebarExpanded, sidebarRight } from "../../desktop/src/presentation.js";

const entry = { id: "00000000-0000-0000-0000-000000000001", provider: "fixture", updatedAt: "2026-10-28T12:00:00.000Z" };
beforeEach(() => {
  presentation.status({ busy: false, stopped: false });
  presentation.sessionList([]);
  presentation.pinned.set([]);
  presentation.showPane(null);
  presentation.currentSession.set(null); presentation.profileList(null); hudMode.set(false); sidebarRight.set(false);
  sidebarExpanded.set(false);
  profileDialogOpen.set(false); customizationDraft.set(undefined);
});
afterEach(cleanup);

describe("Session sidebar gestures", () => {
  it("offers branch and metadata only in the clicked session's context menu", async () => {
    presentation.sessionList([{ ...entry, title: "Saved review", tags: ["review"] }]);
    presentation.currentSession.set("another-session");
    const request = vi.fn().mockResolvedValue({ ok: true, value: true });
    Object.defineProperty(window, "dragons", { configurable: true, value: { request } });
    const branch = vi.fn();
    window.addEventListener("dragons:session-branch", branch);
    try {
      render(<><Sidebar><span /></Sidebar><textarea id="prompt" /></>);
      expect(screen.queryByRole("button", { name: "Branch session" })).toBeNull();
      expect(screen.queryByRole("button", { name: "Rename / tags" })).toBeNull();
      const row = screen.getByRole("button", { name: `Resume session ${entry.id}` });
      fireEvent.contextMenu(row);
      fireEvent.click(screen.getByRole("menuitem", { name: "Rename" }));
      const dialog = screen.getByRole("dialog", { name: "Rename / tags" });
      expect((within(dialog).getByLabelText("Session title") as HTMLInputElement).value).toBe("Saved review");
      fireEvent.change(within(dialog).getByLabelText("Session title"), { target: { value: "Renamed" } });
      fireEvent.click(within(dialog).getByRole("button", { name: "Save details" }));
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
      expect(request).toHaveBeenCalledWith({ type: "session_metadata", sessionId: entry.id, title: "Renamed", tags: '["review"]' });
      expect(presentation.currentSession.get()).toBe("another-session");
      const draft = document.getElementById("prompt") as HTMLTextAreaElement;
      draft.value = "Keep this draft";
      fireEvent.contextMenu(row);
      fireEvent.click(screen.getByRole("menuitem", { name: "Branch session" }));
      expect(branch).not.toHaveBeenCalled(); expect(draft.value).toBe("Keep this draft");
      draft.value = "";
      fireEvent.contextMenu(row);
      fireEvent.click(screen.getByRole("menuitem", { name: "Branch session" }));
      expect(branch).toHaveBeenCalledTimes(1);
      expect((branch.mock.calls[0]![0] as CustomEvent).detail).toEqual({ sessionId: entry.id });
      act(() => presentation.status({ busy: true, stopped: false }));
      fireEvent.contextMenu(row);
      expect(screen.queryByRole("menuitem", { name: "Branch session" })).toBeNull();
      expect((screen.getByRole("button", { name: `Session actions ${entry.id}` }) as HTMLButtonElement).disabled).toBe(true);
    } finally { window.removeEventListener("dragons:session-branch", branch); Reflect.deleteProperty(window, "dragons"); }
  });
  it("replaces session navigation with real bot and schedule lists and preserves editor drafts across tabs", async () => {
    const request = vi.fn(async (command: { type: string }) => {
      if (command.type === "bot_list") return { ok: true, value: [{ id: entry.id, name: "Reviewer", description: "Review code", category: "Coding", provider: "fixture", model: "local", instructions: "Review only.", skills: [], createdAt: entry.updatedAt, updatedAt: entry.updatedAt }] };
      if (command.type === "providers") return { ok: true, value: [{ id: "fixture", label: "Fixture", defaultModel: "local" }] };
      if (command.type === "automation_list") return { ok: true, value: [{ id: entry.id, kind: "cron", state: "paused", schedule: "0 9 * * *", recentRuns: [] }] };
      return { ok: false };
    });
    const descriptor = Object.getOwnPropertyDescriptor(window, "dragons");
    Object.defineProperty(window, "dragons", { configurable: true, value: { request } });
    function Harness() {
      const [target, setTarget] = useState<HTMLDivElement | null>(null);
      return <><Sidebar onManagementTarget={setTarget}><span /></Sidebar><Inspector sidebarTarget={target}><span /></Inspector></>;
    }
    try {
      render(<Harness />);
      act(() => presentation.showPane("bots"));
      const bots = screen.getByRole("complementary", { name: "Bot navigation" });
      await within(bots).findByRole("button", { name: /Reviewer/ });
      expect(screen.queryByRole("searchbox", { name: "Search sessions" })).toBeNull();
      fireEvent.click(within(bots).getByRole("button", { name: /Reviewer/ }));
      expect(screen.getByRole("button", { name: "Start Chat" })).toBeTruthy();
      fireEvent.click(within(bots).getByRole("button", { name: "New Bot" }));
      expect(screen.getByRole("heading", { name: "Identity" })).toBeTruthy();
      expect(screen.queryByLabelText("Model", { exact: true })).toBeNull();
      fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Unsaved bot" } });
      fireEvent.click(screen.getByRole("button", { name: "Next" }));
      expect(screen.getByRole("heading", { name: "Intelligence" })).toBeTruthy();
      expect((screen.getByLabelText("Thinking level") as HTMLSelectElement).disabled).toBe(true);
      fireEvent.click(screen.getByRole("button", { name: "Back" }));
      act(() => presentation.showPane("automation"));
      const schedules = screen.getByRole("complementary", { name: "Schedule navigation" });
      await within(schedules).findByRole("button", { name: /Select Recurring/ });
      expect(screen.queryByRole("button", { name: "New Bot" })).toBeNull();
      fireEvent.click(within(schedules).getByRole("button", { name: "New schedule" }));
      fireEvent.change(screen.getByLabelText("Task instructions"), { target: { value: "Unsaved check" } });
      act(() => presentation.showPane("bots"));
      expect((screen.getByLabelText("Name") as HTMLInputElement).value).toBe("Unsaved bot");
      act(() => presentation.showPane("automation"));
      expect((screen.getByLabelText("Task instructions") as HTMLInputElement).value).toBe("Unsaved check");
      act(() => presentation.showPane(null));
      expect(screen.getByRole("searchbox", { name: "Search sessions" })).toBeTruthy();
      expect(request.mock.calls.every(([command]) => ["bot_list", "providers", "automation_list"].includes(command.type))).toBe(true);
    } finally {
      cleanup();
      if (descriptor) Object.defineProperty(window, "dragons", descriptor);
      else Reflect.deleteProperty(window, "dragons");
    }
  });
  it("opens profile creation as a modal without replacing the underlying workspace", () => {
    presentation.showPane("library");
    render(<><Sidebar><span /></Sidebar><Inspector><span /></Inspector></>);
    render(<NavigationRail />);
    fireEvent.click(screen.getByLabelText("Default profile · connection not loaded"));
    fireEvent.click(screen.getByRole("button", { name: "New profile" }));
    expect(screen.getByRole("dialog", { name: "New profile" })).toBeTruthy();
    expect(presentation.pane.get()).toBe("library");
    expect(document.querySelector('[aria-label="Session library"]')).toBeTruthy();
    fireEvent.keyDown(screen.getByRole("dialog", { name: "New profile" }), { key: "Escape" });
    expect(screen.queryByRole("dialog", { name: "New profile" })).toBeNull();
    expect(presentation.pane.get()).toBe("library");
  });

  it("keeps the built-in default chip visible without inventing a connected profile", () => {
    render(<NavigationRail />);
    expect(screen.getByLabelText("Default profile · connection not loaded").textContent).toBe("D");
    fireEvent.click(screen.getByLabelText("Default profile · connection not loaded"));
    const chip = screen.getByRole("radio", { name: "Switch to profile default" }) as HTMLButtonElement;
    expect(chip.textContent).toBe("D");
    expect(chip.disabled).toBe(true);
    expect(chip.getAttribute("aria-checked")).toBe("false");
    expect(screen.queryByText("Profiles unavailable")).toBeNull();
    expect(screen.queryByText("AI agent profiles")).toBeNull();
    act(() => presentation.profileList({ current: "work", names: ["work"] }));
    expect(screen.getAllByRole("radio", { name: "Switch to profile default" })).toHaveLength(1);
    expect(screen.getByRole("radio", { name: "Switch to profile work" }).getAttribute("aria-checked")).toBe("true");
    act(() => presentation.status({ busy: false, stopped: true }));
    expect(screen.getByRole("radio", { name: "Switch to profile default" }).textContent).toBe("D");
    expect(screen.queryByRole("radio", { name: "Switch to profile work" })).toBeNull();
  });

  it("renders real profile initials and delegates switching to the controller", () => {
    presentation.profileList({ current: "default", names: ["default", "work"] });
    const select = vi.fn();
    render(<><Sidebar><button id="tab-profiles" onClick={() => presentation.showPane("profiles")}>Profiles</button></Sidebar>
      <div id="profiles-list"><button data-profile-name="work" onClick={select}>controller</button></div></>);
    render(<NavigationRail />);
    fireEvent.click(screen.getByLabelText("Active profile: default"));
    expect(screen.getByRole("radio", { name: "Switch to profile default" }).getAttribute("aria-checked")).toBe("true");
    expect(screen.getByRole("radio", { name: "Switch to profile work" }).textContent).toBe("W");
    fireEvent.click(screen.getByRole("radio", { name: "Switch to profile work" }));
    expect(select).toHaveBeenCalledTimes(1);
    expect(presentation.pane.get()).not.toBe("profiles");
    act(() => presentation.status({ busy: true, stopped: false }));
    fireEvent.click(screen.getByRole("radio", { name: "Switch to profile work" }));
    expect(select).toHaveBeenCalledTimes(1);
  });

  it("toggles local layout state and preserves session Library entries", () => {
    render(<><Sidebar><span /></Sidebar><Inspector><span /></Inspector></>);
    render(<NavigationRail />);
    act(() => { presentation.attachSession("library-fixture"); presentation.attachment({ id: "attachment-1", path: "notes.md", bytes: 12, mime: "text/plain" }); });
    fireEvent.click(screen.getByRole("button", { name: "Layout editor" }));
    fireEvent.click(screen.getByRole("radio", { name: "Focus" }));
    expect(customizationDraft.get()?.layout?.panes).toEqual(["agent"]);
    fireEvent.click(screen.getByRole("button", { name: "Done" }));
    fireEvent.click(screen.getByRole("button", { name: "Library" }));
    fireEvent.click(screen.getByRole("button", { name: "Layout editor" }));
    expect(presentation.attachments.get()[0]?.path).toBe("notes.md");
    fireEvent.click(screen.getByRole("button", { name: "Done" }));
    fireEvent.click(screen.getByRole("button", { name: "Library" }));
    expect(presentation.attachments.get()[0]?.path).toBe("notes.md");
    expect(screen.getByRole("radio", { name: "Select notes.md" })).toBeTruthy();
    expect(screen.getByRole("region", { name: "Session library" })).toBeTruthy();
  });

  it("prepares an explicit new-profile command without sending or overwriting drafts", async () => {
    render(<><Sidebar><span /></Sidebar><Inspector><span /></Inspector><textarea id="prompt" defaultValue="existing draft" /></>);
    render(<NavigationRail />);
    fireEvent.click(screen.getByLabelText("Default profile · connection not loaded"));
    fireEvent.click(screen.getByRole("button", { name: "New profile" }));
    fireEvent.change(screen.getByLabelText("Profile name"), { target: { value: "../invalid" } });
    expect((screen.getByRole("button", { name: "Prepare create command" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(screen.getByLabelText("Profile name"), { target: { value: "work" } });
    fireEvent.click(screen.getByRole("button", { name: "Prepare create command" }));
    const prompt = document.getElementById("prompt") as HTMLTextAreaElement;
    expect(prompt.value).toBe("existing draft");
    expect(screen.getByRole("status").textContent).toContain("draft is not empty");
    prompt.value = "";
    fireEvent.click(screen.getByRole("button", { name: "Prepare create command" }));
    expect(prompt.value).toBe("/profile create work");
    expect(presentation.pane.get()).toBeNull();
    await waitFor(() => expect(document.activeElement).toBe(prompt));
  });

  it("filters saved sessions without changing pin membership", () => {
    const other = { ...entry, id: "00000000-0000-0000-0000-000000000002", title: "other" };
    presentation.sessionList([{ ...entry, organization: { pinned: true } }, other]);
    render(<Sidebar><span /></Sidebar>);
    fireEvent.change(screen.getByRole("searchbox", { name: "Search sessions" }), { target: { value: "OTHER" } });
    expect(screen.queryByRole("button", { name: `Resume session ${entry.id}` })).toBeNull();
    expect(screen.getByRole("button", { name: `Resume session ${other.id}` })).toBeTruthy();
    expect(presentation.sessions.get()[0]?.organization?.pinned).toBe(true);
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "" } });
    expect(screen.getByRole("button", { name: `Resume session ${entry.id}` })).toBeTruthy();
  });

  it("omits model and date metadata while searching titles and tags", () => {
    vi.useFakeTimers(); vi.setSystemTime(new Date("2026-10-30T12:00:00"));
    try {
      presentation.sessionList([{ ...entry, title: "Build search", model: "fixture-1", tags: ["ui"], updatedAt: new Date("2026-10-30T10:00:00").toISOString() },
        { ...entry, id: "00000000-0000-0000-0000-000000000002", title: "Review", model: "fixture-2", tags: ["api"], updatedAt: new Date("2026-10-29T10:00:00").toISOString() }]);
      render(<Sidebar><span /></Sidebar>);
      expect(screen.queryByText("Today")).toBeNull(); expect(screen.queryByText("fixture-1")).toBeNull();
      fireEvent.change(screen.getByRole("searchbox"), { target: { value: "ui" } });
      expect(screen.getByText("Build search")).toBeTruthy(); expect(screen.queryByText("Review")).toBeNull();
      fireEvent.change(screen.getByRole("searchbox"), { target: { value: "api" } });
      expect(screen.queryByText("Build search")).toBeNull(); expect(screen.getByText("Review")).toBeTruthy();
    } finally { vi.useRealTimers(); }
  });

  it("keeps an unsent draft when a history row is selected", () => {
    presentation.sessionList([entry]); const resume = vi.fn();
    render(<><textarea id="prompt" defaultValue="unsent" /><input id="resume-id" /><button id="resume" onClick={resume}>Resume</button><Sidebar><span /></Sidebar></>);
    fireEvent.click(screen.getByRole("button", { name: `Resume session ${entry.id}` }));
    expect(resume).not.toHaveBeenCalled(); expect(screen.getByRole("status").textContent).toContain("draft");
  });

  it("opens Tools and Library and keeps unavailable operations visibly disabled", () => {
    render(<NavigationRail />);
    fireEvent.click(screen.getByRole("button", { name: "Tools" }));
    expect(presentation.pane.get()).toBe("extensions");
    fireEvent.click(screen.getByRole("button", { name: "Library" }));
    expect(presentation.pane.get()).toBe("library");
    fireEvent.click(screen.getByLabelText("Default profile · connection not loaded"));
    expect((screen.getByRole("button", { name: "Import profiles" }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole("button", { name: "Manage gateway" }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByRole("link", { name: "Settings" }).getAttribute("href")).toBe("#/preferences");
  });

  it("renders host-persisted pins and resumes through the existing controller button", () => {
    presentation.sessionList([{ ...entry, organization: { pinned: true } }]);
    const resume = vi.fn();
    render(<><input id="resume-id" /><button id="resume" onClick={resume}>Controller resume</button><Sidebar><span /></Sidebar></>);

    const pinned = screen.getByRole("region", { name: "Pinned sessions" });
    expect(within(pinned).getByText(entry.id.slice(0, 8))).toBeTruthy();
    fireEvent.click(within(pinned).getByRole("button", { name: `Resume session ${entry.id}` }));
    expect(resume).toHaveBeenCalledTimes(1);
    expect((document.getElementById("resume-id") as HTMLInputElement).value).toBe(entry.id);
    act(() => presentation.status({ busy: true, stopped: false }));
    fireEvent.click(within(pinned).getByRole("button", { name: `Resume session ${entry.id}` }));
    expect(resume).toHaveBeenCalledTimes(1);
    act(() => presentation.sessionList([entry]));
    expect(within(pinned).getByText("No pinned sessions.")).toBeTruthy();
  });

  it("does not invent projects or sessions and clears unavailable listings", () => {
    render(<Sidebar><span /></Sidebar>);
    expect(screen.getByText("Assign a session to create a project.")).toBeTruthy();
    expect(screen.getByText("No ungrouped sessions.")).toBeTruthy();
    act(() => presentation.status({ busy: false, stopped: true }));
    expect(screen.getByText("Saved sessions unavailable.")).toBeTruthy();
  });
});
