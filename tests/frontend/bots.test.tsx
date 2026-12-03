import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { BotsPanel } from "../../desktop/src/Bots.js";
import { presentation } from "../../desktop/src/presentation.js";
import type { DesktopCommand } from "../../dist/desktop/bridge.js";

const bot = { id: "11111111-1111-4111-8111-111111111111", name: "Reviewer", description: "Inspect code", category: "Coding", provider: "fixture", model: "fixture-1", instructions: "Review only.", skills: [], createdAt: "2026-10-28T12:00:00.000Z", updatedAt: "2026-10-28T12:00:00.000Z" };
let request: ReturnType<typeof vi.fn>;
let saved: typeof bot & { avatar?: string };
beforeEach(() => {
  saved = { ...bot };
  presentation.status({ busy: false, stopped: false });
  presentation.profileList({ current: "default", names: ["default", "other"] });
  request = vi.fn(async (command: DesktopCommand) => {
    if (command.type === "bot_list") return { ok: true, value: [saved] };
    if (command.type === "providers") return { ok: true, value: [{ id: "fixture", label: "Fixture", defaultModel: "fixture-1" }] };
    if (command.type === "bot_save") { saved = { ...bot, ...JSON.parse(command.content) }; return { ok: true, value: saved }; }
    if (command.type === "bot_remove") return { ok: true, value: true };
    return { ok: false, error: { code: "INVALID_MESSAGE", message: "Not implemented." } };
  });
  Object.defineProperty(window, "dragons", { value: { request }, configurable: true });
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

it("creates through three validated steps and reopens persisted identity without granting authority", async () => {
  const view = render(<BotsPanel onNavigate={() => {}} />);
  await screen.findByRole("button", { name: /Reviewer/ });
  fireEvent.click(screen.getByRole("button", { name: "Create Bot" }));
  expect(screen.getByRole("heading", { name: "Identity" })).toBeTruthy();
  expect((screen.getByRole("button", { name: "Next" }) as HTMLButtonElement).disabled).toBe(true);
  fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Analyst" } });
  fireEvent.change(screen.getByLabelText("Avatar"), { target: { value: "research" } });
  fireEvent.change(screen.getByLabelText("Description"), { target: { value: "Research our code" } });
  fireEvent.click(screen.getByRole("button", { name: "Next" }));
  expect(screen.getByRole("heading", { name: "Intelligence" })).toBeTruthy();
  expect((screen.getByLabelText("Thinking level") as HTMLSelectElement).disabled).toBe(true);
  fireEvent.change(screen.getByRole("textbox", { name: "Instructions" }), { target: { value: "Inspect the sources." } });
  fireEvent.click(screen.getByRole("button", { name: "Next" }));
  expect(screen.getByRole("heading", { name: "Capabilities" })).toBeTruthy();
  expect(screen.getByText(/never grant WRITE or EXECUTE/)).toBeTruthy();
  fireEvent.change(screen.getByLabelText(/Skills \(one/), { target: { value: "USER:review\n" } });
  fireEvent.click(screen.getByRole("button", { name: "Back" }));
  expect((screen.getByRole("textbox", { name: "Instructions" }) as HTMLTextAreaElement).value).toBe("Inspect the sources.");
  fireEvent.click(screen.getByRole("button", { name: "Next" }));
  expect((screen.getByLabelText(/Skills \(one/) as HTMLTextAreaElement).value).toBe("USER:review\n");
  expect(request.mock.calls.some(([c]) => c.type === "bot_save")).toBe(false);
  fireEvent.click(screen.getByRole("button", { name: "Save Bot" }));
  await screen.findByText("Bot saved.");
  expect(saved).toMatchObject({ name: "Analyst", description: "Research our code", avatar: "research", instructions: "Inspect the sources.", skills: [{ scope: "USER", id: "review" }] });
  expect(Object.keys(JSON.parse(request.mock.calls.find(([c]) => c.type === "bot_save")![0].content)).sort()).toEqual(["avatar", "category", "description", "instructions", "model", "name", "provider", "skills"]);
  view.unmount();
  render(<BotsPanel onNavigate={() => {}} />);
  fireEvent.click(await screen.findByRole("button", { name: /Analyst/ }));
  expect(screen.getByText("Research our code")).toBeTruthy();
  expect(screen.getByLabelText("Research avatar")).toBeTruthy();
});

it("keeps a single draft across the five detail tabs, saving only explicitly", async () => {
  render(<BotsPanel onNavigate={() => {}} />);
  fireEvent.click(await screen.findByRole("button", { name: /Reviewer/ }));
  expect(screen.getAllByRole("tab").map((tab) => tab.textContent)).toEqual(["Overview", "Instructions", "Skills & Tools", "Memory", "Settings"]);
  fireEvent.click(screen.getByRole("button", { name: "Edit" }));
  fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Updated reviewer" } });
  fireEvent.mouseDown(screen.getByRole("tab", { name: "Instructions" }));
  fireEvent.change(screen.getByRole("textbox", { name: "Instructions" }), { target: { value: "Updated instructions" } });
  fireEvent.mouseDown(screen.getByRole("tab", { name: "Skills & Tools" }));
  fireEvent.change(screen.getByLabelText(/Skills \(one/), { target: { value: "invalid" } });
  expect((screen.getByRole("button", { name: "Save Bot" }) as HTMLButtonElement).disabled).toBe(true);
  fireEvent.mouseDown(screen.getByRole("tab", { name: "Settings" }));
  expect((screen.getByRole("button", { name: "Save Bot" }) as HTMLButtonElement).disabled).toBe(true);
  fireEvent.mouseDown(screen.getByRole("tab", { name: "Skills & Tools" }));
  fireEvent.change(screen.getByLabelText(/Skills \(one/), { target: { value: "PROJECT:review" } });
  fireEvent.mouseDown(screen.getByRole("tab", { name: "Overview" }));
  expect((screen.getByLabelText("Name") as HTMLInputElement).value).toBe("Updated reviewer");
  expect(request.mock.calls.some(([c]) => c.type === "bot_save")).toBe(false);
  fireEvent.click(screen.getByRole("button", { name: "Save Bot" }));
  await screen.findByText("Bot saved.");
  expect(saved.instructions).toBe("Updated instructions");
  expect(request.mock.calls.find(([c]) => c.type === "bot_save")![0].id).toBe(bot.id);
});

it("retains failed saves and guards navigation, reload and busy duplicate submissions", async () => {
  const dirty = vi.fn();
  render(<BotsPanel onNavigate={() => {}} onDraftChange={dirty} />);
  fireEvent.click(await screen.findByRole("button", { name: /Reviewer/ }));
  fireEvent.click(screen.getByRole("button", { name: "Edit" }));
  fireEvent.change(screen.getByLabelText("Description"), { target: { value: "Unsaved" } });
  const blocked = new Event("beforeunload", { cancelable: true });
  window.dispatchEvent(blocked); expect(blocked.defaultPrevented).toBe(true);
  let release!: (value: unknown) => void;
  request.mockImplementationOnce(() => new Promise((resolve) => { release = resolve; }));
  fireEvent.click(screen.getByRole("button", { name: "Save Bot" }));
  fireEvent.click(screen.getByRole("button", { name: "Save Bot" }));
  expect(request.mock.calls.filter(([c]) => c.type === "bot_save")).toHaveLength(1);
  expect((screen.getByRole("button", { name: "Start Chat" }) as HTMLButtonElement).disabled).toBe(true);
  await act(async () => release({ ok: false, error: { code: "RUNTIME_ERROR", message: "Private host error" } }));
  expect((screen.getByLabelText("Description") as HTMLInputElement).value).toBe("Unsaved");
  expect(screen.queryByText("Private host error")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  expect(dirty).toHaveBeenLastCalledWith(false);
  expect(screen.queryByText("Unsaved")).toBeNull();
});

it("delegates chat without sending and labels shared memory honestly", async () => {
  const start = vi.fn(); const navigate = vi.fn();
  window.addEventListener("dragons:bot-start", start);
  try {
    render(<BotsPanel onNavigate={navigate} />);
    fireEvent.click(await screen.findByRole("button", { name: /Reviewer/ }));
    fireEvent.click(screen.getByRole("button", { name: "Start Chat" }));
    expect((start.mock.calls[0]![0] as CustomEvent).detail).toEqual({ id: bot.id });
    expect(request.mock.calls.some(([c]) => ["send", "bot_start"].includes(c.type))).toBe(false);
    fireEvent.mouseDown(screen.getByRole("tab", { name: "Memory" }));
    expect(screen.getByText(/not a private per-bot store/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Manage memory" }));
    expect(navigate).toHaveBeenCalledWith("memory");
  } finally { window.removeEventListener("dragons:bot-start", start); }
});

it("switches detail tabs with arrow keys and confirms deletion only in Settings", async () => {
  render(<BotsPanel onNavigate={() => {}} />);
  fireEvent.click(await screen.findByRole("button", { name: /Reviewer/ }));
  screen.getByRole("tab", { name: "Overview" }).focus();
  fireEvent.keyDown(document.activeElement!, { key: "End" });
  await waitFor(() => expect(screen.getByRole("tab", { name: "Settings" }).getAttribute("aria-selected")).toBe("true"));
  expect(screen.getByRole("tab", { name: "Settings" }).getAttribute("aria-selected")).toBe("true");
  expect(document.activeElement).toBe(screen.getByRole("tab", { name: "Settings" }));
  fireEvent.click(screen.getByRole("button", { name: "Delete Bot" }));
  expect(request.mock.calls.some(([c]) => c.type === "bot_remove")).toBe(false);
  fireEvent.click(screen.getByRole("button", { name: "Keep Bot" }));
  expect(screen.queryByRole("button", { name: "Confirm delete" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Delete Bot" }));
  fireEvent.click(screen.getByRole("button", { name: "Confirm delete" }));
  await screen.findByText("Bot removed. Existing conversations were kept.");
  expect(request).toHaveBeenCalledWith({ type: "bot_remove", id: bot.id });
});

it("keeps templates across steps and refuses invalid skill references without silently repairing them", async () => {
  render(<BotsPanel onNavigate={() => {}} />);
  await screen.findByRole("button", { name: /Reviewer/ });
  fireEvent.click(screen.getByRole("button", { name: "Create Bot" }));
  fireEvent.change(screen.getByLabelText("Template"), { target: { value: "Coding Agent" } });
  fireEvent.click(screen.getByRole("button", { name: "Next" }));
  expect((screen.getByRole("textbox", { name: "Instructions" }) as HTMLTextAreaElement).value).toContain("Inspect the project conventions");
  fireEvent.click(screen.getByRole("button", { name: "Back" }));
  expect((screen.getByLabelText("Template") as HTMLSelectElement).value).toBe("Coding Agent");
  fireEvent.click(screen.getByRole("button", { name: "Next" }));
  fireEvent.click(screen.getByRole("button", { name: "Next" }));
  const input = screen.getByLabelText(/Skills \(one/) as HTMLTextAreaElement;
  for (const value of ["review", "USER:review\nUSER:review", " USER:review", "PROJECT:../escape", Array.from({ length: 9 }, (_, i) => `USER:skill-${i}`).join("\n")]) {
    fireEvent.change(input, { target: { value } });
    expect(input.value).toBe(value);
    expect((screen.getByRole("button", { name: "Save Bot" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.submit(screen.getByRole("form"));
  }
  expect(request.mock.calls.some(([c]) => c.type === "bot_save")).toBe(false);
});

it("does not replace an unavailable saved provider and clears drafts on disconnect", async () => {
  request.mockImplementation(async (command: DesktopCommand) => {
    if (command.type === "bot_list") return { ok: true, value: [{ ...bot, provider: "missing" }] };
    if (command.type === "providers") return { ok: true, value: [] };
    return { ok: false };
  });
  render(<BotsPanel onNavigate={() => {}} />);
  fireEvent.click(await screen.findByRole("button", { name: /Reviewer/ }));
  fireEvent.mouseDown(screen.getByRole("tab", { name: "Settings" }));
  fireEvent.click(screen.getByRole("button", { name: "Edit" }));
  expect((screen.getByLabelText("Provider") as HTMLSelectElement).value).toBe("missing");
  expect((screen.getByRole("button", { name: "Save Bot" }) as HTMLButtonElement).disabled).toBe(true);
  act(() => presentation.status({ busy: false, stopped: true }));
  expect(screen.queryByLabelText("Provider")).toBeNull();
  expect(screen.getByText("Bots unavailable while disconnected.")).toBeTruthy();
});

it("rejects unsafe avatar replies and never loads a remote image", async () => {
  request.mockImplementationOnce(async () => ({ ok: true, value: [{ ...bot, avatar: "https://example.com/image.svg" }] }));
  render(<BotsPanel onNavigate={() => {}} />);
  await screen.findByText("Bots could not be loaded.");
  expect(screen.queryByRole("img")).toBeNull();
});
