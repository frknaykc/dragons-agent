import { useLayoutEffect, useRef, useState } from "react";
import { validCalendar } from "./statistics/model.js";
import { presentation } from "./presentation.js";
import type { StatisticsDay } from "../../src/desktop/statistics-contracts.js";
import type { DesktopStatisticsCommand, DesktopStatisticsContexts, DesktopStatisticsProjects, DesktopStatisticsSummary } from "../../src/desktop/statistics-contracts.js";

type Replies = { statistics_read: DesktopStatisticsSummary; statistics_projects: DesktopStatisticsProjects; statistics_contexts: DesktopStatisticsContexts };
type Kind = DesktopStatisticsCommand["type"];
const object = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
function stamp(v: unknown): v is string {
  if (typeof v !== "string" || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(v)) return false;
  const date = new Date(v);
  return Number.isFinite(date.getTime()) && date.toISOString() === v;
}
const count = (v: unknown) => typeof v === "number" && Number.isSafeInteger(v) && v >= 0;
const label = (v: unknown) => typeof v === "string" && v.length > 0 && v.length <= 512 && !/[\p{C}]/u.test(v);
const rows = (v: unknown, max: number, check: (row: unknown) => boolean) => Array.isArray(v) && v.length <= max && v.every(check);
const rank = (v: unknown) => object(v) && label(v.label) && count(v.count);
function sampleDetails(v: unknown, activity: unknown) {
  if (!object(v) || !object(activity) || !object(activity.value) || !Array.isArray(activity.value.days)) return false;
  const days = activity.value.days;
  const labels = v.projectLabels;
  return count(v.sessions) && count(v.averageContext) && count(v.successfulRuns) && rows(v.mcps, 5, rank)
    && Array.isArray(labels) && labels.length > 0 && rows(labels, 5, label) && new Set(labels).size === labels.length
    && Array.isArray(v.daily) && v.daily.length === days.length && v.daily.length > 0 && v.daily.length <= 90
    && v.daily.every((d,i) => object(d) && d.day === days[i]?.day && count(d.input) && count(d.output) && count(d.cached)
      && Array.isArray(d.projects) && d.projects.length === labels.length && d.projects.every(count))
    && Array.isArray(v.windows) && v.windows.length === 3 && v.windows.every((w,i) => object(w) && w.days === (i+1)*30 && count(w.tokens) && count(w.previous));
}
function metric(v: unknown, check: (value: unknown) => boolean) {
  return object(v) && (v.coverage === "unavailable" ? v.value === null && (v.since === null || stamp(v.since))
    : (v.coverage === "partial" || v.coverage === "complete") && stamp(v.since) && check(v.value));
}
// since applies to the snapshot (not only this page). With no timestamp, every row must be unmeasured.
function inventory(v: unknown, check: (row: unknown) => boolean, unmeasured: (row: unknown) => boolean) {
  if (object(v) && v.coverage === "partial" && v.since === null) return rows(v.value, 25, row => check(row) && unmeasured(row));
  return metric(v, list => rows(list, 25, check));
}
function valid<K extends Kind>(kind: K, v: unknown): v is Replies[K] {
  if (!object(v) || v.version !== 1 || v.scope !== "active_profile" || !stamp(v.asOf)) return false;
  if (kind === "statistics_read") return [v.models, v.skills, v.bots, v.projectTokens].every(m => metric(m, list => rows(list, 5, rank)))
    && metric(v.totalTokens, count) && metric(v.activity, a => object(a) && label(a.timeZone) && rows(a.days, 90, d => object(d)
      && typeof d.day === "string" && /^\d{4}-\d\d-\d\d$/.test(d.day) && (d.count === null || count(d.count)))
      && validCalendar(a.days as StatisticsDay[], a.timeZone as string, v.asOf as string))
    && (v.demo === undefined || sampleDetails(v.demo, v.activity));
  if (v.nextCursor !== null && !(typeof v.nextCursor === "string" && /^[a-f0-9]{32}$/.test(v.nextCursor))) return false;
  return kind === "statistics_projects" ? inventory(v.projects, row => object(row) && label(row.label) && (row.count === null || count(row.count)), row => object(row) && row.count === null)
    : inventory(v.sessions, row => object(row) && label(row.label) && object(row.context)
      && (row.context.unit === "unavailable" || ((row.context.unit === "tokens" || row.context.unit === "characters")
        && count(row.context.used) && count(row.context.maximum) && stamp(row.context.measuredAt))), row => object(row) && object(row.context) && row.context.unit === "unavailable");
}

type Result<T> = { state: "loading" | "error" } | { state: "ready"; data: T; page: number; restarted: boolean };
/** Retain just one response per section. Single-use cursors are not history entries. */
export function useStatisticsRead<K extends Kind>(kind: K, owned: () => boolean) {
  const [view, setView] = useState<Result<Replies[K]>>({ state: "loading" });
  const action = useRef<(cursor?: string, page?: number) => void>(() => {});
  useLayoutEffect(() => {
    let live = true;
    let pending = false;
    let refreshQueued = false, paginated = false;
    const current = () => live && owned();
    const load = async (cursor?: string, page = 1, refresh = false) => {
      if (!current() || pending) return;
      pending = true;
      if (!refresh) setView({ state: "loading" });
      try {
        let reply = await window.dragons.request(kind === "statistics_read" || !cursor ? { type: kind } : { type: kind, cursor });
        if (!current()) return;
        const restarted = !!cursor && !reply.ok && reply.error.code === "STALE_SESSION";
        if (restarted) reply = await window.dragons.request({ type: kind });
        if (!current()) return;
        if (!reply.ok || !valid(kind, reply.value)) throw new Error();
        paginated = "nextCursor" in reply.value && (reply.value.nextCursor !== null || (!restarted && page > 1));
        setView({ state: "ready", data: reply.value, page: restarted ? 1 : page, restarted });
      } catch {
        if (current()) setView({ state: "error" });
      } finally { pending = false; }
      if (refreshQueued) {
        refreshQueued = false;
        if (!paginated && current()) void load(undefined, 1, true);
      }
    };
    action.current = load;
    const off = presentation.activity.listen((next, previous) => {
      // Refresh in place without consuming a cursor or resetting an inventory being browsed.
      if (!previous?.busy || next.busy || paginated || !current()) return;
      if (pending) refreshQueued = true;
      else void load(undefined, 1, true);
    });
    queueMicrotask(() => void load());
    return () => { live = false; off(); action.current = () => {}; };
  }, [kind, owned]);
  return { view, load: (cursor?: string, page?: number) => action.current(cursor, page) };
}
