import { Item } from "./components/ui/item.js";
import { CodeBlockContent } from "./components/ui/code-block.js";
import { Calendar, CalendarDayCell, type CalendarDayCellProps } from "./components/ui/calendar.js";
import { ToggleGroup, ToggleGroupItem } from "./components/ui/toggle-group.js";
import { ConfirmAction } from "./components/ui/alert-dialog.js";
import { Badge } from "./components/ui/badge.js";
import { Card } from "./components/ui/card.js";
import { FieldLabel } from "./components/ui/field.js";
import { EmptyState } from "./components/ui/empty.js";
import { LoadingStatus } from "./components/ui/spinner.js";
import { FeedbackMessage } from "./components/ui/alert.js";
import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useStore } from "@nanostores/react";
import { CalendarDays, Clock3, List, Plus, RefreshCw } from "lucide-react";
import { Button } from "./components/ui/button.js";
import { Input } from "./components/ui/input.js";
import { NativeSelect, NativeSelectOption } from "./components/ui/native-select.js";
import { Textarea } from "./components/ui/textarea.js";
import type { DesktopCronExecution, DesktopCronTaskSummary } from "../../src/desktop/cron-service.js";
import { parseCronSchedule } from "../../src/cron-schedule.js";
import { presentation, sidebarExpanded } from "./presentation.js";
import "./schedules.css";

type Filter = "all" | "active" | "paused" | "failed";
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const timestamp = (value: unknown): value is string => typeof value === "string" && Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value;
const encoder = new TextEncoder();
const bounded = (value: unknown, limit: number): value is string => typeof value === "string" && value.length <= limit && encoder.encode(value).byteLength <= limit;
/** IPC data remains untrusted presentation data; reject malformed or oversized histories as a whole. */
export function parseScheduleList(value: unknown): DesktopCronTaskSummary[] {
  if (!Array.isArray(value) || value.length > 100 || encoder.encode(JSON.stringify(value)).byteLength > 3_000_000) throw new Error("Invalid schedule response.");
  const ids = new Set<string>();
  return value.map((task) => {
    if (!task || typeof task !== "object" || Array.isArray(task) || !bounded(task.id, 36) || !uuid.test(task.id) || ids.has(task.id)
      || !["active", "paused", "finished"].includes(task.state) || !["cron", "once"].includes(task.kind)
      || (task.nextRunAt !== undefined && !timestamp(task.nextRunAt)) || (task.lastRunAt !== undefined && !timestamp(task.lastRunAt))
      || (task.state === "active") !== (task.nextRunAt !== undefined)
      || (task.state === "finished" && task.kind !== "once")
      || (task.schedule !== undefined && !bounded(task.schedule, 128))
      || (task.recentRuns !== undefined && (!Array.isArray(task.recentRuns) || task.recentRuns.length > 10))) throw new Error("Invalid schedule response.");
    ids.add(task.id);
    const runIds = new Set<string>();
    const recentRuns = task.recentRuns?.map((run: DesktopCronExecution) => {
      if (!run || typeof run !== "object" || Array.isArray(run) || !bounded(run.id, 36) || !uuid.test(run.id) || runIds.has(run.id) || !timestamp(run.startedAt)
        || !["running", "succeeded", "failed", "cancelled", "interrupted"].includes(run.status)
        || (run.finishedAt !== undefined && !timestamp(run.finishedAt))
        || (run.durationMs !== undefined && (!Number.isSafeInteger(run.durationMs) || run.durationMs < 0))
        || (run.model !== undefined && !bounded(run.model, 128)) || (run.report !== undefined && !bounded(run.report, 1024))
        || (run.error !== undefined && !bounded(run.error, 512))) throw new Error("Invalid execution history.");
      runIds.add(run.id);
      return { id: run.id, startedAt: run.startedAt, status: run.status, finishedAt: run.finishedAt,
        durationMs: run.durationMs, model: run.model, report: run.report, error: run.error };
    });
    return { id: task.id, state: task.state, kind: task.kind, nextRunAt: task.nextRunAt,
      lastRunAt: task.lastRunAt, schedule: task.schedule, recentRuns };
  });
}
const failed = (task: DesktopCronTaskSummary) => task.recentRuns?.[0]?.status === "failed";
const dateLabel = (value: string) => new Date(value).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short", timeZone: "UTC" });
const taskLabel = (task: DesktopCronTaskSummary) => `${task.kind === "cron" ? "Recurring" : "One-time"} · ${task.id.slice(0, 8)}`;

const ScheduleCalendarContext = createContext<{ tasks: DesktopCronTaskSummary[]; select: (id: string) => void } | null>(null);

