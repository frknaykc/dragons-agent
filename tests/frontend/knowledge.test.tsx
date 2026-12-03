import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryPanel, SkillsPanel } from "../../desktop/src/KnowledgePanels.js";
import { presentation } from "../../desktop/src/presentation.js";
import type { DesktopCommand } from "../../dist/desktop/bridge.js";

const revision = "a".repeat(64);
const memory = { id: "memory-1", kind: "memory", scope: "USER", title: "Prefer tests", preview: "Prefer focused tests.", source: "MANUAL", createdAt: "2026-10-28T12:00:00.000Z", content: "Prefer focused tests.", revision, redacted: false };
const project = { ...memory, id: "memory-2", scope: "PROJECT", title: "Project convention", preview: "Use pnpm.", content: "Use pnpm." };
const skill = { id: "review", kind: "skill", scope: "PROJECT", title: "Review checklist", preview: "Review guidance", source: ".dragons/skills/review/SKILL.md", content: "---\nname: Review checklist\ndescription: Review guidance\n---\nReview tests.\n", revision, redacted: false, modifiedAt: "2026-10-28T12:00:00.000Z" };
let items: typeof memory[];
let request: ReturnType<typeof vi.fn>;
beforeEach(() => {
  presentation.status({ busy: false, stopped: false });
  presentation.currentSession.set(null); presentation.profileList({ current: "default", names: ["default", "other"] });
  items = [memory, project];
  request = vi.fn(async (command: DesktopCommand) => {
    if (command.type === "knowledge_list") return { ok: true, value: { items: command.kind === "skill" ? [skill] : items, truncated: false } };
    if (command.type === "knowledge_read") return { ok: true, value: command.kind === "skill" ? skill : items.find((item) => item.id === command.id) };
    if (command.type === "knowledge_create" || command.type === "knowledge_edit") return { ok: true, value: { ...memory, scope: command.scope, content: command.content, revision: "b".repeat(64) } };
    if (command.type === "knowledge_remove") { items = items.filter((item) => item.id !== command.id); return { ok: true, value: { removed: true } }; }
    return { ok: false, error: { code: "INVALID_MESSAGE", message: "Unsupported." } };
  });
  Object.defineProperty(window, "dragons", { value: { request, events: vi.fn(async () => []) }, configurable: true });
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe("Desktop knowledge management", () => {
  it("searches real cards grouped by scope without invented timestamps or categories", async () => {
    render(<MemoryPanel />);
    await screen.findByRole("button", { name: /Prefer tests/ });
    expect(screen.getByRole("region", { name: "USER memory" })).toBeTruthy();
    expect(screen.getByRole("region", { name: "PROJECT memory" })).toBeTruthy();
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "PNPM" } });
    expect(screen.queryByRole("button", { name: /Prefer tests/ })).toBeNull();
    expect(screen.getByRole("button", { name: /Project convention/ })).toBeTruthy();
    expect(request.mock.calls.every(([command]) => command.type === "knowledge_list")).toBe(true);
  });

  it("edits through a revision-checked explicit Save and removes only after confirmation", async () => {
    render(<MemoryPanel />);
    fireEvent.click(await screen.findByRole("button", { name: /Prefer tests/ }));
    await screen.findByRole("button", { name: "Edit memory" });
    fireEvent.click(screen.getByRole("button", { name: "Edit memory" }));
    fireEvent.change(screen.getByLabelText("Memory content"), { target: { value: "Prefer isolated tests." } });
    expect(request.mock.calls.some(([command]) => command.type === "knowledge_edit")).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Save memory" }));
    await screen.findByText("Saved.");
    expect(request).toHaveBeenCalledWith({ type: "knowledge_edit", kind: "memory", scope: "USER", id: memory.id, revision, content: "Prefer isolated tests." });
    fireEvent.click(screen.getByRole("button", { name: "Remove memory" }));
    expect(request.mock.calls.some(([command]) => command.type === "knowledge_remove")).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Confirm remove" }));
    await screen.findByText("Removed.");
    expect(request).toHaveBeenCalledWith({ type: "knowledge_remove", kind: "memory", scope: "USER", id: memory.id, revision: "b".repeat(64) });
  });

  it("creates PROJECT memory with host-generated identity, not a renderer workspace path", async () => {
    render(<MemoryPanel />); await screen.findByRole("button", { name: /Prefer tests/ });
    fireEvent.click(screen.getByRole("button", { name: "New memory" }));
    fireEvent.change(screen.getByLabelText("Scope"), { target: { value: "PROJECT" } });
    fireEvent.change(screen.getByLabelText("Memory content"), { target: { value: "Use pnpm for this project." } });
    fireEvent.click(screen.getByRole("button", { name: "Save memory" }));
    await screen.findByText("Saved.");
    expect(request).toHaveBeenCalledWith({ type: "knowledge_create", kind: "memory", scope: "PROJECT", id: "", content: "Use pnpm for this project." });
  });

  it("displays real skill source and file timestamp and submits edited Markdown", async () => {
    render(<SkillsPanel />);
    fireEvent.click(await screen.findByRole("button", { name: /Review checklist/ }));
    await screen.findByRole("button", { name: "Edit skill" });
    expect(screen.getByText("File modified")).toBeTruthy(); expect(screen.queryByText("Created")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Edit skill" }));
    const content = skill.content.replace("Review tests.", "Review affected tests.");
    fireEvent.change(screen.getByLabelText("Skill document"), { target: { value: content } });
    fireEvent.click(screen.getByRole("button", { name: "Save skill" }));
    await waitFor(() => expect(request).toHaveBeenCalledWith({ type: "knowledge_edit", kind: "skill", scope: "PROJECT", id: "review", content, revision }));
  });

  it("disables busy/disconnected controls and ignores a detached pending reply", async () => {
    let resolve!: (value: unknown) => void;
    request.mockImplementationOnce(() => new Promise((done) => { resolve = done; }));
    const { rerender } = render(<MemoryPanel />);
    expect((screen.getByRole("button", { name: "New memory" }) as HTMLButtonElement).disabled).toBe(true);
    rerender(<MemoryPanel active={false} />);
    await act(async () => { resolve({ ok: true, value: { items: [memory], truncated: false } }); });
    expect(screen.queryByText("Prefer tests")).toBeNull();
    act(() => presentation.status({ busy: true, stopped: false })); rerender(<MemoryPanel />);
    expect((screen.getByRole("button", { name: "New memory" }) as HTMLButtonElement).disabled).toBe(true);
    act(() => presentation.status({ busy: false, stopped: true }));
    expect(screen.getByText("Knowledge unavailable while disconnected.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "New memory" })).toBeNull();
  });
  it("selects a skill only on explicit action for the attached session without sending a message", async () => {
    presentation.currentSession.set("skill-session");
    render(<SkillsPanel />);
    fireEvent.click(await screen.findByRole("button", { name: /Review checklist/ }));
    const activate = await screen.findByRole("button", { name: "Use in this session" });
    expect(request.mock.calls.some(([command]) => command.type === "session_skill")).toBe(false);
    request.mockResolvedValueOnce({ ok: true, value: skill }).mockResolvedValueOnce({ ok: true, value: true });
    fireEvent.click(activate);
    await screen.findByText("Skill selected for this session.");
    expect(request).toHaveBeenCalledWith({ type: "session_skill", sessionId: "skill-session", id: "review", scope: "PROJECT", action: "activate" });
    request.mockResolvedValueOnce({ ok: true, value: true });
    fireEvent.click(screen.getByRole("button", { name: "Remove from session" }));
    await screen.findByText("Skill removed from this session.");
    expect(request.mock.calls.some(([command]) => command.type === "send" || command.type === "slash")).toBe(false);
  });

  it("rejects malformed metadata and renders untrusted content as inert text", async () => {
    items = [{ ...memory, title: "<img src=x onerror=alert(1)>" }];
    render(<MemoryPanel />);
    await screen.findByText("<img src=x onerror=alert(1)>");
    expect(document.querySelector(".knowledge-panel img")).toBeNull();
    request.mockResolvedValueOnce({ ok: true, value: { items: [{ ...memory, content: undefined, scope: "/foreign" }], truncated: false } });
    fireEvent.click(screen.getByRole("button", { name: "Refresh memory" }));
    expect((await screen.findByRole("alert")).textContent).toContain("Invalid knowledge listing");
  });

  it("keeps stale-save failures visible and prevents edits of redacted documents", async () => {
    render(<MemoryPanel />);
    fireEvent.click(await screen.findByRole("button", { name: /Prefer tests/ }));
    await screen.findByRole("button", { name: "Edit memory" });
    fireEvent.click(screen.getByRole("button", { name: "Edit memory" }));
    request.mockResolvedValueOnce({ ok: false, error: { code: "RUNTIME_ERROR", message: "Do not expose internal paths." } });
    fireEvent.click(screen.getByRole("button", { name: "Save memory" }));
    expect((await screen.findByRole("alert")).textContent).toContain("Refresh before retrying");
    expect(screen.getByLabelText("Memory content")).toBeTruthy();
    expect(screen.queryByText(/Do not expose internal paths/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Cancel editing" }));
    request.mockResolvedValueOnce({ ok: true, value: { ...memory, redacted: true, content: "[REDACTED]" } });
    fireEvent.click(screen.getByRole("button", { name: /Prefer tests/ }));
    await screen.findByText("[REDACTED]");
    expect((screen.getByRole("button", { name: "Edit memory" }) as HTMLButtonElement).disabled).toBe(true);
  });
});
