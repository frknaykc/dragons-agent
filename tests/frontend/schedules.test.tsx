import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { SchedulesPanel, parseScheduleList } from "../../desktop/src/SchedulesPanel.js";
import { presentation } from "../../desktop/src/presentation.js";

const active = "00000000-0000-0000-0000-000000000001";
const paused = "00000000-0000-0000-0000-000000000002";
const failed = "00000000-0000-0000-0000-000000000003";
const fixtures = [
  { id: active, kind: "cron", state: "active", schedule: "0 9 * * *", nextRunAt: "2027-01-15T09:00:00.000Z", recentRuns: [] },
  { id: paused, kind: "cron", state: "paused", schedule: "0 8 * * *", recentRuns: [] },
  { id: failed, kind: "once", state: "finished", schedule: "2027-01-01T09:00:00.000Z", recentRuns: [{
    id: "00000000-0000-0000-0000-000000000004", status: "failed", startedAt: "2027-01-01T09:00:00.000Z",
    finishedAt: "2027-01-01T09:00:01.000Z", model: "fixture/read", durationMs: 1000, report: "Read-only report", error: "Provider unavailable",
  }] },
];
const request = vi.fn();
beforeEach(() => {
  presentation.status({ busy: false, stopped: false });
  request.mockReset();
  request.mockImplementation(async (command) => command.type === "automation_list" ? { ok: true, value: fixtures }
    : { ok: true, value: { kind: "text", text: "Cron action completed." } });
  Object.defineProperty(window, "dragons", { configurable: true, value: { request } });
});
afterEach(() => { cleanup(); vi.useRealTimers(); });

