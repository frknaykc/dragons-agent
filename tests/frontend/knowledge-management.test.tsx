import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryPanel, SkillsPanel } from "../../desktop/src/KnowledgePanels.js";
import { presentation } from "../../desktop/src/presentation.js";
import type { DesktopCommand } from "../../dist/desktop/bridge.js";

const revision = "a".repeat(64);
const memory = { kind: "memory", scope: "USER", id: "memory-1", title: "A long memory", preview: "Opening paragraph", searchText: "Opening paragraph" + " background".repeat(30) + " searchable-end", content: "Full body", source: "MANUAL", createdAt: "2026-10-28T12:00:00.000Z", revision, redacted: false };
const skill = { kind: "skill", scope: "PROJECT", id: "review", title: "Review", preview: "Review code", source: ".dragons/skills/review/SKILL.md", content: "---\nname: Review\ndescription: Review code\n---\nCheck tests.\n", modifiedAt: "2026-10-28T12:00:00.000Z", revision, redacted: false };
let request: ReturnType<typeof vi.fn>;
beforeEach(() => {
  presentation.status({ busy: false, stopped: false }); presentation.currentSession.set(null);
  presentation.profileList({ current: "default", names: ["default", "other"] });
  request = vi.fn(async (command: DesktopCommand) => {
    if (command.type === "knowledge_list") return { ok: true, value: { items: [command.kind === "memory" ? memory : skill], truncated: false } };
    if (command.type === "knowledge_read") return { ok: true, value: command.kind === "memory" ? memory : skill };
    if (command.type === "knowledge_create" || command.type === "knowledge_edit") return { ok: true, value: { ...(command.kind === "memory" ? memory : skill), id: command.id || memory.id, scope: command.scope, content: command.content, revision: "b".repeat(64) } };
    return { ok: false, error: { code: "RUNTIME_ERROR", message: "Private host detail" } };
  });
  Object.defineProperty(window, "dragons", { value: { request }, configurable: true });
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

it("searches the bounded full memory body, not only its short preview", async () => {
  render(<MemoryPanel />); await screen.findByRole("button", { name: /A long memory/ });
  fireEvent.change(screen.getByRole("searchbox"), { target: { value: "SEARCHABLE-END" } });
  expect(screen.getByRole("button", { name: /A long memory/ })).toBeTruthy();
  expect(screen.queryByText(memory.searchText)).toBeNull();
});

it("validates scope/identity of a save reply and preserves the draft on mismatch", async () => {
  render(<MemoryPanel />); fireEvent.click(await screen.findByRole("button", { name: /A long memory/ }));
  fireEvent.click(await screen.findByRole("button", { name: "Edit memory" }));
  fireEvent.change(screen.getByLabelText("Memory content"), { target: { value: "Keep this draft" } });
  request.mockResolvedValueOnce({ ok: true, value: { ...memory, scope: "PROJECT", id: "foreign-memory" } });
  fireEvent.click(screen.getByRole("button", { name: "Save memory" }));
  expect((await screen.findByRole("alert")).textContent).toContain("selection changed");
  expect((screen.getByLabelText("Memory content") as HTMLTextAreaElement).value).toBe("Keep this draft");
});

it("creates a complete skill explicitly and keeps invalid host metadata failures editable", async () => {
  render(<SkillsPanel />); await screen.findByRole("button", { name: /Review code/ });
  fireEvent.click(screen.getByRole("button", { name: "New skill" }));
  fireEvent.change(screen.getByLabelText("Scope"), { target: { value: "PROJECT" } });
  fireEvent.change(screen.getByLabelText("Skill ID"), { target: { value: "../escape" } });
  fireEvent.change(screen.getByLabelText("Skill document"), { target: { value: "not frontmatter" } });
  expect((screen.getByRole("button", { name: "Preview draft" }) as HTMLButtonElement).disabled).toBe(true);
  expect(screen.queryByRole("button", { name: "Save new skill" })).toBeNull();
  fireEvent.change(screen.getByLabelText("Skill ID"), { target: { value: "new-review" } });
  request.mockResolvedValueOnce({ ok: false, error: { code: "RUNTIME_ERROR", message: "Private host detail" } });
  fireEvent.click(screen.getByRole("button", { name: "Preview draft" }));
  expect(screen.getByRole("region", { name: "New skill preview" }).textContent).toContain("PROJECT / new-review");
  expect(request.mock.calls.every(([cmd]) => cmd.type === "knowledge_list")).toBe(true);
  fireEvent.click(screen.getByRole("button", { name: "Save new skill" }));
  await screen.findByRole("alert");
  expect((screen.getByLabelText("Skill document") as HTMLTextAreaElement).value).toBe("not frontmatter");
  expect(screen.queryByText("Private host detail")).toBeNull();
  fireEvent.change(screen.getByLabelText("Skill document"), { target: { value: skill.content } });
  fireEvent.click(screen.getByRole("button", { name: "Preview draft" }));
  fireEvent.click(screen.getByRole("button", { name: "Save new skill" }));
  await screen.findByText("Saved.");
  expect(request).toHaveBeenCalledWith({ type: "knowledge_create", kind: "skill", scope: "PROJECT", id: "new-review", content: skill.content });
});

const button = (name: string) => screen.getByRole("button", { name }) as HTMLButtonElement;
const change = (name: string, value: string) => fireEvent.change(screen.getByLabelText(name), { target: { value } });
const readOnly = () => expect(request.mock.calls.map(([cmd]) => cmd.type).every(type => type === "knowledge_list" || type === "knowledge_read")).toBe(true);

it("copies only the inspected source into a separate, cancellable destination preview", async () => {
  render(<SkillsPanel />); fireEvent.click(await screen.findByRole("button", { name: /Review code/ }));
  fireEvent.click(await screen.findByRole("button", { name: "Save as new skill draft" }));
  expect((await screen.findByLabelText("Skill document") as HTMLTextAreaElement).value).toBe(skill.content);
  expect((screen.getByLabelText("Scope") as HTMLSelectElement).value).toBe("PROJECT");
  expect((screen.getByLabelText("Skill ID") as HTMLInputElement).value).toBe("");
  change("Skill ID", "separate"); fireEvent.click(button("Preview draft"));
  expect(screen.getByText("PROJECT / separate")).toBeTruthy();
  fireEvent.click(button("Back to draft")); change("Scope", "USER"); change("Skill document", "<svg onload='noop()'>");
  expect(screen.queryByRole("button", { name: "Save new skill" })).toBeNull();
  fireEvent.click(button("Preview draft"));
  const preview = screen.getByRole("region", { name: "New skill preview" });
  expect(preview.textContent).toContain("USER / separate");
  const source = preview.querySelector('[data-slot="code-block-code"]');
  expect(source?.textContent).toBe("<svg onload='noop()'>");
  expect(source?.childElementCount).toBe(0);
  expect((screen.getByRole("tab", { name: "Learning" }) as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(button("Discard draft")); expect(screen.queryByRole("region", { name: "Skills details" })).toBeNull(); readOnly();
});

it("refuses credential-like drafts before preview and bounds UTF-8 bytes", async () => {
  render(<SkillsPanel />); await screen.findByRole("button", { name: /Review code/ }); fireEvent.click(button("New skill"));
  change("Skill ID", "manual"); change("Skill document", "界".repeat(5500)); expect(button("Preview draft").disabled).toBe(true);
  expect(screen.getByRole("alert").textContent).toContain("16 KiB");
  change("Skill document", skill.content + "password=synthetic-fixture"); fireEvent.click(button("Preview draft"));
  expect(screen.getByRole("alert").textContent).toContain("credential-like");
  expect(screen.queryByRole("region", { name: "New skill preview" })).toBeNull(); readOnly();
});

it("will not fork a stale revision, fork a redaction, or activate a changed skill", async () => {
  presentation.currentSession.set("attached"); render(<SkillsPanel />);
  fireEvent.click(await screen.findByRole("button", { name: /Review code/ })); await screen.findByRole("button", { name: "Edit skill" });
  for (const label of ["Save as new skill draft", "Use in this session"]) {
    request.mockResolvedValueOnce({ ok: true, value: { ...skill, revision: "d".repeat(64) } }); fireEvent.click(button(label));
    expect((await screen.findByRole("alert")).textContent).toContain("revision changed");
  }
  request.mockResolvedValueOnce({ ok: true, value: { ...skill, redacted: true, content: "[REDACTED]" } });
  fireEvent.click(screen.getByRole("button", { name: /Review code/ })); await screen.findByText("[REDACTED]");
  expect(button("Save as new skill draft").disabled).toBe(true); expect(button("Use in this session").disabled).toBe(true); readOnly();
});

it.each(["session", "profile", "reattach", "disconnect"])("drops the preview after %s instead of saving to the new binding", async (changeBinding) => {
  presentation.currentSession.set("original"); render(<SkillsPanel />); await screen.findByRole("button", { name: /Review code/ });
  fireEvent.click(button("New skill")); change("Skill ID", "manual"); change("Skill document", skill.content); fireEvent.click(button("Preview draft"));
  const stale = button("Save new skill");
  act(() => {
    if (changeBinding === "session") presentation.currentSession.set("another");
    else if (changeBinding === "profile") presentation.profileList({ current: "other", names: ["default", "other"] });
    else if (changeBinding === "reattach") presentation.attachSession("original");
    else presentation.status({ busy: false, stopped: true });
    fireEvent.click(stale);
  });
  await act(async () => {}); expect(screen.queryByRole("button", { name: "Save new skill" })).toBeNull(); readOnly();
});

it("does not act on a delayed source check after a session change", async () => {
  presentation.currentSession.set("original"); render(<SkillsPanel />); fireEvent.click(await screen.findByRole("button", { name: /Review code/ }));
  const use = await screen.findByRole("button", { name: "Use in this session" });
  let release!: (value: unknown) => void; request.mockImplementationOnce(() => new Promise(resolve => { release = resolve; }));
  fireEvent.click(use); act(() => presentation.currentSession.set("another"));
  await act(async () => release({ ok: true, value: skill })); readOnly(); expect(screen.queryByText("Skill selected for this session.")).toBeNull();
});

it("drops a profile's delayed read when the profile changes", async () => {
  render(<MemoryPanel />); await screen.findByRole("button", { name: /A long memory/ });
  let release!: (value: unknown) => void;
  request.mockImplementationOnce(() => new Promise((resolve) => { release = resolve; }));
  fireEvent.click(screen.getByRole("button", { name: /A long memory/ }));
  act(() => presentation.profileList({ current: "other", names: ["default", "other"] }));
  await act(async () => release({ ok: true, value: { ...memory, content: "Old private body" } }));
  expect(screen.queryByText("Old private body")).toBeNull();
  expect(screen.queryByRole("button", { name: "Edit memory" })).toBeNull();
});


it("notifies shell draft guards and clears the guard only on cancellation", async () => {
  const onDraftChange = vi.fn();
  render(<SkillsPanel onDraftChange={onDraftChange} />);
  await screen.findByRole("button", { name: /Review code/ });
  fireEvent.click(screen.getByRole("button", { name: "New skill" }));
  expect(onDraftChange).toHaveBeenLastCalledWith(true);
  const blocked = new Event("beforeunload", { cancelable: true });
  window.dispatchEvent(blocked); expect(blocked.defaultPrevented).toBe(true);
  fireEvent.click(screen.getByRole("button", { name: "Cancel editing" }));
  expect(onDraftChange).toHaveBeenLastCalledWith(false);
  const allowed = new Event("beforeunload", { cancelable: true });
  window.dispatchEvent(allowed); expect(allowed.defaultPrevented).toBe(false);
});

it("refresh discards a stale inspected revision rather than offering to edit it again", async () => {
  render(<MemoryPanel />); fireEvent.click(await screen.findByRole("button", { name: /A long memory/ }));
  await screen.findByRole("button", { name: "Edit memory" });
  fireEvent.click(screen.getByRole("button", { name: "Refresh memory" }));
  await act(async () => {});
  expect(screen.queryByRole("button", { name: "Edit memory" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: /A long memory/ }));
  await screen.findByRole("button", { name: "Edit memory" });
  expect(request.mock.calls.filter(([command]) => command.type === "knowledge_read")).toHaveLength(2);
});

it("does not replace a draft through selection, refresh, or creation", async () => {
  render(<MemoryPanel />); fireEvent.click(await screen.findByRole("button", { name: /A long memory/ }));
  fireEvent.click(await screen.findByRole("button", { name: "Edit memory" }));
  fireEvent.change(screen.getByLabelText("Memory content"), { target: { value: "Unsaved" } });
  for (const name of [/A long memory/, "Refresh memory", "New memory"]) {
    const button = screen.getByRole("button", { name }) as HTMLButtonElement;
    expect(button.disabled).toBe(true); fireEvent.click(button);
  }
  expect((screen.getByLabelText("Memory content") as HTMLTextAreaElement).value).toBe("Unsaved");
});