function ScheduleDay({ children, ...props }: CalendarDayCellProps) {
  const calendar = useContext(ScheduleCalendarContext);
  const entries = calendar?.tasks.filter(task => task.state === "active" && task.nextRunAt?.startsWith(props.day.isoDate));
  return <CalendarDayCell {...props}>{children}{!props.day.outside && entries?.map(task =>
    <Button key={task.id} variant="outline" size="sm" title={task.id} onClick={() => calendar?.select(task.id)}>
      {task.nextRunAt!.slice(11, 16)} · {task.id.slice(0, 8)}
    </Button>
  )}</CalendarDayCell>;
}

const scheduleDays = { Day: ScheduleDay };

function scheduleTone(state: DesktopCronTaskSummary["state"] | DesktopCronExecution["status"]) {
  if (state === "active" || state === "succeeded") return "success";
  if (state === "paused" || state === "running" || state === "interrupted") return "warning";
  return state === "failed" ? "destructive" : "secondary";
}

function scheduleValid(kind: "cron" | "once", expression: string, at: string): boolean {
  if (kind === "once") return !!at && Number.isFinite(Date.parse(`${at}Z`)) && Date.parse(`${at}Z`) > Date.now();
  try { parseCronSchedule(expression); return !/[\u0000-\u001f\u007f]/.test(expression); } catch { return false; }
}

