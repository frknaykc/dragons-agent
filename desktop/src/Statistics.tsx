import { Item } from "./components/ui/item.js";
import { Badge } from "./components/ui/badge.js";
import { EmptyState } from "./components/ui/empty.js";
import { LoadingStatus } from "./components/ui/spinner.js";
import { FeedbackMessage } from "./components/ui/alert.js";
import { useCallback, useContext, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { ArrowLeft } from "lucide-react";
import { Button } from "./components/ui/button.js";
import type { StatisticsInventory } from "../../src/desktop/statistics-contracts.js";
import { presentation } from "./presentation.js";
import { useStatisticsRead } from "./statistics-read.js";
import { WorkspaceReadRoute } from "./workspace-route.js";
import { ContextPreview, Dashboard, Disclosure } from "./statistics/Dashboard.js";
import { ContextDial, unmeasured, When } from "./statistics/Indicators.js";
import { number } from "./statistics/model.js";
import "./statistics.css";

function InventoryCoverage({ metric }: { metric: StatisticsInventory<unknown> }) {
  return <p className="stat-note">Bounded profile inventory · {metric.since ? <>Earliest retained measurement <When at={metric.since} /></> : "No retained measurement date"}</p>;
}

function Result<T>({ view, retry, children }: { view: {state: "loading" | "error"} | {state: "ready"; data: T}; retry: () => void; children: (data: T) => ReactNode }) {
  if (view.state === "ready") return children(view.data);
  return view.state === "loading" ? <LoadingStatus skeleton>Loading measurements…</LoadingStatus> : <FeedbackMessage variant="destructive">Measurements could not be loaded. <Button variant="outline" onClick={retry}>Try again</Button></FeedbackMessage>;
}
function PageControls({ page, next, restarted, load, asOf }: {page: number; next: string | null; restarted: boolean; asOf: string; load: (cursor?: string, page?: number) => void}) {
  return <div className="stat-pager" onClickCapture={e => {
    // The single-use button disappears during the read; keep keyboard users in this section.
    if ((e.target as HTMLElement).closest("button")) e.currentTarget.closest("section")?.querySelector<HTMLButtonElement>("h2 button")?.focus();
  }}><span><Badge role="status">{restarted ? "Previous page expired. Showing page 1." : `Page ${page}`}</Badge> · As of <When at={asOf} /></span>
    {page > 1 && <Button variant="outline" onClick={() => load()}>First page</Button>}{next && <Button variant="outline" onClick={() => load(next, page + 1)}>Next page</Button>}</div>;
}
function Measurements({ owned, header }: { owned: () => boolean; header: (scope: string, awaiting?: boolean) => ReactNode }) {
  const summary = useStatisticsRead("statistics_read", owned);
  const projects = useStatisticsRead("statistics_projects", owned);
  const contexts = useStatisticsRead("statistics_contexts", owned);
  const data = summary.view.state === "ready" ? summary.view.data : undefined;
  const awaiting = !!data && !data.demo && [data.totalTokens, data.activity, data.models, data.skills, data.bots, data.projectTokens].every(metric => metric.value === null && metric.since === null)
    && contexts.view.state === "ready" && contexts.view.data.sessions.since === null
    && projects.view.state === "ready" && projects.view.data.projects.since === null;
  return <>{header(data?.demo ? `Demo · ${data.demo.daily.length} days` : "Active profile", awaiting)}
    <Result view={summary.view} retry={() => summary.load()}>{data => <Dashboard data={data} contextPage={contexts.view.state === "ready" ? contexts.view.page : undefined}
      context={<Result view={contexts.view} retry={() => contexts.load()}>{page => <ContextPreview data={page} />}</Result>} />}</Result>
    <Disclosure title="Known projects"><p>Current session assignments and retained run records across this profile’s workspaces. Older assignments may be missing if their session records exceed the scan limit. A missing token count is not zero.</p>
      <Result view={projects.view} retry={() => projects.load()}>{data => <><InventoryCoverage metric={data.projects} />{data.projects.value?.length ? <ul className="stat-ranks">{data.projects.value.map(row => <Item asChild key={row.label}><li><span>{row.label}</span><strong>{row.count === null ? unmeasured : <>{number.format(row.count)} <small>{row.count === 1 ? "token" : "tokens"}</small></>}</strong></li></Item>)}</ul> : <EmptyState size="compact" description={data.projects.value ? "No known projects found in the available records." : "No retained project inventory."} />}
        {projects.view.state === "ready" && <PageControls {...projects.view} asOf={data.asOf} next={data.nextCursor} load={projects.load} />}</>}</Result></Disclosure>
    <Disclosure title="Session inventory"><p>Last available measurement for each session. Viewing a row does not open the session.</p>
      <Result view={contexts.view} retry={() => contexts.load()}>{data => <><InventoryCoverage metric={data.sessions} />{data.sessions.value?.length ? <ul className="stat-contexts">{data.sessions.value.map((s, i) => <Item asChild key={i}><li><strong>{s.label}</strong><ContextDial context={s.context} /></li></Item>)}</ul> : <EmptyState size="compact" description={data.sessions.value ? "No sessions found in the available records." : "No retained session inventory."} />}
        {contexts.view.state === "ready" && <PageControls {...contexts.view} asOf={data.asOf} next={data.nextCursor} load={contexts.load} />}</>}</Result></Disclosure></>;
}
function backToChat() {
  presentation.showPane(null);
  requestAnimationFrame(() => { if (!presentation.pane.get()) document.getElementById("prompt")?.focus(); });
}
function StatisticsPage() {
  const epoch = useRef(0);
  const [generation, setGeneration] = useState(0);
  const heading = useRef<HTMLHeadingElement>(null);
  const owned = useCallback(() => epoch.current === generation && presentation.pane.get() === "statistics" && !presentation.activity.get().stopped, [generation]);
  useLayoutEffect(() => {
    heading.current?.focus();
    const invalidate = () => setGeneration(++epoch.current);
    const off = [presentation.sessionLifecycle.listen(invalidate), presentation.currentSession.listen(invalidate), presentation.pane.listen(invalidate),
      presentation.profiles.listen((a,b) => { if (a?.current !== b?.current) invalidate(); }),
      presentation.activity.listen((a,b) => { if (a.stopped !== b?.stopped) invalidate(); })];
    return () => { off.forEach(fn => fn()); };
  }, []);
  const header = (scope: string, awaiting = false) => <header className="stat-header"><h1 tabIndex={-1} ref={heading} id="statistics-heading">Statistics</h1><Badge variant="secondary" className={awaiting ? "stat-awaiting" : "stat-scope"} role={awaiting ? "status" : undefined}>{awaiting ? "Awaiting activity" : scope}</Badge>
    {scope === "Active profile" && !presentation.activity.get().stopped && <small className="stat-guide">— Not measured</small>}
    <Button variant="outline" type="button" onClick={backToChat}><ArrowLeft size="var(--icon-sm)" aria-hidden="true" /> Back to chat</Button></header>;
  return <section className="statistics-page" aria-labelledby="statistics-heading" onKeyDown={e => { if (e.key === "Escape" && !e.defaultPrevented) { e.preventDefault(); backToChat(); } }}>
    {presentation.activity.get().stopped ? <>{header("Active profile")}<FeedbackMessage variant="warning">Statistics are unavailable while disconnected.</FeedbackMessage></> : <Measurements key={generation} owned={owned} header={header} />}</section>;
}
export function Statistics() {
  const route = useContext(WorkspaceReadRoute);
  return route === null ? null : <StatisticsPage key={route} />;
}
