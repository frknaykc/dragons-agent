import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { notify, ToastNotifications } from "../../desktop/src/ToastNotifications.js";
import { SessionMetadataDialog, SessionDetails } from "../../desktop/src/SessionDetails.js";
import { presentation } from "../../desktop/src/presentation.js";

beforeEach(() => {
  presentation.currentSession.set("feedback-session");
  presentation.activity.set({ busy: false, stopped: false });
  presentation.sessions.set([{ id: "feedback-session", provider: "fixture", updatedAt: "2026-10-30T12:00:00.000Z" }]);
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });
describe("bounded presentation feedback", () => {
  it("refreshes context after skill selection and shows disconnected state instead of loading", async () => {
    const request = vi.fn().mockResolvedValue({ ok: true, value: { skills: [], plan: { tasks: [] } } });
    Object.defineProperty(window, "dragons", { configurable: true, value: { request } });
    render(<SessionDetails context />);
    await screen.findByText("No skills selected for this session.");
    request.mockResolvedValueOnce({ ok: true, value: { skills: [{ id: "review", scope: "PROJECT" }], plan: { tasks: [] } } });
    act(() => { window.dispatchEvent(new Event("dragons:skills-changed")); });
    await screen.findByText("PROJECT · review");
    act(() => presentation.activity.set({ busy: false, stopped: true }));
    expect(screen.getByText("Session details unavailable while disconnected.")).toBeTruthy();
    expect(screen.queryByText(/Loading session details/)).toBeNull();
  });
  it("shows inert, dismissible feedback and clears it across session changes", async () => {
    render(<ToastNotifications />);
    act(() => notify("Saved <script>inert</script>"));
    expect(await screen.findByText("Saved <script>inert</script>")).toBeTruthy();
    expect(document.querySelector("script")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Dismiss notification" }));
    expect(screen.queryByRole("button", { name: "Dismiss notification" })).toBeNull();
    act(() => notify("New notification"));
    expect(await screen.findByText("New notification")).toBeTruthy();
    act(() => presentation.currentSession.set("next-session"));
    expect(screen.queryByText("New notification")).toBeNull();
  });
  it.each(["resolved", "rejected"])("ignores a stale %s metadata reply even after returning to the same session", async (outcome) => {
    let resolve!: (reply: { ok: true; value: boolean }) => void;
    let reject!: (error: Error) => void;
    const request = vi.fn(() => new Promise<{ ok: true; value: boolean }>((yes, no) => { resolve = yes; reject = no; }));
    Object.defineProperty(window, "dragons", { configurable: true, value: { request } });
    render(<SessionMetadataDialog sessionId="feedback-session" onClose={vi.fn()} />);
    fireEvent.change(screen.getByLabelText("Session title"), { target: { value: "Review" } });
    fireEvent.click(screen.getByRole("button", { name: "Save details" }));
    expect(request).toHaveBeenCalledWith({ type: "session_metadata", sessionId: "feedback-session", title: "Review", tags: "[]" });
    act(() => { presentation.currentSession.set("another-session"); presentation.currentSession.set("feedback-session"); });
    await act(async () => { if (outcome === "resolved") resolve({ ok: true, value: true }); else reject(new Error("detached")); });
    expect(screen.queryByText("Session details saved.")).toBeNull();
    expect(screen.queryByText(/Could not save/)).toBeNull();
  });
});