/** Enable retry only after the trusted host's slash bridge supports /cron retry. */
export function SchedulesPanel({ retrySupported = false, sidebarTarget, active = true }: { retrySupported?: boolean; sidebarTarget?: HTMLElement | null; active?: boolean } = {}) {
  const activity = useStore(presentation.activity);
  const [tasks, setTasks] = useState<DesktopCronTaskSummary[]>([]);
  const [filter, setFilter] = useState<Filter>("all");
  const [view, setView] = useState<"list" | "calendar">("list");
  const [selected, setSelected] = useState<string | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [creating, setCreating] = useState(false);
  const [kind, setKind] = useState<"cron" | "once">("cron");
  const [expression, setExpression] = useState("0 9 * * *");
  const [at, setAt] = useState("");
  const [prompt, setPrompt] = useState("");
  const [month, setMonth] = useState(() => { const now = new Date(); return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)); });
  const alive = useRef(false);
  const locked = useRef(false);
  const generation = useRef(0);
  const lifecycle = useRef(0);
  const unavailable = activity.stopped || activity.busy || pending || loading;
  const live = () => alive.current && !presentation.activity.get().stopped;

  const refresh = useCallback(async () => {
    if (!alive.current || presentation.activity.get().stopped) return;
    const current = ++generation.current;
    setLoading(true);
    try {
      const response = await window.dragons.request({ type: "automation_list" });
      if (!alive.current || presentation.activity.get().stopped || current !== generation.current) return;
      if (!response.ok) throw new Error(response.error.code === "CLOSED" ? "The Desktop connection is closed." : "Schedules could not be loaded. Refresh to try again.");
      setTasks(parseScheduleList(response.value));
      setError("");
    } catch {
      if (alive.current && !presentation.activity.get().stopped && current === generation.current) {
        setTasks([]); setError("Schedules could not be loaded. Refresh to try again.");
      }
    } finally { if (alive.current && current === generation.current) setLoading(false); }
  }, []);
  useEffect(() => {
    alive.current = true;
    lifecycle.current++;
    if (activity.stopped) {
      generation.current++; locked.current = false;
      setTasks([]); setSelected(null); setRemoving(null); setNotice(""); setError(""); setLoading(false); setPending(false);
      setCreating(false); setPrompt(""); setAt(""); setExpression("0 9 * * *"); setKind("cron");
    } else void refresh();
    return () => { alive.current = false; generation.current++; lifecycle.current++; };
  }, [activity.stopped, refresh]);

  async function execute(content: string, created = false) {
    if (!live() || presentation.activity.get().busy || locked.current) return;
    const epoch = lifecycle.current;
    const current = () => live() && epoch === lifecycle.current;
    locked.current = true; setPending(true); setNotice(""); setError("");
    try {
      const reply = await window.dragons.request({ type: "slash", content });
      if (!current()) return;
      let actionError = "";
      if (!reply.ok) {
        actionError = reply.error.code === "BUSY" ? "The runtime is busy. No schedule action was admitted. Try again when it is idle."
          : reply.error.code === "CLOSED" ? "The Desktop connection is closed." : "The action failed. Check the refreshed execution history before retrying.";
      } else {
        const result = reply.value as { kind?: unknown; text?: unknown } | null;
        if (result?.kind !== "text" || typeof result.text !== "string") actionError = "The runtime returned an unexpected schedule result.";
        else {
          setNotice(result.text.slice(0, 32000));
          if (created && result.text.startsWith("Cron task created:")) { setCreating(false); setPrompt(""); }
        }
      }
      // Refresh even on run failure: the failure record is authoritative, not an optimistic UI update.
      await refresh();
      if (actionError && current()) setError(actionError);
    } catch {
      // A lost reply does not establish whether the host accepted the action.
      if (current()) await refresh();
      if (current()) setError("The schedule action could not be confirmed. Refresh and check its state before trying again.");
    } finally { if (current()) { locked.current = false; setPending(false); } }
  }
  const shown = tasks.filter((task) => filter === "all" || (filter === "failed" ? failed(task) : task.state === filter));
  const detail = tasks.find((task) => task.id === selected);
  const counts = { all: tasks.length, active: tasks.filter((task) => task.state === "active").length,
    paused: tasks.filter((task) => task.state === "paused").length, failed: tasks.filter(failed).length };
  const validPrompt = !!prompt.trim() && prompt.length <= 4000 && !/[\u0000-\u001f\u007f]/.test(prompt);
  const validSchedule = scheduleValid(kind, expression, at);
  const hasHistory = tasks.some((task) => task.recentRuns !== undefined);
  const incompleteHistory = tasks.some((task) => task.recentRuns === undefined);
  function actions(task: DesktopCronTaskSummary) {
    const running = task.recentRuns?.[0]?.status === "running";
    return <div className="schedule-actions">
      {task.state !== "finished" && <Button variant="outline" disabled={unavailable || running} onClick={() => void execute(`/cron ${task.state === "paused" ? "resume" : "pause"} ${task.id}`)}>{task.state === "paused" ? "Resume" : "Pause"}</Button>}
      <Button variant="outline" disabled={unavailable || running || task.state === "finished"} onClick={() => void execute(`/cron trigger ${task.id}`)}>Run now</Button>
      {failed(task) && <Button variant="outline" disabled={unavailable || running || !retrySupported} title={!retrySupported ? "Retry is not supported by this Desktop connection." : undefined} onClick={() => { if (retrySupported) void execute(`/cron retry ${task.id}`); }}>Retry</Button>}
      <Button variant="outline" disabled={unavailable || running} onClick={() => setRemoving(task.id)}>Remove schedule</Button>
    </div>;
  }
  return <section className="schedules-panel" aria-label="Schedules">
    {sidebarTarget && createPortal(<div className="contextual-navigation" hidden={!active}>
      <Button variant="outline" className="new-session" disabled={unavailable || creating} onClick={() => { setCreating(true); sidebarExpanded.set(false); }}><Plus size="var(--icon-sm)" />New schedule</Button>
      <FieldLabel>Show schedules<NativeSelect aria-label="Sidebar schedule filter" value={filter} onChange={(event) => setFilter(event.target.value as Filter)}>{(["all", "active", "paused", "failed"] as const).map((value) => <NativeSelectOption key={value} value={value} disabled={value === "failed" && !hasHistory}>{value[0]!.toUpperCase() + value.slice(1)} ({counts[value]})</NativeSelectOption>)}</NativeSelect></FieldLabel>
      <div className="sidebar-scroll"><div className="section-heading"><h2>Scheduled tasks</h2><span>{shown.length}</span></div>
        {loading && <LoadingStatus className="sidebar-empty" role="none">Loading schedules…</LoadingStatus>}
        {!loading && !error && !activity.stopped && !shown.length && <EmptyState size="compact" description={tasks.length ? "No matching schedules." : "No schedules yet."} />}
        {shown.map((task) => <Button variant="ghost" className="management-nav-item" key={task.id} aria-label={`Select ${taskLabel(task)}`} aria-current={selected === task.id ? "page" : undefined} disabled={unavailable || creating} onClick={() => { setSelected(task.id); setRemoving(null); sidebarExpanded.set(false); }}><Clock3 size="var(--icon-sm)" /><span><strong>{taskLabel(task)}</strong><small>{task.state} · {task.schedule}</small></span></Button>)}
      </div>
    </div>, sidebarTarget)}
    <header className="schedules-header"><div><span className="schedule-eyebrow">AUTOMATION / WORKSPACE</span><h2>Schedules</h2><p>Read-only agent checks, on your schedule.</p></div>
      {!sidebarTarget && <Button className="schedule-primary" disabled={unavailable} onClick={() => setCreating(true)}><Plus size="var(--icon-sm)" aria-hidden="true" /> New schedule</Button>}</header>
    <div className="schedule-toolbar">
      <ToggleGroup type="single" value={filter} onValueChange={value => { if (value) setFilter(value as Filter); }} className="schedule-filters" aria-label="Filter schedules">
        {(["all", "active", "paused", "failed"] as const).map(value =>
          <ToggleGroupItem key={value} value={value} disabled={value === "failed" && !hasHistory}>
            {value[0]!.toUpperCase() + value.slice(1)} <span>{value === "failed" && !hasHistory && incompleteHistory ? "—" : counts[value]}</span>
          </ToggleGroupItem>
        )}
      </ToggleGroup>
      <div className="schedule-views">
        <ToggleGroup type="single" aria-label="Schedule view" value={view} onValueChange={value => { if (value === "list" || value === "calendar") setView(value); }}>
          <ToggleGroupItem value="list" aria-label="List view"><List aria-hidden="true" /></ToggleGroupItem>
          <ToggleGroupItem value="calendar" aria-label="Calendar view"><CalendarDays aria-hidden="true" /></ToggleGroupItem>
        </ToggleGroup>
        <Button variant="outline" size="icon" aria-label="Refresh schedules" disabled={unavailable || loading} onClick={() => void refresh()}><RefreshCw aria-hidden="true" /></Button>
      </div>
    </div>
    <p className="schedule-boundary">READ tools only · runs while Desktop is open · times in UTC · up to 100 schedules</p>
    {incompleteHistory && <FeedbackMessage variant="warning" role="note">Execution history is unavailable for some schedules. Failed filtering includes only reported failures.</FeedbackMessage>}
    {!retrySupported && tasks.some(failed) && <FeedbackMessage variant="warning" role="note">Retry is not available through this Desktop connection.</FeedbackMessage>}
    {activity.stopped && <FeedbackMessage variant="warning">The Desktop connection is closed.</FeedbackMessage>}
    {activity.busy && <FeedbackMessage variant="warning">The runtime is busy. Schedule actions are temporarily unavailable.</FeedbackMessage>}
    {notice && <FeedbackMessage>{notice}</FeedbackMessage>}{error && <FeedbackMessage variant="destructive">{error}</FeedbackMessage>}
    <ConfirmAction open={removing !== null && tasks.some(task => task.id === removing)} onOpenChange={open => { if (!open) setRemoving(null); }}
      title="Confirm schedule removal" description={`Remove schedule ${removing}? It will no longer run. This cannot be undone here.`}
      action="Confirm remove schedule" cancel="Keep schedule"
      disabled={unavailable || tasks.find(task => task.id === removing)?.recentRuns?.[0]?.status === "running"}
      onConfirm={() => { if (removing) void execute(`/cron remove ${removing}`); }} />
    {creating && <Card asChild><form className="schedule-create" aria-label="Create schedule" onSubmit={(event) => {
      event.preventDefault();
      if (!validPrompt || !scheduleValid(kind, expression, at) || unavailable) return;
      const schedule = kind === "cron" ? expression.trim() : new Date(`${at}Z`).toISOString();
      void execute(`/cron ${kind === "cron" ? "add" : "once"} ${schedule} -- ${prompt.trim()}`, true);
    }}><h3>New schedule</h3><FieldLabel>Timing<NativeSelect value={kind} disabled={unavailable} onChange={(event) => setKind(event.target.value as "cron" | "once")}><NativeSelectOption value="cron">Recurring</NativeSelectOption><NativeSelectOption value="once">One-time</NativeSelectOption></NativeSelect></FieldLabel>
      {kind === "cron" ? <FieldLabel>Cron expression (UTC)<Input value={expression} maxLength={120} disabled={unavailable} onChange={(event) => setExpression(event.target.value)} /><small>Minute · hour · day · month · weekday. The runtime validates the expression.</small></FieldLabel>
        : <FieldLabel>Run at (UTC)<Input type="datetime-local" value={at} disabled={unavailable} onChange={(event) => setAt(event.target.value)} /></FieldLabel>}
      {(kind === "cron" ? !!expression : !!at) && !validSchedule && <FeedbackMessage variant="destructive">{kind === "cron" ? "Enter a valid five-field UTC cron expression." : "Choose a future date and time in UTC."}</FeedbackMessage>}
      <FieldLabel>Task instructions<Textarea value={prompt} maxLength={4000} rows={3} disabled={unavailable} onChange={(event) => setPrompt(event.target.value)} /></FieldLabel>
      {!!prompt && !validPrompt && <FeedbackMessage variant="destructive">Instructions must be a single line of 1–4,000 characters without control characters.</FeedbackMessage>}
      <p>Describe a read-only check. Do not include secrets. Submitting saves the schedule and authorizes its future READ runs; no WRITE or EXECUTE tools are enabled.</p>
      <div className="schedule-actions"><Button className="schedule-primary" type="submit" disabled={unavailable || !validPrompt || !validSchedule}>Create schedule</Button><Button variant="outline" type="button" disabled={pending} onClick={() => setCreating(false)}>Cancel</Button></div></form></Card>}
    {loading && <LoadingStatus>Loading schedules…</LoadingStatus>}
    {!loading && !error && !activity.stopped && !shown.length && <EmptyState icon={Clock3} title={tasks.length ? "No matching schedules" : "No schedules yet"}
      description={tasks.length ? "Choose another filter to see scheduled checks." : "Create a read-only check to run once or on a recurring schedule."} />}
    {view === "list" && shown.length > 0 && <div className="schedule-list" aria-label="Scheduled tasks">{shown.map((task) => <Card size="sm" key={task.id} asChild><article className="schedule-row"><div><Button variant="ghost" className="schedule-title" onClick={() => setSelected(task.id)}>{taskLabel(task)}</Button><p><code>{task.schedule ?? task.kind}</code> · {task.nextRunAt ? `Next ${dateLabel(task.nextRunAt)} UTC` : "No upcoming run"}</p></div><Badge variant={scheduleTone(failed(task) ? "failed" : task.state)}>{failed(task) ? "failed" : task.state}</Badge>{actions(task)}</article></Card>)}</div>}
    {view === "calendar" && <div className="schedule-calendar">
      <p>Next reserved occurrences only, not a projection of future recurring runs. Paused and finished tasks have no calendar entry.</p>
      <ScheduleCalendarContext.Provider value={{ tasks: shown, select: setSelected }}>
        <Calendar month={month} onMonthChange={setMonth} timeZone="UTC" showOutsideDays={false}
          labels={{ labelPrevious: () => "Previous month", labelNext: () => "Next month" }}
          components={scheduleDays} />
      </ScheduleCalendarContext.Provider>
    </div>}
    {detail && <Card asChild><aside className="schedule-detail" aria-label="Schedule details"><header><div><span className="schedule-eyebrow">SCHEDULE DETAILS</span><h3>{taskLabel(detail)}</h3></div><Button variant="outline" aria-label="Close schedule details" onClick={() => setSelected(null)}>Close</Button></header><p className="schedule-id">{detail.id}</p><p>{detail.schedule ?? detail.kind} · {detail.state} · UTC</p>{actions(detail)}
      {retrySupported && detail.state === "finished" && failed(detail) && <p>Retry creates a separate paused one-time task and runs it once now. The original stays finished.</p>}
      <h4>Last 10 executions</h4>{detail.recentRuns === undefined ? <FeedbackMessage variant="warning" role="note">Execution history is unavailable for this schedule through this Desktop connection.</FeedbackMessage> : <><p className="schedule-boundary">Saved in this workspace’s profile history. Reports are redacted and limited to 1 KB; older runs are discarded.</p>
      {!detail.recentRuns.length && <EmptyState size="compact" description="No recorded executions. Older runs before history tracking are not reconstructed." />}</>}
      <ol className="schedule-history">{detail.recentRuns?.map((run) => <Item asChild key={run.id}><li><div className="schedule-run-heading"><Badge variant={scheduleTone(run.status)}>{run.status}</Badge><time dateTime={run.startedAt}>{dateLabel(run.startedAt)} UTC</time></div><dl><div><dt>Model</dt><dd>{run.model ?? "Not recorded"}</dd></div><div><dt>Duration</dt><dd>{run.durationMs === undefined ? "Not recorded" : `${(run.durationMs / 1000).toFixed(2)} s`}</dd></div></dl>{run.report && <CodeBlockContent wrap aria-label="Execution report">{run.report}</CodeBlockContent>}{run.error && <FeedbackMessage variant="destructive" role="note"><CodeBlockContent wrap aria-label="Execution error">{run.error}</CodeBlockContent></FeedbackMessage>}{!run.report && !run.error && <>{run.status === "running" ? <LoadingStatus role="note">Execution is in progress. Refresh for its result.</LoadingStatus> : <EmptyState size="compact" description="No report was recorded." />}</>}</li></Item>)}</ol></aside></Card>}
  </section>;
}
