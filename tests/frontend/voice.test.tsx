import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { VoiceControl } from "../../desktop/src/VoiceControl.js";
import { presentation } from "../../desktop/src/presentation.js";
import type { DesktopBridgeReply, DesktopCommand } from "../../dist/desktop/bridge.js";

const id = "00000000-0000-0000-0000-000000000001";
const other = "00000000-0000-0000-0000-000000000002";
const ready = { available: true, state: "idle", recordingMs: 10000, stopBehavior: "cancel-and-discard" };
function deferred<T>() { let resolve!: (value: T) => void; const promise = new Promise<T>((done) => { resolve = done; }); return { promise, resolve }; }
beforeEach(() => { presentation.currentSession.set(id); presentation.status({ busy: false, stopped: false }); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
function fixture(available = true) {
  const result = deferred<DesktopBridgeReply>();
  const submit = vi.fn((event: React.FormEvent) => event.preventDefault());
  const request = vi.fn((message: DesktopCommand): Promise<DesktopBridgeReply> => message.type === "voice_start" ? result.promise
    : Promise.resolve({ ok: true, value: available ? ready : { ...ready, available: false, reason: "not_configured" } }));
  Object.defineProperty(window, "dragons", { configurable: true, value: { request, events: async () => [] } });
  const view = render(<><form onSubmit={submit}><textarea id="prompt" /><VoiceControl /></form></>);
  const prompt = document.getElementById("prompt") as HTMLTextAreaElement;
  async function start() { await waitFor(() => expect((screen.getByRole("button", { name: "Dictate a draft" }) as HTMLButtonElement).disabled).toBe(false)); fireEvent.click(screen.getByRole("button", { name: "Dictate a draft" })); }
  async function finish(transcript = "<script>literal</script> /new @file", sessionId = id) {
    await act(async () => result.resolve({ ok: true, value: { sessionId, transcript } }));
  }
  return { ...view, request, submit, prompt, start, finish, result };
}

describe("Voice composer control", () => {
  it("fails closed without host configuration and does not request credentials or start capture", async () => {
    const f = fixture(false);
    await screen.findByText(/explicit OpenAI Platform voice binding/);
    expect((screen.getByRole("button", { name: "Dictate a draft" }) as HTMLButtonElement).disabled).toBe(true);
    expect(f.request.mock.calls.every(([command]) => command.type === "voice_status")).toBe(true);
  });
  it("inserts a bounded literal draft and dispatches input, never submits", async () => {
    const f = fixture(); const input = vi.fn(); f.prompt.addEventListener("input", input);
    await f.start(); expect(f.request).toHaveBeenCalledWith({ type: "voice_start", sessionId: id });
    await f.finish(); expect(f.prompt.value).toBe("<script>literal</script> /new @file");
    expect(document.querySelector("script")).toBeNull(); expect(input).toHaveBeenCalledTimes(1);
    expect(f.submit).not.toHaveBeenCalled(); expect(screen.getByRole("status").textContent).toContain("Review");
    expect(f.request.mock.calls.some(([command]) => command.type === "send")).toBe(false);
  });
  it("refuses to record over an existing draft", async () => {
    const f = fixture(); f.prompt.value = "existing"; await f.start();
    expect(f.prompt.value).toBe("existing"); expect(f.request.mock.calls.some(([command]) => command.type === "voice_start")).toBe(false);
  });
  it("input edits invalidate the response even when the user clears the draft again", async () => {
    const f = fixture(); await f.start(); fireEvent.input(f.prompt, { target: { value: "typing" } }); fireEvent.input(f.prompt, { target: { value: "" } });
    await f.finish(); expect(f.prompt.value).toBe(""); expect(f.request).toHaveBeenCalledWith({ type: "voice_cancel" });
  });
  it("cancel explicitly discards a late successful transcript", async () => {
    const f = fixture(); await f.start(); fireEvent.click(screen.getByRole("button", { name: "Cancel dictation and discard" }));
    await f.finish(); expect(f.prompt.value).toBe(""); expect(screen.getByRole("status").textContent).toContain("discarded");
  });
  for (const change of ["session", "busy", "disconnect", "replace", "unmount"] as const) {
    it(`rejects stale drafts after ${change}`, async () => {
      const f = fixture(); await f.start();
      act(() => {
        if (change === "session") { presentation.currentSession.set(other); presentation.currentSession.set(id); }
        if (change === "busy") { presentation.status({ busy: true, stopped: false }); presentation.status({ busy: false, stopped: false }); }
        if (change === "disconnect") presentation.status({ busy: false, stopped: true });
        if (change === "replace") { const replacement = document.createElement("textarea"); replacement.id = "prompt"; f.prompt.replaceWith(replacement); }
        if (change === "unmount") f.unmount();
      });
      await f.finish(); expect(f.prompt.value).toBe(""); expect(f.submit).not.toHaveBeenCalled();
    });
  }
  for (const transcript of ["x".repeat(8001), "", "bad\u001btext"]) {
    it(`rejects malformed host draft (${transcript.length} chars)`, async () => { const f = fixture(); await f.start(); await f.finish(transcript); expect(f.prompt.value).toBe(""); });
  }
  it("rejects drafts addressed to another session", async () => { const f = fixture(); await f.start(); await f.finish("wrong", other); expect(f.prompt.value).toBe(""); });
});
