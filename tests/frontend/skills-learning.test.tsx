import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { SkillsPanel } from "../../desktop/src/KnowledgePanels.js";
import { presentation } from "../../desktop/src/presentation.js";
import type { SkillLearningRequest, SkillLearningStatus, SkillLearningSuggestion } from "../../src/skill-learning-contracts.js";

const session = "11111111-1111-4111-8111-111111111111";
const pin = { generation: session, snapshot: "22222222-2222-4222-8222-222222222222" };
const target = { scope: "PROJECT", workspace: "c".repeat(64), id: "review", digest: "d".repeat(64) } as const;
const maintenance: SkillLearningSuggestion = { kind: "maintenance", reason: "no_observation", target, other: null };
const duplicate: SkillLearningSuggestion = { kind: "merge", reason: "duplicate", target, other: { ...target, id: "second" } };
const archive: SkillLearningSuggestion = { kind: "archive", reason: "stale", target, other: null };
const userArchive: SkillLearningSuggestion = { ...archive, target: { ...target, scope: "USER", workspace: null } };
const reviewedPin = { ...pin, snapshot: "33333333-3333-4333-8333-333333333333" };
const userDocument = "---\nname: review\ndescription: Review fixture\n---\n\nFirst line.\nLiteral <b>not markup</b>.\nLast line.\n";
let status: SkillLearningStatus;
let entries: SkillLearningSuggestion[];
let revision: string;
let redacted: boolean;
let learn: (input: SkillLearningRequest) => unknown;
let request: ReturnType<typeof vi.fn>;
const calls = () => request.mock.calls.map(([command]) => command);
const commands = () => calls().filter(c => c.type === "skills_learning").map(c => JSON.parse(c.content));
const timestamp = "2026-01-01T01:00:00.000Z";
beforeEach(() => {
  presentation.status({ busy: false, stopped: false }); presentation.currentSession.set(session);
  presentation.profileList({ current: "fixture", names: ["fixture"] }); presentation.showPane("skills");
  status = { pin, state: "ready", enabled: true, dropped: 0, lastError: null, evidence: "committed_context_inclusion", coverage: "bounded_not_complete", lossScope: "host_lifetime", retentionDays: 365, dedupeDays: 30 };
  entries = [maintenance]; revision = target.digest; redacted = false;
  let snapshot = 0;
  learn = input => {
    if (input.action === "status") return { ok: true, action: input.action, status };
    if (input.action === "suggestions") return { ok: true, action: input.action, status, entries };
    if (input.action === "usage") return { ok: true, action: input.action, status, entries: [{ target, count: 2, firstIncludedAt: timestamp, lastIncludedAt: timestamp, revisionState: "historical" }] };
    const suggested = input.action === "dismiss" || input.action === "archive";
    if (suggested) entries = [];
    status = { ...status, state: "ready", enabled: suggested ? status.enabled : input.action === "enable", pin: { ...pin, snapshot: `44444444-4444-4444-8444-${String(++snapshot).padStart(12, "0")}` } };
    return { ok: true, action: input.action, expected: input.expected, status, ...(suggested ? { suggestion: input.suggestion } : {}) };
  };
  request = vi.fn(async (command) => {
    if (command.type === "skills_learning") return { ok: true, value: await learn(JSON.parse(command.content)) };
    if (command.type === "knowledge_list") return { ok: true, value: { items: [], truncated: false } };
    if (command.type === "knowledge_read" || command.type === "knowledge_edit") return { ok: true, value: { kind: "skill", scope: command.scope, id: command.id, title: command.id, preview: "", content: command.content ?? (redacted ? "[REDACTED]" : command.scope === "USER" ? userDocument : `literal <b>${command.id}</b>`), revision, redacted } };
    throw new Error("Unexpected operation");
  });
  Object.defineProperty(window, "dragons", { value: { request }, configurable: true });
});
afterEach(cleanup);
async function open() {
  render(<SkillsPanel />); fireEvent.mouseDown(screen.getByRole("tab", { name: "Learning" }), { button: 0, ctrlKey: false });
  await waitFor(() => expect(commands()).toEqual([{ action: "status" }]));
}
const click = async (name: string) => fireEvent.click(await screen.findByRole("button", { name }));
it("opens read-only; absent recording requires explicit pinned consent and disabling preserves evidence", async () => {
  status = { ...status, state: "absent", enabled: false };
  await open(); await screen.findByText(/No learning store/);
  await click("Enable recording"); await click("Cancel"); expect(commands()).toEqual([{ action: "status" }]);
  await click("Enable recording"); await click("Confirm enable"); await screen.findByRole("button", { name: "Disable recording" });
  expect(commands()[1]).toEqual({ action: "enable", expected: pin, confirmed: true });
  const expected = status.pin; await click("Disable recording"); await click("Confirm disable"); await screen.findByRole("button", { name: "Enable recording" });
  expect(commands().at(-1)).toEqual({ action: "disable", expected, confirmed: true });
  expect(calls().every(c => c.type === "knowledge_list" || (c.type === "skills_learning" && c.sessionId === session))).toBe(true);
});
it("shows exact observed revision, timestamps, bounded evidence and host loss", async () => {
  status = { ...status, dropped: 3, lastError: "CAPACITY" }; await open(); await click("View usage");
  await screen.findByText(target.digest); expect(screen.getByText(target.workspace)).toBeTruthy();
  expect(screen.getAllByText(timestamp)).toHaveLength(2); expect(screen.getByText(/historical/)).toBeTruthy();
  expect(screen.getByText(/CAPACITY/)).toBeTruthy(); expect(screen.getByText(/Known losses.*3/)).toBeTruthy();
});
it("dismisses only the confirmed suggestion and never writes a skill", async () => {
  await open(); await click("View suggestions"); await click("Dismiss suggestion");
  expect(within(await screen.findByRole("dialog")).getByText(target.workspace)).toBeTruthy();
  await click("Confirm dismiss"); await screen.findByText(/No current suggestions/);
  expect(commands().filter(c => c.action === "dismiss")).toEqual([{ action: "dismiss", expected: pin, confirmed: true, suggestion: maintenance }]);
  expect(calls().some(c => ["knowledge_edit", "knowledge_remove", "session_skill"].includes(c.type))).toBe(false);
});
it("opens the existing pinned editor only for the exact current suggestion; no write before Save", async () => {
  await open(); await click("View suggestions"); await click("Review in editor");
  const editor = await screen.findByRole("textbox", { name: "Skill document" });
  expect((editor as HTMLTextAreaElement).value).toBe("literal <b>review</b>"); expect(calls().some(c => c.type === "knowledge_edit")).toBe(false);
  fireEvent.change(editor, { target: { value: "reviewed draft" } }); await click("Save skill");
  await waitFor(() => expect(calls()).toContainEqual({ type: "knowledge_edit", kind: "skill", id: target.id, scope: target.scope, revision: target.digest, content: "reviewed draft" }));
});
it.each(["document", "suggestion"])("rejects a stale %s before editor handoff", async stale => {
  await open(); await click("View suggestions"); await screen.findByRole("button", { name: "Review in editor" });
  if (stale === "document") revision = "a".repeat(64); else entries = [];
  await click("Review in editor"); await screen.findByRole("alert"); expect(screen.queryByRole("textbox", { name: "Skill document" })).toBeNull();
  expect(calls().some(c => c.type === "knowledge_edit")).toBe(false);
});
it.each([duplicate, archive])("opens a $kind read-only document review; closing changes nothing", async suggestion => {
  entries = [suggestion]; await open(); await click("View suggestions"); await click(suggestion.kind === "merge" ? "Compare documents" : "Preview archive candidate");
  const dialog = await screen.findByRole("dialog"); expect(within(dialog).getByText("literal <b>review</b>")).toBeTruthy();
  expect(within(dialog).queryByRole("button", { name: /archive/i })).toBeNull();
  if (suggestion.kind === "merge") expect(within(dialog).getByText("literal <b>second</b>")).toBeTruthy();
  await click("Close review"); expect(calls().filter(c => c.type.startsWith("knowledge_")).map(c => c.type)).toEqual(["knowledge_list", "knowledge_read", ...(suggestion.kind === "merge" ? ["knowledge_read"] : [])]);
});
async function showArchiveSuggestion() {
  entries = [userArchive]; await open(); await click("View suggestions");
  await screen.findByRole("button", { name: "Preview archive candidate" });
  status = { ...status, pin: reviewedPin };
}
async function prepareArchive() {
  await showArchiveSuggestion(); await click("Preview archive candidate");
  const preview = within(await screen.findByRole("dialog"));
  expect(preview.getByText(/Last line/).textContent).toBe(userDocument);
  expect(preview.queryByRole("button", { name: "Confirm archive" })).toBeNull();
  await click("Archive this revision");
  const confirm = within(await screen.findByRole("dialog", { name: "Confirm archive" }));
  expect(confirm.getByText(/Last line/).textContent).toBe(userDocument);
  expect(confirm.getByText(target.digest)).toBeTruthy();
  expect(commands()).toEqual([{ action: "status" }, { action: "suggestions" }, { action: "suggestions" }]);
}
it("cancels the USER archive confirmation without writing", async () => {
  await prepareArchive(); await click("Cancel");
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(calls().map(c => c.type)).toEqual(["knowledge_list", "skills_learning", "skills_learning", "skills_learning", "knowledge_read"]);
});
it("archives the reviewed USER revision only after confirmation, using the fresh suggestion pin", async () => {
  await prepareArchive(); await click("Confirm archive"); await screen.findByText(/No current suggestions/);
  expect(screen.getByText(/skill archived/i)).toBeTruthy();
  expect(commands().slice(3)).toEqual([{ action: "archive", expected: reviewedPin, confirmed: true, suggestion: userArchive }, { action: "suggestions" }]);
  expect(calls().filter(c => c.type !== "skills_learning").map(c => c.type)).toEqual(["knowledge_list", "knowledge_read"]);
});
it("does not offer archive for a redacted USER document", async () => {
  redacted = true; await showArchiveSuggestion(); await click("Preview archive candidate");
  const preview = within(await screen.findByRole("dialog"));
  expect(preview.getByText("[REDACTED]")).toBeTruthy();
  expect(preview.queryByRole("button", { name: /archive/i })).toBeNull();
  expect(commands().some(c => c.action === "archive")).toBe(false);
});
it.each(["revision", "suggestion"])("refuses a stale archive %s before confirmation", async stale => {
  await showArchiveSuggestion(); if (stale === "revision") revision = "e".repeat(64); else entries = [];
  await click("Preview archive candidate"); expect((await screen.findByRole("alert")).textContent).toContain("CONFLICT");
  expect(screen.queryByRole("dialog")).toBeNull(); expect(commands().some(c => c.action === "archive")).toBe(false);
});
it("clears an archive confirmation on a host conflict and requires a new review", async () => {
  await prepareArchive(); const original = learn;
  learn = input => input.action === "archive" ? { ok: false, action: "archive", code: "CONFLICT" } : original(input);
  await click("Confirm archive"); expect((await screen.findByRole("alert")).textContent).toContain("CONFLICT");
  expect(screen.queryByRole("dialog")).toBeNull(); expect(screen.queryByText(/skill archived/i)).toBeNull();
  await click("Refresh status"); expect(commands().filter(c => c.action === "archive")).toHaveLength(1);
});
it("invalidates archive confirmation on a same-session reattachment without writing", async () => {
  await prepareArchive(); act(() => presentation.attachSession(session));
  expect(screen.queryByRole("dialog")).toBeNull(); expect(commands().some(c => c.action === "archive")).toBe(false);
});
it("ignores a late archive success after switching profiles without a follow-up read", async () => {
  await prepareArchive(); const original = learn; let finish!: () => void;
  learn = input => input.action === "archive" ? new Promise(resolve => { finish = () => resolve(original(input)); }) : original(input);
  await click("Confirm archive"); act(() => presentation.profileList({ current: "other", names: ["fixture", "other"] }));
  await act(async () => finish());
  expect(commands().slice(3).map(c => c.action)).toEqual(["archive", "status"]);
  expect(screen.queryByText(/skill archived/i)).toBeNull(); expect(screen.queryByRole("dialog")).toBeNull();
});
it("expires an open confirmation on reattachment to the same ID", async () => {
  await open(); await click("Disable recording"); await screen.findByRole("dialog");
  act(() => presentation.attachSession(session));
  expect(screen.queryByRole("dialog")).toBeNull();
  await waitFor(() => expect(commands()).toEqual([{ action: "status" }, { action: "status" }]));
});
it("never labels damaged evidence as empty and never repairs it on open", async () => {
  status = { ...status, state: "corrupt", enabled: false }; await open(); await screen.findByText(/corrupt/i);
  expect(screen.queryByText(/No learning store/)).toBeNull(); expect(screen.queryByRole("button", { name: "Enable recording" })).toBeNull();
  expect(commands()).toEqual([{ action: "status" }]);
  await click("Reset learning evidence"); await click("Cancel"); expect(commands()).toEqual([{ action: "status" }]);
  await click("Reset learning evidence"); await click("Confirm reset"); await screen.findByRole("button", { name: "Enable recording" });
  expect(commands().at(-1)).toEqual({ action: "reset", expected: pin, confirmed: true });
});
it("drops private suggestions after an away-and-back session change", async () => {
  await open(); let release!: (value: unknown) => void; const original = learn;
  learn = input => input.action === "suggestions" ? new Promise(resolve => { release = resolve; }) : original(input);
  await click("View suggestions"); act(() => { presentation.currentSession.set(null); presentation.currentSession.set(session); });
  await act(async () => release({ ok: true, action: "suggestions", status, entries })); expect(screen.queryByText(target.digest)).toBeNull();
});