describe("Schedules automation center", () => {
  it("requires confirmation to remove a schedule and refreshes the authoritative list", async () => {
    let removed = false;
    request.mockImplementation(async (command) => {
      if (command.type === "automation_list") return { ok: true, value: removed ? [] : [fixtures[0]] };
      removed = true;
      return { ok: true, value: { kind: "text", text: "Cron task removed." } };
    });
    render(<SchedulesPanel />);
    fireEvent.click(await screen.findByRole("button", { name: "Remove schedule" }));
    expect(request.mock.calls.filter(([command]) => command.type === "slash")).toHaveLength(0);
    fireEvent.click(screen.getByRole("button", { name: "Keep schedule" }));
    expect(screen.queryByRole("group", { name: "Confirm schedule removal" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Remove schedule" }));
    fireEvent.click(screen.getByRole("button", { name: "Confirm remove schedule" }));
    await screen.findByText("No schedules yet");
    expect(request).toHaveBeenCalledWith({ type: "slash", content: `/cron remove ${active}` });
  });
  it("filters real tasks, shows saved details and routes explicit Retry", async () => {
    render(<SchedulesPanel retrySupported />);
    await screen.findByRole("button", { name: "One-time · 00000000" });
    fireEvent.click(screen.getByRole("radio", { name: "Failed 1" }));
    expect(screen.queryAllByRole("button", { name: "Recurring · 00000000" })).toHaveLength(0);
    fireEvent.click(screen.getByRole("button", { name: "One-time · 00000000" }));
    const detail = screen.getByRole("complementary", { name: "Schedule details" });
    expect(within(detail).getByText("fixture/read")).toBeTruthy();
    expect(within(detail).getByText("1.00 s")).toBeTruthy();
    expect(within(detail).getByLabelText("Execution report").textContent).toBe("Read-only report");
    expect(within(detail).getByLabelText("Execution error").textContent).toBe("Provider unavailable");
    expect(within(detail).getByText(/original stays finished/i)).toBeTruthy();
    fireEvent.click(within(detail).getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(request).toHaveBeenCalledWith({ type: "slash", content: `/cron retry ${failed}` }));
    await screen.findByText("Cron action completed.");
  });
  it("pauses, resumes and manually triggers through slash commands only", async () => {
    render(<SchedulesPanel />);
    await screen.findByRole("button", { name: "Pause" });
    fireEvent.click(screen.getByRole("button", { name: "Pause" }));
    await screen.findByText("Cron action completed.");
    expect(request).toHaveBeenCalledWith({ type: "slash", content: `/cron pause ${active}` });
    await waitFor(() => expect((screen.getByRole("button", { name: "Resume" }) as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(screen.getByRole("button", { name: "Resume" }));
    await waitFor(() => expect(request).toHaveBeenCalledWith({ type: "slash", content: `/cron resume ${paused}` }));
    await waitFor(() => expect((screen.getAllByRole("button", { name: "Run now" })[0] as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(screen.getAllByRole("button", { name: "Run now" })[0]!);
    await waitFor(() => expect(request).toHaveBeenCalledWith({ type: "slash", content: `/cron trigger ${active}` }));
  });
  it("creates only on deliberate form submission and never sends task text as chat", async () => {
    request.mockImplementation(async (command) => command.type === "automation_list" ? { ok: true, value: [] }
      : { ok: true, value: { kind: "text", text: `Cron task created: ${active}` } });
    render(<SchedulesPanel />);
    await screen.findByText("No schedules yet");
    fireEvent.click(screen.getByRole("button", { name: "New schedule" }));
    fireEvent.change(screen.getByLabelText("Task instructions"), { target: { value: "Read build status" } });
    expect(request.mock.calls.filter(([command]) => command.type === "slash")).toHaveLength(0);
    fireEvent.click(screen.getByRole("button", { name: "Create schedule" }));
    await waitFor(() => expect(request).toHaveBeenCalledWith({ type: "slash", content: "/cron add 0 9 * * * -- Read build status" }));
    await waitFor(() => expect(screen.queryByRole("form", { name: "Create schedule" })).toBeNull());
    expect(request.mock.calls.some(([command]) => command.type === "send")).toBe(false);
  });
  it("calendar shows only actual next occurrences in UTC", async () => {
    vi.setSystemTime(new Date("2027-01-01T00:00:00.000Z"));
    render(<SchedulesPanel />);
    await screen.findByRole("button", { name: "Pause" });
    fireEvent.click(screen.getByRole("radio", { name: "Calendar view" }));
    expect(screen.getByRole("button", { name: "09:00 · 00000000" })).toBeTruthy();
    expect(screen.getByText(/Next reserved occurrences only/)).toBeTruthy();
    fireEvent.click(screen.getByRole("radio", { name: "Paused 1" }));
    expect(screen.queryByRole("button", { name: "09:00 · 00000000" })).toBeNull();
  });
  it("does not double-submit, disables busy actions and ignores results after shutdown", async () => {
    let finish!: (value: unknown) => void;
    request.mockImplementation((command) => command.type === "automation_list" ? Promise.resolve({ ok: true, value: fixtures })
      : new Promise((resolve) => { finish = resolve; }));
    render(<SchedulesPanel />);
    const pause = await screen.findByRole("button", { name: "Pause" });
    act(() => presentation.status({ busy: true, stopped: false }));
    expect((pause as HTMLButtonElement).disabled).toBe(true);
    act(() => presentation.status({ busy: false, stopped: false }));
    fireEvent.click(pause); fireEvent.click(pause);
    expect(request.mock.calls.filter(([command]) => command.type === "slash")).toHaveLength(1);
    act(() => presentation.status({ busy: false, stopped: true }));
    await act(async () => finish({ ok: true, value: { kind: "text", text: "late private result" } }));
    expect(screen.queryByText("late private result")).toBeNull();
    expect(screen.queryByRole("button", { name: "Pause" })).toBeNull();
  });
  it("refreshes actual history after a rejected action without optimistic state changes", async () => {
    request.mockImplementation(async (command) => command.type === "automation_list" ? { ok: true, value: fixtures }
      : { ok: false, error: { code: "BUSY", message: "Busy" } });
    render(<SchedulesPanel />);
    fireEvent.click(await screen.findByRole("button", { name: "Pause" }));
    await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("runtime is busy"));
    expect(request.mock.calls.filter(([command]) => command.type === "automation_list")).toHaveLength(2);
    expect(screen.getByRole("button", { name: "Pause" })).toBeTruthy();
  });
  it("does not offer an unsupported retry command by default", async () => {
    render(<SchedulesPanel />);
    const retry = await screen.findByRole("button", { name: "Retry" });
    expect((retry as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(retry);
    expect(request.mock.calls.filter(([command]) => command.type === "slash")).toHaveLength(0);
    expect(screen.getByText(/Retry is not available through this Desktop connection/)).toBeTruthy();
  });
  it("distinguishes unavailable history from a verified empty history", async () => {
    request.mockResolvedValue({ ok: true, value: [{ id: paused, kind: "cron", state: "paused" }] });
    render(<SchedulesPanel />);
    fireEvent.click(await screen.findByRole("button", { name: "Recurring · 00000000" }));
    expect(screen.getByText(/Execution history is unavailable for this schedule/)).toBeTruthy();
    expect(screen.queryByText(/No recorded executions/)).toBeNull();
    expect((screen.getByRole("radio", { name: /Failed/ }) as HTMLButtonElement).disabled).toBe(true);
  });
  it("rejects invalid dates, cron ranges and multiline instructions before IPC", async () => {
    vi.setSystemTime(new Date("2027-01-01T00:00:00.000Z"));
    render(<SchedulesPanel />);
    await screen.findByRole("button", { name: "Pause" });
    fireEvent.click(screen.getByRole("button", { name: "New schedule" }));
    fireEvent.change(screen.getByLabelText("Task instructions"), { target: { value: "Read status" } });
    fireEvent.change(screen.getByLabelText(/Cron expression/), { target: { value: "99 9 * * *" } });
    expect((screen.getByRole("button", { name: "Create schedule" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(screen.getByLabelText("Timing"), { target: { value: "once" } });
    fireEvent.change(screen.getByLabelText("Run at (UTC)"), { target: { value: "2026-12-31T09:00" } });
    expect((screen.getByRole("button", { name: "Create schedule" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(screen.getByLabelText("Run at (UTC)"), { target: { value: "2027-01-15T09:30" } });
    fireEvent.change(screen.getByLabelText("Task instructions"), { target: { value: "Read\nstatus" } });
    expect(screen.getByText(/Instructions must be a single line/)).toBeTruthy();
    fireEvent.submit(screen.getByRole("form", { name: "Create schedule" }));
    expect(request.mock.calls.filter(([command]) => command.type === "slash")).toHaveLength(0);
  });
  it("refreshes history when an action transport fails, without claiming a retry", async () => {
    request.mockImplementation(async (command) => {
      if (command.type === "automation_list") return { ok: true, value: fixtures };
      throw new Error("transport disconnected");
    });
    render(<SchedulesPanel />);
    fireEvent.click(await screen.findByRole("button", { name: "Pause" }));
    await screen.findByRole("alert");
    expect(request.mock.calls.filter(([command]) => command.type === "automation_list")).toHaveLength(2);
    expect(screen.queryByText("Cron action completed.")).toBeNull();
  });
  it("discards in-flight results and clears drafts across stop and reconnect", async () => {
    let finish!: (value: unknown) => void;
    request.mockImplementation((command) => command.type === "automation_list" ? Promise.resolve({ ok: true, value: fixtures })
      : new Promise((resolve) => { finish = resolve; }));
    render(<SchedulesPanel />);
    await screen.findByRole("button", { name: "Pause" });
    fireEvent.click(screen.getByRole("button", { name: "New schedule" }));
    fireEvent.change(screen.getByLabelText("Task instructions"), { target: { value: "Private draft" } });
    fireEvent.click(screen.getByRole("button", { name: "Pause" }));
    act(() => presentation.status({ busy: false, stopped: true }));
    expect(screen.queryByDisplayValue("Private draft")).toBeNull();
    act(() => presentation.status({ busy: false, stopped: false }));
    await screen.findByRole("button", { name: "Pause" });
    await act(async () => finish({ ok: true, value: { kind: "text", text: "obsolete result" } }));
    expect(screen.queryByText("obsolete result")).toBeNull();
    expect((screen.getByRole("button", { name: "Pause" }) as HTMLButtonElement).disabled).toBe(false);
  });
  it("creates a one-time check in UTC without depending on local timezone", async () => {
    vi.setSystemTime(new Date("2027-01-01T00:00:00.000Z"));
    request.mockImplementation(async (command) => command.type === "automation_list" ? { ok: true, value: [] }
      : { ok: true, value: { kind: "text", text: `Cron task created: ${active} (2027-01-15T09:30:00.000Z)` } });
    render(<SchedulesPanel />);
    await screen.findByText("No schedules yet");
    fireEvent.click(screen.getByRole("button", { name: "New schedule" }));
    fireEvent.change(screen.getByLabelText("Timing"), { target: { value: "once" } });
    fireEvent.change(screen.getByLabelText("Run at (UTC)"), { target: { value: "2027-01-15T09:30" } });
    fireEvent.change(screen.getByLabelText("Task instructions"), { target: { value: "Read status -- do not execute" } });
    fireEvent.click(screen.getByRole("button", { name: "Create schedule" }));
    await waitFor(() => expect(request).toHaveBeenCalledWith({ type: "slash", content: "/cron once 2027-01-15T09:30:00.000Z -- Read status -- do not execute" }));
    await waitFor(() => expect(screen.queryByRole("form", { name: "Create schedule" })).toBeNull());
  });
  it("retains creation drafts when the host rejects or cannot confirm creation", async () => {
    request.mockImplementation(async (command) => command.type === "automation_list" ? { ok: true, value: [] }
      : { ok: true, value: { kind: "text", text: "Usage: /cron add …" } });
    render(<SchedulesPanel />);
    await screen.findByText("No schedules yet");
    fireEvent.click(screen.getByRole("button", { name: "New schedule" }));
    fireEvent.change(screen.getByLabelText("Task instructions"), { target: { value: "Read status" } });
    fireEvent.click(screen.getByRole("button", { name: "Create schedule" }));
    await screen.findByText("Usage: /cron add …");
    expect(screen.getByDisplayValue("Read status")).toBeTruthy();
    await waitFor(() => expect((screen.getByRole("button", { name: "Create schedule" }) as HTMLButtonElement).disabled).toBe(false));
    request.mockImplementation(async (command) => command.type === "automation_list" ? { ok: true, value: [] }
      : { ok: true, value: { kind: "unknown" } });
    fireEvent.click(screen.getByRole("button", { name: "Create schedule" }));
    await screen.findByText("The runtime returned an unexpected schedule result.");
    expect(screen.getByDisplayValue("Read status")).toBeTruthy();
  });
  it("filters all, active and paused tasks without hiding finished records from All", async () => {
    render(<SchedulesPanel />);
    await screen.findByRole("button", { name: "One-time · 00000000" });
    expect(screen.getByRole("radio", { name: "All 3" }).getAttribute("aria-checked")).toBe("true");
    fireEvent.click(screen.getByRole("radio", { name: "Active 1" }));
    expect(screen.getAllByRole("article")).toHaveLength(1);
    expect(screen.getByRole("button", { name: "Pause" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Resume" })).toBeNull();
    fireEvent.click(screen.getByRole("radio", { name: "Paused 1" }));
    expect(screen.getAllByRole("article")).toHaveLength(1);
    expect(screen.getByRole("button", { name: "Resume" })).toBeTruthy();
    fireEvent.click(screen.getByRole("radio", { name: "All 3" }));
    expect(screen.getAllByRole("article")).toHaveLength(3);
    const finished = screen.getByRole("button", { name: "One-time · 00000000" }).closest("article")!;
    expect(within(finished).queryByRole("button", { name: "Resume" })).toBeNull();
    expect((within(finished).getByRole("button", { name: "Run now" }) as HTMLButtonElement).disabled).toBe(true);
  });
  it("navigates leap-year calendar months and opens only a saved next occurrence", async () => {
    vi.setSystemTime(new Date("2028-02-01T00:00:00.000Z"));
    request.mockResolvedValue({ ok: true, value: [{ ...fixtures[0], nextRunAt: "2028-02-29T09:00:00.000Z" }] });
    const { container } = render(<SchedulesPanel />);
    await screen.findByRole("button", { name: "Pause" });
    fireEvent.click(screen.getByRole("radio", { name: "Calendar view" }));
    expect(container.querySelectorAll('[data-slot="calendar"] [data-day]:not([data-outside])')).toHaveLength(29);
    expect(screen.getAllByRole("button", { name: "09:00 · 00000000" })).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: "09:00 · 00000000" }));
    expect(screen.getByRole("complementary", { name: "Schedule details" })).toBeTruthy();
    expect(screen.getByText(active)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Close schedule details" }));
    const nextMonth = screen.getByRole("button", { name: "Next month" });
    act(() => nextMonth.focus());
    fireEvent.click(nextMonth);
    expect(document.activeElement).toBe(nextMonth);
    expect(container.querySelectorAll('[data-slot="calendar"] [data-day]:not([data-outside])')).toHaveLength(31);
    expect(screen.queryByRole("button", { name: "09:00 · 00000000" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Previous month" }));
    expect(screen.getByRole("button", { name: "09:00 · 00000000" })).toBeTruthy();
  });
  it("renders exactly ten authoritative executions and preserves reports as plain text", async () => {
    const runs = Array.from({ length: 10 }, (_, index) => ({
      id: `00000000-0000-0000-0000-${String(index + 10).padStart(12, "0")}`,
      startedAt: `2027-01-${String(20 - index).padStart(2, "0")}T09:00:00.000Z`,
      status: index === 0 ? "failed" : "succeeded", durationMs: index === 0 ? 0 : undefined,
      report: `Saved report ${index}: <img src=x onerror=alert(1)>`,
    }));
    request.mockResolvedValue({ ok: true, value: [{ ...fixtures[2], recentRuns: runs }] });
    render(<SchedulesPanel />);
    fireEvent.click(await screen.findByRole("button", { name: "One-time · 00000000" }));
    const detail = screen.getByRole("complementary", { name: "Schedule details" });
    const entries = within(detail).getAllByRole("listitem");
    expect(entries).toHaveLength(10);
    runs.forEach((run, index) => {
      expect(within(entries[index]!).getByLabelText("Execution report").textContent).toBe(run.report);
      expect(entries[index]!.querySelector("time")!.dateTime).toBe(run.startedAt);
    });
    expect(within(detail).getByText("0.00 s")).toBeTruthy();
    expect(within(detail).getAllByText("Not recorded")).toHaveLength(19);
    expect(detail.querySelector("img")).toBeNull();
  });
  it("disables actions for a running check and updates details only from refreshed data", async () => {
    const running = { ...fixtures[0], recentRuns: [{ ...fixtures[2]!.recentRuns[0], status: "running", report: undefined, error: undefined, durationMs: undefined }] };
    request.mockResolvedValue({ ok: true, value: [running] });
    render(<SchedulesPanel />);
    const pause = await screen.findByRole("button", { name: "Pause" });
    expect((pause as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole("button", { name: "Run now" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Recurring · 00000000" }));
    expect(screen.getByText("Execution is in progress. Refresh for its result.")).toBeTruthy();
    request.mockResolvedValue({ ok: true, value: [{ ...running, recentRuns: [{ ...running.recentRuns[0], status: "succeeded", report: "Confirmed report" }] }] });
    fireEvent.click(screen.getByRole("button", { name: "Refresh schedules" }));
    await screen.findByText("Confirmed report");
    expect(screen.queryByText("Execution is in progress. Refresh for its result.")).toBeNull();
    expect((screen.getAllByRole("button", { name: "Pause" })[0] as HTMLButtonElement).disabled).toBe(false);
  });
  it("recovers from malformed listings without inventing an empty workspace", async () => {
    request.mockResolvedValue({ ok: true, value: [{ id: "invalid" }] });
    render(<SchedulesPanel />);
    await screen.findByRole("alert");
    expect(screen.queryByText("No schedules yet")).toBeNull();
    expect(screen.queryByRole("article")).toBeNull();
    request.mockResolvedValue({ ok: true, value: fixtures });
    fireEvent.click(screen.getByRole("button", { name: "Refresh schedules" }));
    await screen.findByRole("button", { name: "Pause" });
    expect(screen.queryByRole("alert")).toBeNull();
  });
  it("does not read or render a late action result after unmount", async () => {
    let finish!: (value: unknown) => void;
    request.mockImplementation((command) => command.type === "automation_list" ? Promise.resolve({ ok: true, value: fixtures })
      : new Promise((resolve) => { finish = resolve; }));
    const { unmount } = render(<SchedulesPanel />);
    fireEvent.click(await screen.findByRole("button", { name: "Pause" }));
    unmount();
    await act(async () => finish({ ok: true, value: { kind: "text", text: "late result" } }));
    expect(request.mock.calls.filter(([command]) => command.type === "automation_list")).toHaveLength(1);
    expect(screen.queryByText("late result")).toBeNull();
  });
  it("rejects invalid metadata and history instead of inventing records", () => {
    expect(() => parseScheduleList([...fixtures, fixtures[0]])).toThrow();
    expect(() => parseScheduleList([{ ...fixtures[0], recentRuns: [{ status: "success" }] }])).toThrow();
    expect(() => parseScheduleList(Array(101).fill(fixtures[0]))).toThrow();
    expect(() => parseScheduleList([{ ...fixtures[2], recentRuns: Array(11).fill(fixtures[2]!.recentRuns[0]) }])).toThrow();
    expect(() => parseScheduleList([{ ...fixtures[0], nextRunAt: undefined }])).toThrow();
    expect(() => parseScheduleList([{ ...fixtures[1], nextRunAt: "2027-01-15T09:00:00.000Z" }])).toThrow();
    expect(() => parseScheduleList([{ ...fixtures[2], kind: "cron" }])).toThrow();
    expect(() => parseScheduleList([{ ...fixtures[2], recentRuns: [{ ...fixtures[2]!.recentRuns[0], report: "€".repeat(400) }] }])).toThrow();
    expect(() => parseScheduleList([{ ...fixtures[2], recentRuns: [{ ...fixtures[2]!.recentRuns[0], durationMs: -1 }] }])).toThrow();
    expect(() => parseScheduleList([{ ...fixtures[2], recentRuns: [fixtures[2]!.recentRuns[0], fixtures[2]!.recentRuns[0]] }])).toThrow();
    expect(parseScheduleList(fixtures)).toEqual(fixtures);
  });
});
