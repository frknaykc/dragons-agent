import { randomBytes } from "node:crypto";
import { opendir } from "node:fs/promises";
import { createMembershipCache, knownMemberships } from "./statistics-memberships.js";
import type { StatisticsSample } from "./statistics-sample.js";
import { isSessionId, type SessionProvider } from "../session-store.js";
import { alias, checkedDirectory, count, digest, safeName, type ProfileUsage, type UsageEvent } from "../profile-usage.js";
import { SkillLearningStorage, retainedEvidence } from "../skill-learning-storage.js";
import type { DesktopStatisticsContexts, DesktopStatisticsProjects, DesktopStatisticsSummary, StatisticsContextMeasurement, StatisticsMetric, StatisticsInventory, StatisticsProject, StatisticsRank } from "./statistics-contracts.js";

const unavailable = { coverage: "unavailable", since: null, value: null } as const;
const partial = <T>(value: T, since: string): StatisticsMetric<T> => ({ coverage: "partial", since, value });
const base = (asOf: string) => ({ version: 1, scope: "active_profile", asOf }) as const;
const first = (at: string | undefined, next: string) => !at || next < at ? next : at;
const cmp = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;
const sort = (map: Map<string, StatisticsRank>) => [...map.values()].sort((a,b) => b.count - a.count || cmp(a.label,b.label));
function add(rows: Map<string, StatisticsRank>, label: string, amount = 1, key = label) {
  const n = (rows.get(key)?.count ?? 0) + amount;
  if (!count(n)) throw new Error("Statistics capacity exceeded.");
  rows.set(key, { label, count: n });
}
function metrics(events: UsageEvent[]) {
  const models = new Map<string, StatisticsRank>(); const projects = new Map<string, StatisticsRank>(); const bots = new Map<string, StatisticsRank>();
  const days = new Map<string, number>(); let total: number | null = null;
  let sinceRun: string | undefined, sinceToken: string | undefined, sinceBot: string | undefined, sinceProject: string | undefined;
  for (const e of events) {
    if (e.kind === "bot") { add(bots, e.bot, 1, e.bot.split(" · ").at(-1)); sinceBot = first(sinceBot,e.at); continue; }
    sinceRun = first(sinceRun,e.at); add(models, e.model);
    const day = localDay(new Date(e.at)); days.set(day, (days.get(day) ?? 0) + 1);
    if (e.tokens === null) continue;
    total = (total ?? 0) + e.tokens; if (!count(total)) throw new Error("Statistics capacity exceeded.");
    sinceToken = first(sinceToken,e.at);
    if (e.project) { add(projects, e.project, e.tokens, e.project.split(" · ").at(-1)); sinceProject = first(sinceProject,e.at); }
  }
  return { models: sort(models), projects: sort(projects), bots: sort(bots), days, total, sinceRun, sinceToken, sinceBot, sinceProject };
}
function localDay(at: Date) { return `${at.getFullYear()}-${String(at.getMonth()+1).padStart(2,"0")}-${String(at.getDate()).padStart(2,"0")}`; }
export class StaleStatisticsCursor extends Error {}
type ContextRow = { label: string; context: StatisticsContextMeasurement };
type Snapshot<T> = { rows: T[]; since: string | null; asOf: string; index: number };

// A read owns its queue slot until both filesystem operations have stopped, even on failure.
async function readPair<A, B>(left: Promise<A>, right: Promise<B>): Promise<[A, B]> {
  const [a, b] = await Promise.allSettled([left, right]);
  if (a.status === "rejected") throw a.reason;
  if (b.status === "rejected") throw b.reason;
  return [a.value, b.value];
}

