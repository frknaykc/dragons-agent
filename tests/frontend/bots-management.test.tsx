import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { BotsPanel } from "../../desktop/src/Bots.js";
import { presentation } from "../../desktop/src/presentation.js";
import type { DesktopCommand } from "../../dist/desktop/bridge.js";

const bot = { id: "11111111-1111-4111-8111-111111111111", name: "Reviewer", description: "Inspect code", category: "Coding", provider: "fixture", model: "fixture-1", instructions: "Review only.", skills: [], createdAt: "2026-10-28T12:00:00.000Z", updatedAt: "2026-10-28T12:00:00.000Z" };
let request: ReturnType<typeof vi.fn>;
beforeEach(() => {
  presentation.status({ busy: false, stopped: false });
  presentation.profileList({ current: "default", names: ["default", "other"] });
  request = vi.fn(async (command: DesktopCommand) => {
    if (command.type === "bot_list") return { ok: true, value: [bot] };
    if (command.type === "providers") return { ok: true, value: [{ id: "fixture", label: "Fixture", defaultModel: "fixture-1" }] };
    if (command.type === "bot_save") return { ok: true, value: { ...bot, ...JSON.parse(command.content) } };
    if (command.type === "bot_remove") return { ok: true, value: true };
    return { ok: false, error: { code: "INVALID_MESSAGE", message: "Not implemented." } };
  });
  Object.defineProperty(window, "dragons", { value: { request }, configurable: true });
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

it("keeps skill input literal while typing and never silently truncates or repairs references", async () => {
  render(<BotsPanel onNavigate={() => {}} />);
  await screen.findByRole("button", { name: /Reviewer/ });
  fireEvent.click(screen.getByRole("button", { name: "Create Bot" }));
  fireEvent.change(screen.getByLabelText("Template"), { target: { value: "Coding Agent" } });
  fireEvent.click(screen.getByRole("button", { name: "Next" }));
  fireEvent.click(screen.getByRole("button", { name: "Next" }));
  const skills = screen.getByLabelText("Skills (one USER:id or PROJECT:id per line)") as HTMLTextAreaElement;
  fireEvent.change(skills, { target: { value: "USER:review\n" } });
  expect(skills.value).toBe("USER:review\n");
  fireEvent.change(skills, { target: { value: "review" } });
  expect((screen.getByRole("button", { name: "Save Bot" }) as HTMLButtonElement).disabled).toBe(true);
  fireEvent.change(skills, { target: { value: Array.from({ length: 9 }, (_, i) => `USER:skill-${i}`).join("\n") } });
  expect(skills.value.split("\n")).toHaveLength(9);
  expect((screen.getByRole("button", { name: "Save Bot" }) as HTMLButtonElement).disabled).toBe(true);
  fireEvent.change(skills, { target: { value: "USER:review\nPROJECT:check" } });
  fireEvent.click(screen.getByRole("button", { name: "Save Bot" }));
  await screen.findByText("Bot saved.");
  const saved = JSON.parse(request.mock.calls.find(([c]) => c.type === "bot_save")![0].content);
  expect(saved.skills).toEqual([{ scope: "USER", id: "review" }, { scope: "PROJECT", id: "check" }]);
  expect(saved.instructions).toContain("Inspect the project conventions");
});

it("protects a draft from Create Bot and prevents editing while save is pending", async () => {
  render(<BotsPanel onNavigate={() => {}} />);
  fireEvent.click(await screen.findByRole("button", { name: /Reviewer/ }));
  fireEvent.click(screen.getByRole("button", { name: "Edit" }));
  fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Unsaved review" } });
  fireEvent.click(screen.getByRole("button", { name: "Create Bot" }));
  expect((screen.getByLabelText("Name") as HTMLInputElement).value).toBe("Unsaved review");
  let release!: (value: unknown) => void;
  request.mockImplementationOnce(() => new Promise((resolve) => { release = resolve; }));
  fireEvent.click(screen.getByRole("button", { name: "Save Bot" }));
  expect((screen.getByLabelText("Name") as HTMLInputElement).disabled || !!screen.getByLabelText("Name").closest("fieldset:disabled")).toBe(true);
  await act(async () => release({ ok: false, error: { code: "RUNTIME_ERROR", message: "Private host error" } }));
  expect((screen.getByLabelText("Name") as HTMLInputElement).value).toBe("Unsaved review");
  expect(screen.queryByText("Private host error")).toBeNull();
});

it("dispatches Start Chat without sending or elevating instructions and confirms deletion", async () => {
  const start = vi.fn(); window.addEventListener("dragons:bot-start", start);
  try {
    render(<BotsPanel onNavigate={() => {}} />);
    fireEvent.click(await screen.findByRole("button", { name: /Reviewer/ }));
    fireEvent.click(screen.getByRole("button", { name: "Start Chat" }));
    expect(start).toHaveBeenCalledOnce();
    expect((start.mock.calls[0]![0] as CustomEvent).detail).toEqual({ id: bot.id });
    expect(request.mock.calls.some(([c]) => ["send", "bot_start"].includes(c.type))).toBe(false);
    fireEvent.mouseDown(screen.getByRole("tab", { name: "Settings" }));
    fireEvent.click(screen.getByRole("button", { name: "Delete Bot" }));
    expect(request.mock.calls.some(([c]) => c.type === "bot_remove")).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Confirm delete" }));
    await screen.findByText("Bot removed. Existing conversations were kept.");
    expect(request).toHaveBeenCalledWith({ type: "bot_remove", id: bot.id });
  } finally { window.removeEventListener("dragons:bot-start", start); }
});

it("rejects malformed bot replies instead of rendering unbounded metadata", async () => {
  request.mockImplementationOnce(async () => ({ ok: true, value: [{ ...bot, skills: null }] }));
  render(<BotsPanel onNavigate={() => {}} />);
  await screen.findByText("Bots could not be loaded.");
  expect(screen.queryByRole("button", { name: /Reviewer/ })).toBeNull();
});


it("reports editing to the shell and guards reload until explicit cancellation", async () => {
  const onDraftChange = vi.fn();
  render(<BotsPanel onNavigate={() => {}} onDraftChange={onDraftChange} />);
  await screen.findByRole("button", { name: /Reviewer/ });
  fireEvent.click(screen.getByRole("button", { name: "Create Bot" }));
  expect(onDraftChange).toHaveBeenLastCalledWith(true);
  const blocked = new Event("beforeunload", { cancelable: true });
  window.dispatchEvent(blocked); expect(blocked.defaultPrevented).toBe(true);
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  expect(onDraftChange).toHaveBeenLastCalledWith(false);
  const allowed = new Event("beforeunload", { cancelable: true });
  window.dispatchEvent(allowed); expect(allowed.defaultPrevented).toBe(false);
});

it("recovers a transient loading failure through an explicit refresh", async () => {
  request.mockRejectedValueOnce(new Error("Unavailable"));
  render(<BotsPanel onNavigate={() => {}} />);
  await screen.findByText("Bots could not be loaded.");
  fireEvent.click(screen.getByRole("button", { name: "Refresh bots" }));
  await screen.findByRole("button", { name: /Reviewer/ });
  expect((screen.getByRole("button", { name: "Create Bot" }) as HTMLButtonElement).disabled).toBe(false);
});

it("does not claim deletion succeeded when the host did not remove the definition", async () => {
  render(<BotsPanel onNavigate={() => {}} />);
  fireEvent.click(await screen.findByRole("button", { name: /Reviewer/ }));
  fireEvent.mouseDown(screen.getByRole("tab", { name: "Settings" }));
  fireEvent.click(screen.getByRole("button", { name: "Delete Bot" }));
  request.mockResolvedValueOnce({ ok: true, value: false });
  fireEvent.click(screen.getByRole("button", { name: "Confirm delete" }));
  await screen.findByText("Bot could not be removed.");
  expect(screen.getByRole("heading", { name: "Reviewer" })).toBeTruthy();
});

it("drops old profile replies and clears private definitions on disconnect", async () => {
  let release!: (value: unknown) => void;
  request.mockImplementationOnce(() => new Promise((resolve) => { release = resolve; }));
  render(<BotsPanel onNavigate={() => {}} />);
  act(() => presentation.profileList({ current: "other", names: ["default", "other"] }));
  await waitFor(() => expect(request.mock.calls.filter(([c]) => c.type === "bot_list")).toHaveLength(2));
  await screen.findByRole("button", { name: /Reviewer/ });
  await act(async () => release({ ok: true, value: [{ ...bot, name: "Old private definition" }] }));
  expect(screen.queryByText("Old private definition")).toBeNull();
  act(() => presentation.status({ busy: false, stopped: true }));
  expect(screen.queryByRole("button", { name: /Reviewer/ })).toBeNull();
  expect(screen.getByText("Bots unavailable while disconnected.")).toBeTruthy();
});
