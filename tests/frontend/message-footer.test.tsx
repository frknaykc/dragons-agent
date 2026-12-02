import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MessageActions } from "../../desktop/src/Chat.js";
import { presentation, type ChatMessage } from "../../desktop/src/presentation.js";
import type { ChatMessageTime } from "../../src/chat-presentation-contracts.js";

const sessionId = "3cb8e372-d50d-488e-a902-e4d2589a6656";
const hostLifecycle = "d339e1b8-b6c9-445a-971d-27aa95f6a19a";
const at = "2021-02-03T04:05:06.000Z";
const raw = "- **Original** `request`";
const request = vi.fn();
const branch = vi.fn();
const wholeSession = vi.fn();
const prefixPreview = { omittedMessages: 3, truncatedMessages: 2, omittedTextBytes: 40, importedHistoryExcluded: true };
function saved(provenance: ChatMessageTime["provenance"] = "host_submission"): ChatMessage {
  const role = provenance === "host_completion" ? "assistant" : "user";
  return { id: "message-1", role, text: raw, prefixPreview, presentation: { time: { at, provenance }, branch: { state: "available",
    binding: { sessionId, sourceId: sessionId, lifecycle: hostLifecycle, sourceRevision: "a".repeat(64),
      boundary: { kind: "message", messageId: "3b7ea3c2-ba55-4ce1-8721-9461e36bd901" } } } } };
}
function mount(row = saved()) {
  presentation.messages.set([row]);
  return render(<><MessageActions message={row} /><textarea id="prompt" /><button id="send">Send</button></>);
}
const trigger = () => screen.getByRole("button", { name: "Branch from this message" });
const confirm = () => screen.getByRole("button", { name: "Create new chat" });
beforeEach(() => {
  vi.clearAllMocks(); vi.stubGlobal("dragons", { request });
  // jsdom has no layout observer; the focused checkpoint tooltip uses Radix Popper.
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  presentation.status({ busy: false, stopped: false }); presentation.attachSession(sessionId);
  window.addEventListener("dragons:branch-message", branch); window.addEventListener("dragons:session-branch", wholeSession);
});
afterEach(() => {
  cleanup(); vi.unstubAllGlobals();
  window.removeEventListener("dragons:branch-message", branch); window.removeEventListener("dragons:session-branch", wholeSession);
  expect(request).not.toHaveBeenCalled(); expect(wholeSession).not.toHaveBeenCalled();
});

