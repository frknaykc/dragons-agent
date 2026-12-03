import { Item } from "../components/ui/item.js";
import { Slider } from "../components/ui/slider.js";
import { ChartContainer } from "../components/ui/chart.js";
import { EmptyState } from "../components/ui/empty.js";
import { Bar, BarChart } from "recharts";
import { ChartNoAxesColumn } from "lucide-react";
import { useState } from "react";
import type { StatisticsDemoDetails } from "../../../src/desktop/statistics-contracts.js";
import { Segments, unmeasured } from "./Indicators.js";
import { number } from "./model.js";

const dayLabel = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", timeZone: "UTC" });
const projectColors = ["var(--stat-accent)", "var(--color-foreground)", "var(--color-muted-foreground)", "var(--stat-mid)", "var(--stat-tint)"];
export function MissingChart({ children }: { children: string }) {
  return <EmptyState className="stat-missing-plot" size="compact" icon={ChartNoAxesColumn} description={children} />;
}

export function DailyTokens({ demo, byProject = false }: { demo?: StatisticsDemoDetails; byProject?: boolean }) {
  const [selected, select] = useState<number | null>(null);
  if (!demo?.daily.length || (byProject && !demo.projectLabels.length)) return <MissingChart>{byProject ? "No daily project data" : "No token breakdown"}</MissingChart>;
  const labels = byProject ? demo.projectLabels : ["Cached", "Input", "Output"];
  const colors = byProject ? projectColors : ["var(--stat-mid)", "var(--color-muted-foreground)", "var(--stat-accent)"];
  const days = demo.daily.map(d => ({ day:d.day, amounts:byProject ? d.projects : [d.cached, d.input, d.output] }));
  const totals = labels.map((_, i) => days.reduce((sum, d) => sum + d.amounts[i], 0));
  const dates = days.length > 1 ? [days[0].day, days[days.length - 1].day] : [days[0].day];
  const last = days.length - 1, index = Math.min(selected ?? last, last);
  const inspected = days[index];
  const describe = (row: typeof inspected) => `${row.day} · ${row.amounts.map((n,i) => `${labels[i]}: ${number.format(n)}`).join(" · ")}`;
  return <div className="stat-series"><div className="stat-series-plot">
    <ChartContainer className="stat-stacked-bars" aria-hidden="true">
      <BarChart data={days} accessibilityLayer={false} margin={{ top: 0, right: 0, bottom: 0, left: 0 }}
        onMouseMove={state => {
          const position = state.activeTooltipIndex == null ? NaN : Number(state.activeTooltipIndex);
          if (Number.isInteger(position) && position >= 0 && position <= last) select(position);
        }}
        onMouseLeave={() => select(null)}>
        {labels.map((_, i) => <Bar key={i} dataKey={day => day.amounts[i]} name={labels[i]} stackId="tokens" fill={colors[i]} isAnimationActive={false} />)}
      </BarChart>
    </ChartContainer>
    {days.length > 1 && <Slider min={1} max={days.length} value={[index + 1]} onValueChange={([position]) => select(position - 1)}
      thumbProps={{ "aria-label": `Inspect daily ${byProject ? "project" : "reported"} tokens`, "aria-valuetext": describe(inspected),
        onFocus: () => select(index), onBlur: () => select(null) }} />}
    <div className="stat-axis">{dates.map((day,i) => <time key={i} dateTime={day}>{dayLabel.format(new Date(`${day}T00:00:00Z`))}</time>)}</div>
  </div><div className="stat-series-legend"><p>{selected === null ? "Total" : inspected.day}</p><dl className="stat-series-key">{labels.map((label, i) => <div key={i}><dt><i aria-hidden="true" style={{backgroundColor:colors[i]}} />{label}</dt><dd>{number.format((selected === null ? totals : inspected.amounts)[i])}</dd></div>)}</dl></div></div>;
}

export function TokenWindows({ rows }: {rows?: StatisticsDemoDetails["windows"]}) {
  if (!rows?.length) return <ol className="stat-window-list stat-window-empty">{[30,60,90].map(days => <Item asChild key={days}><li><span>{days} days</span><span>{unmeasured}</span></li></Item>)}</ol>;
  const maximum = Math.max(1, ...rows.map(r => r.tokens));
  return <ol className="stat-window-list">{rows.map(({days,tokens,previous}) => {
    const delta = previous ? 100 * (tokens - previous) / previous : null;
    return <Item asChild key={days}><li><span>{days} days</span><div>{number.format(tokens)}<Segments ratio={tokens/maximum} /></div>
      <strong title={`Previous ${days} days: ${number.format(previous)} tokens`}>{delta === null ? "No baseline" : `${delta > 0 ? "+" : ""}${delta.toFixed(1)}%`}</strong></li></Item>;
  })}</ol>;
}