/** Cursors hold bounded projections only: no transcript, session ID, path or resume handle. */
function pager<T>() {
  const cursors = new Map<string, { snapshot: Snapshot<T>; expires: number }>();
  return {
    clear: () => cursors.clear(),
    take(cursor: string) {
      const entry = cursors.get(cursor); cursors.delete(cursor);
      if (!entry || performance.now() >= entry.expires) throw new StaleStatisticsCursor();
      return entry.snapshot;
    },
    page(snapshot: Snapshot<T>) {
      const rows = snapshot.rows.slice(snapshot.index, snapshot.index + 25); snapshot.index += rows.length;
      let nextCursor: string | null = null;
      if (snapshot.index < snapshot.rows.length) {
        if (cursors.size >= 8) cursors.delete(cursors.keys().next().value!);
        nextCursor = randomBytes(16).toString("hex"); cursors.set(nextCursor,{ snapshot, expires: performance.now()+300_000 });
      }
      const metric: StatisticsInventory<T[]> = rows.length ? { coverage: "partial", since: snapshot.since, value: rows } : unavailable;
      return { nextCursor, metric };
    },
  };
}
export function createStatisticsReader(profile: string, sessionsDirectory: string, usage: ProfileUsage, providers: ReadonlySet<SessionProvider>, sample?: StatisticsSample) {
  const contextPages = pager<ContextRow>(); const projectPages = pager<StatisticsProject>();
  const membershipCache = createMembershipCache();
  const learning = new SkillLearningStorage(profile);
  let epoch = 0; let inFlight = 0; let closed = false;
  // Two panel generations can overlap during attachment/profile initialization. Queue only one
  // panel (three reads); hand off occupied slots without admitting extra filesystem work.
  const waiting: Array<(admitted: boolean) => void> = [];
  const invalidate = () => { epoch++; for (const wake of waiting.splice(0)) wake(false); contextPages.clear(); projectPages.clear(); membershipCache.clear(); };
  function check(start: number) { if (epoch !== start) throw new StaleStatisticsCursor(); }
  async function read<T>(op: (start: number, asOf: string) => Promise<T>) {
    if (closed) throw new StaleStatisticsCursor();
    const start = epoch;
    if (inFlight < 4) inFlight++;
    else {
      if (waiting.length >= 3) throw new Error("Statistics request limit reached.");
      if (!await new Promise<boolean>(wake => waiting.push(wake))) throw new StaleStatisticsCursor();
    }
    try { check(start); return await op(start,new Date().toISOString()); }
    finally { const wake = waiting.shift(); if (wake) wake(true); else inFlight--; }
  }
  return {
    invalidate, close() { closed = true; invalidate(); },
    summary(): Promise<DesktopStatisticsSummary> { return read(async (start, asOf) => {
      if (sample) return structuredClone(sample.summary);
      const [ledger, skills] = await readPair(usage.read(), learning.read()); check(start);
      if (!["ready", "legacy", "absent"].includes(skills.state)) throw new Error("Invalid skill evidence.");
      const m = metrics(ledger.events); const rows = new Map<string, StatisticsRank>(); let sinceSkill: string | undefined;
      if (skills.state === "ready" && skills.evidence) for (const o of retainedEvidence(skills.evidence,Date.parse(asOf)).observations) {
        const target = o.target; const name = safeName(target.id) ? target.id : "Skill";
        const label = target.scope === "USER" && safeName(target.id) ? `User · ${name}` : alias(name,digest(profile,target.scope,target.workspace ?? "",target.id));
        add(rows,label); sinceSkill = first(sinceSkill,o.committedAt);
      }
      const days = []; const at = new Date(asOf); at.setHours(12,0,0,0);
      for (let i = 0; i < 90 && m.sinceRun; i++) {
        const day = localDay(at); if (day < localDay(new Date(m.sinceRun))) break;
        days.unshift({ day, count: m.days.get(day) ?? null }); at.setDate(at.getDate()-1);
      }
      return { ...base(asOf), models: m.sinceRun ? partial(m.models.slice(0,5),m.sinceRun) : unavailable,
        skills: sinceSkill ? partial(sort(rows).slice(0,5),sinceSkill) : unavailable, bots: m.sinceBot ? partial(m.bots.slice(0,5),m.sinceBot) : unavailable,
        projectTokens: m.sinceProject ? partial(m.projects.slice(0,5),m.sinceProject) : unavailable,
        totalTokens: m.sinceToken && m.total !== null ? partial(m.total,m.sinceToken) : unavailable,
        activity: m.sinceRun ? partial({ timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone, days },m.sinceRun) : unavailable };
    }); },
    projects(cursor?: string): Promise<DesktopStatisticsProjects> { return read(async (start,asOf) => {
      const snapshot = cursor ? projectPages.take(cursor) : await (async () => {
        const [ledger, memberships] = await readPair(usage.read(), knownMemberships(sessionsDirectory, usage, providers, membershipCache, () => check(start)));
        const m = metrics(ledger.events);
        // Retained historical assignments still matter after a move (even when usage was not reported).
        for (const e of ledger.events) if (e.kind === "run" && e.project) {
          const key = e.project.split(" · ").at(-1)!;
          if (!memberships.has(key)) memberships.set(key, e.project);
        }
        const totals = new Map(m.projects.map(r => [r.label.split(" · ").at(-1)!, r.count]));
        const rows = [...memberships].map(([key, label]) => ({ label, count: totals.get(key) ?? null }));
        rows.sort((a, b) => (b.count ?? -1) - (a.count ?? -1) || cmp(a.label, b.label));
        return { rows: sample ? [...sample.projects, ...rows] : rows, since: m.sinceProject ?? sample?.since ?? null, asOf, index: 0 };
      })(); check(start); const page = projectPages.page(snapshot);
      return { ...base(snapshot.asOf), projects: page.metric, nextCursor: page.nextCursor };
    }); },
    contexts(cursor?: string): Promise<DesktopStatisticsContexts> { return read(async (start,asOf) => {
      const snapshot = cursor ? contextPages.take(cursor) : await (async () => {
        const ledger = await usage.read(); const known = new Map<string, StatisticsContextMeasurement>();
        for (const e of ledger.events) if (e.kind === "run") {
          const prev = known.get(e.session); if (!prev || prev.unit === "unavailable" || e.at >= prev.measuredAt) known.set(e.session,{ unit: "characters", used: e.used, maximum: e.maximum, measuredAt: e.at });
        }
        const rows: ContextRow[] = []; let inspected = 0; let since: string | undefined;
        if (await checkedDirectory(sessionsDirectory)) for await (const entry of await opendir(sessionsDirectory)) {
          if (++inspected > 8192) break;
          if (!entry.isFile() || !entry.name.endsWith(".json")) continue;
          const id = entry.name.slice(0,-5); if (!isSessionId(id)) continue;
          const key = usage.sessionKey(id); const context = known.get(key) ?? { unit: "unavailable" };
          if (context.unit !== "unavailable") since = first(since,context.measuredAt);
          rows.push({ label: alias("Session",key), context });
        }
        const time = (r: ContextRow) => r.context.unit === "unavailable" ? "" : r.context.measuredAt;
        rows.sort((a,b) => cmp(time(b),time(a)) || cmp(a.label,b.label));
        return { rows: sample ? [...sample.contexts, ...rows] : rows, since: since ?? sample?.since ?? null, asOf, index: 0 };
      })(); check(start); const page = contextPages.page(snapshot);
      return { ...base(snapshot.asOf), sessions: page.metric, nextCursor: page.nextCursor };
    }); },
  };
}