describe("saved message footer", () => {
  it.each([["host_submission", "Submitted"], ["host_completion", "Completed"], ["legacy_completion", "Legacy completion"]] as const)("formats %s in local time with its source and full date", (provenance, label) => {
    mount(saved(provenance));
    const time = screen.getByRole("time");
    expect(time.getAttribute("datetime")).toBe(at);
    expect(time.getAttribute("aria-label")).toContain(label);
    expect(time.getAttribute("aria-label")).toContain("2021");
    expect(time.textContent).toContain(new Intl.DateTimeFormat(undefined, { timeStyle: "short" }).format(new Date(at)));
    if (provenance === "legacy_completion") expect(time.textContent).toContain("Legacy completion");
  });

  it("does not invent a time or a branch for a stream, or offer a branch without preview", () => {
    const view = mount({ id: "message-1", role: "assistant", text: "partial" });
    expect(screen.queryByRole("time")).toBeNull(); expect(screen.queryByRole("button", { name: /branch/i })).toBeNull();
    expect(screen.queryByText("No verified branch point")).toBeNull();
    view.unmount(); const { prefixPreview: _preview, ...withoutPreview } = saved(); mount(withoutPreview);
    expect(screen.queryByRole("button", { name: /branch/i })).toBeNull();
  });

  it("opens on Cancel, explains the exact bounded history, and restores focus on Escape without a request", async () => {
    mount(); const button = trigger(); button.focus(); fireEvent.click(button);
    const dialog = screen.getByRole("alertdialog");
    expect(dialog.textContent).toMatch(/through this message/i);
    expect(dialog.textContent).toMatch(/source chat.*unchanged/i);
    expect(dialog.textContent).toMatch(/3 messages omitted/); expect(dialog.textContent).toMatch(/2 messages truncated/);
    expect(dialog.textContent).toMatch(/40 bytes omitted/); expect(dialog.textContent).toMatch(/imported history.*excluded/i);
    expect(dialog.textContent).toMatch(/no tools.*replayed/i); expect(dialog.textContent).toMatch(/nothing.*sent automatically/i);
    const cancel = screen.getByRole("button", { name: "Cancel" }); expect(document.activeElement).toBe(cancel);
    fireEvent.keyDown(cancel, { key: "Tab", shiftKey: true }); expect(document.activeElement).toBe(confirm());
    fireEvent.keyDown(confirm(), { key: "Tab" }); expect(document.activeElement).toBe(cancel);
    fireEvent.keyDown(cancel, { key: "Escape" });
    await waitFor(() => expect(document.activeElement).toBe(button));
    expect(screen.queryByRole("alertdialog")).toBeNull(); expect(branch).not.toHaveBeenCalled();
  });

  it("dispatches the selected earlier legacy row, exactly once and only after confirmation", () => {
    const row = saved("legacy_completion"), later = { ...saved("host_completion"), id: "message-2" };
    if (row.presentation?.branch.state === "available") row.presentation.branch.binding.boundary = { kind: "legacy", locator: "76060bbe-62cd-43f8-a10d-f7a9b614ac53" };
    presentation.messages.set([row, later]);
    render(<><MessageActions message={row} /><MessageActions message={later} /><textarea id="prompt" /></>);
    fireEvent.click(screen.getAllByRole("button", { name: "Branch from this message" })[0]!); expect(branch).not.toHaveBeenCalled();
    const button = confirm(); act(() => { button.click(); button.click(); });
    expect(branch).toHaveBeenCalledTimes(1);
    expect(branch.mock.calls[0]![0].detail).toEqual({ messageId: row.id, lifecycle: presentation.sessionLifecycle.get() });
  });

  it("preserves an existing or newly typed draft and leaves edit-as-draft explicit", () => {
    mount(); const prompt = screen.getByRole("textbox") as HTMLTextAreaElement;
    const send = vi.fn(); screen.getByText("Send").addEventListener("click", send);
    prompt.value = "existing"; fireEvent.click(trigger()); expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(prompt.value).toBe("existing"); prompt.value = ""; fireEvent.click(trigger());
    prompt.value = " "; fireEvent.click(confirm()); expect(prompt.value).toBe(" "); expect(branch).not.toHaveBeenCalled();
    prompt.value = ""; fireEvent.click(screen.getByRole("button", { name: "Edit draft" }));
    expect(prompt.value).toBe(raw); expect(document.activeElement).toBe(prompt); expect(send).not.toHaveBeenCalled();
  });

  it.each(["busy", "stopped", "reattach", "revision", "pane"])("discards existing consent on %s even with a retained button", (reason) => {
    const row = saved(); mount(row); fireEvent.click(trigger()); const button = confirm();
    act(() => {
      if (reason === "busy") { presentation.status({ busy: true, stopped: false }); presentation.status({ busy: false, stopped: false }); }
      if (reason === "stopped") presentation.status({ busy: false, stopped: true });
      if (reason === "reattach") presentation.attachSession(sessionId);
      if (reason === "revision") { const next = saved(); if (next.presentation?.branch.state === "available") next.presentation.branch.binding.sourceRevision = "b".repeat(64); presentation.messages.set([next]); }
      if (reason === "pane") { presentation.showPane("git"); presentation.showPane(null); }
      button.click();
    });
    expect(branch).not.toHaveBeenCalled(); expect(screen.queryByRole("alertdialog")).toBeNull();
  });

  it("keeps raw local copy usable when disconnected, including visible rejection feedback", async () => {
    mount(); act(() => presentation.status({ busy: false, stopped: true }));
    expect(screen.queryByRole("button", { name: /branch/i })).toBeNull();
    const writeText = vi.fn().mockRejectedValueOnce(new Error("denied")).mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
    const button = screen.getByRole("button", { name: "Copy message" }); button.focus(); fireEvent.click(button);
    expect(await screen.findByText(/Copy unavailable/)).toBeTruthy(); fireEvent.click(button);
    expect(await screen.findByText("Copied")).toBeTruthy(); expect(writeText.mock.calls).toEqual([[raw], [raw]]);
    expect(document.activeElement).toBe(button); expect(branch).not.toHaveBeenCalled();
  });
});
