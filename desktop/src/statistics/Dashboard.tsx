import { EmptyState } from "../components/ui/empty.js";
import { Table, TableHeader, TableBody, TableCaption, TableRow, TableHead, TableCell } from "../components/ui/table.js";
import { Collapsible, CollapsibleTrigger, CollapsibleContent } from "../components/ui/collapsible.js";
import type { ReactNode } from "react";
import { ChevronRight } from "lucide-react";
import { Button } from "../components/ui/button.js";
import type { DesktopStatisticsContexts, DesktopStatisticsSummary } from "../../../src/desktop/statistics-contracts.js";
import { CalendarHeatmap } from "./CalendarHeatmap.js";
import { ComparisonBars } from "./ComparisonBars.js";
import { ContextDial, Coverage, MetricTile, Panel, ratioLabel, SegmentedRank, unmeasured, When } from "./Indicators.js";
import { DailyTokens, TokenWindows } from "./TokenCharts.js";
import { activityModel, number } from "./model.js";

export function Disclosure({ title, children }: { title: string; children: ReactNode }) {
  return <Collapsible asChild><section className="stat-disclosure" aria-label={title}>
    <h2><CollapsibleTrigger asChild><Button variant="ghost" type="button">
      <ChevronRight size="var(--icon-sm)" aria-hidden="true" />{title}
    </Button></CollapsibleTrigger></h2>
    <CollapsibleContent>{children}</CollapsibleContent>
  </section></Collapsible>;
}

export function ContextPreview({ data }: { data: DesktopStatisticsContexts }) {
  const rows = data.sessions.value?.slice(0,5);
  return <div className="stat-context-preview"><ContextDial context={rows?.[0]?.context ?? {unit:"unavailable"}} />
    {rows?.length ? <Table><TableCaption className="sr-only">Context for sessions on this page</TableCaption><TableHeader><TableRow><TableHead>Session</TableHead><TableHead>Context</TableHead><TableHead>Usage</TableHead></TableRow></TableHeader>
      <TableBody>{rows.map(({label, context}, i) => <TableRow key={i}><TableHead scope="row">{label}</TableHead>{context.unit === "unavailable" ? <><TableCell>{unmeasured}</TableCell><TableCell>{unmeasured}</TableCell></> : <><TableCell>{number.format(context.used)} {context.unit === "characters" ? "ch" : "tokens"}</TableCell><TableCell>{context.maximum > 0 ? ratioLabel(context.used / context.maximum) : "No capacity"}</TableCell></>}</TableRow>)}</TableBody></Table>
      : <EmptyState size="compact" description={rows ? "No sessions found in the available records." : "No retained session inventory."} />}</div>;
}

export function Dashboard({ data, context, contextPage }: {data: DesktopStatisticsSummary; context: ReactNode; contextPage?: number}) {
  const model = activityModel(data.activity, data.asOf), demo = data.demo;
  const days = model.calendar.cells.length;
  const period = demo ? `${demo.daily.length} days` : "Retained usage";
  const metrics = [["Total Tokens",data.totalTokens],["Activity Overview",data.activity],["Top AI Models",data.models],["Top Skills",data.skills],["Top Bots",data.bots],["Projects by Tokens",data.projectTokens]] as const;
  return <><div className="stat-tiles" role="group" aria-label="Key measurements">
    <MetricTile title="Total Tokens" value={data.totalTokens.value} partial={data.totalTokens.coverage === "partial"} />
    <MetricTile title="Total Runs" value={model.runs} partial={data.activity.coverage === "partial"} />
    <MetricTile title="Active Days" value={model.activeDays === null ? null : `${number.format(model.activeDays)} / ${model.measuredDays}`} partial={data.activity.coverage === "partial"} />
    <MetricTile title="Sessions" value={demo?.sessions ?? null} />
    <MetricTile title="Avg. Context" value={demo ? `${number.format(demo.averageContext)} ch` : null} />
    <MetricTile title="Success Rate" value={demo && model.runs ? `${(100 * demo.successfulRuns / model.runs).toFixed(1)}%` : null} />
  </div><div className="stat-pair">
    <Panel title="Activity Overview" subtitle={`Daily runs${days ? ` · ${days} days` : ""}`}><CalendarHeatmap model={model.calendar} zone={model.zone} /></Panel>
    <Panel title="Token Consumption" subtitle={`Input / output / cached${demo ? ` · ${period}` : ""}`}><DailyTokens demo={demo} /></Panel>
  </div><div className="stat-rank-grid">
    <SegmentedRank title="Top AI Models" unit="Runs" metric={data.models} /><SegmentedRank title="Top Skills" unit="Inclusions" metric={data.skills} />
    <SegmentedRank title="Top Bots" unit="Starts" metric={data.bots} /><SegmentedRank title="Top MCPs" unit="Calls" metric={{value:demo?.mcps ?? null}} />
  </div><div className="stat-pair">
    <Panel title="Session Context" subtitle={contextPage && contextPage > 1 ? `Session inventory · page ${contextPage}` : "Latest sessions"}>{context}</Panel>
    <SegmentedRank title="Projects by Tokens" unit="tokens" subtitle={`Top five · ${period}`} metric={data.projectTokens} total={data.totalTokens.value} />
  </div><div className="stat-pair stat-trends">
    <Panel title="Time Range Comparison" subtitle="Tokens · change vs previous equal period"><TokenWindows rows={demo?.windows} /></Panel>
    <Panel title="Token Usage by Project" subtitle={`Daily tokens${demo ? ` · ${period}` : ""}`}><DailyTokens demo={demo} byProject /></Panel>
  </div><Disclosure title="Measurement details">
    <p>As of <When at={data.asOf} />. Partial figures describe retained evidence, not lifetime usage. Reported tokens include unassigned usage and are not a billing total.</p>
    <p>Active days are shown out of {model.measuredDays} measured days. Session inventory pages are not profile totals.</p>
    <dl className="stat-coverage">{metrics.map(([name,metric]) => <div key={name}><dt>{name}</dt><dd><Coverage metric={metric} /></dd></div>)}</dl>
    <section aria-label="Recorded runs by window"><h3>Recorded runs by window</h3><p>Overlapping calendar windows{model.endDay && ` ending ${model.endDay} (${model.zone})`}. Only measured days contribute.</p>
      <ComparisonBars rows={model.windows} unit="runs" empty="No measured days." /></section>
  </Disclosure></>;
}