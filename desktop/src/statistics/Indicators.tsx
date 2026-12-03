import { Item } from "../components/ui/item.js";
import { Card, CardTitle, CardDescription } from "../components/ui/card.js";
import { EmptyState } from "../components/ui/empty.js";
import { Progress } from "../components/ui/progress.js";
import { Badge } from "../components/ui/badge.js";
import type { ReactNode } from "react";
import type { StatisticsContextMeasurement, StatisticsMetric, StatisticsRank } from "../../../src/desktop/statistics-contracts.js";
import { coverageLabel, number, timestamp } from "./model.js";

export const unmeasured = <><span aria-hidden="true">—</span><span className="sr-only">Not measured</span></>;

export function When({ at }: { at: string }) {
  return <time dateTime={at} title={at}>{timestamp.format(new Date(at))}</time>;
}
export function Coverage({ metric }: { metric: StatisticsMetric<unknown> }) {
  return <p className="stat-note"><Badge variant={metric.coverage === "complete" ? "success" : "secondary"}>{coverageLabel(metric.coverage)}</Badge>{metric.since && <> · {metric.coverage === "complete" ? "From" : "Earliest evidence"} <When at={metric.since} /></>}</p>;
}
export function MetricTile({ title, value, partial }: { title: string; value: string | number | null; partial?: boolean }) {
  return <Card size="sm" asChild><section className="stat-tile" aria-label={title}><CardTitle asChild><h2>{title}{partial && <Badge variant="secondary">Partial</Badge>}</h2></CardTitle>
    <strong data-unknown={value === null}>{value === null ? unmeasured : typeof value === "number" ? number.format(value) : value}</strong></section></Card>;
}
export function Panel({ title, subtitle, children }: { title: string; subtitle: string; children: ReactNode }) {
  return <Card size="sm" asChild><section className="stat-panel" aria-label={title}><CardTitle asChild><h2>{title}</h2></CardTitle><CardDescription asChild><p className="stat-subtitle">{subtitle}</p></CardDescription>{children}</section></Card>;
}
export function Segments({ ratio }: { ratio?: number }) {
  return <Progress className="stat-segments" aria-hidden="true" value={ratio === undefined ? null : 100 * Math.max(0, Math.min(1, ratio))} />;
}
export function SegmentedRank({ title, unit, metric, subtitle, total }: { title: string; unit: string; metric: Pick<StatisticsMetric<StatisticsRank[]>, "value">; subtitle?: string; total?: number | null }) {
  const rows = metric.value, leader = Math.max(1, ...(rows ?? []).map(row => row.count));
  return <Panel title={title} subtitle={subtitle ?? unit}>
    {rows?.length ? <ol className="stat-chart-key">{rows.map((row, i) => <Item asChild key={i}><li>
      <span className="stat-index" aria-hidden="true">{String(i + 1).padStart(2, "0")}</span><div>{row.label}<Segments ratio={row.count / leader} /></div>
      <strong>{number.format(row.count)}<span className="sr-only"> {unit}</span></strong>{total != null && total > 0 && <small>{(100 * row.count / total).toFixed(1)}%</small>}</li></Item>)}</ol>
      : <EmptyState size="compact" className="stat-empty" description={rows ? "No entries in this period" : "Not measured"} />}
  </Panel>;
}
const percent = new Intl.NumberFormat(undefined, { style: "percent", maximumFractionDigits: 1 });
export function ratioLabel(ratio: number) {
  const label = percent.format(ratio);
  if (ratio > 0 && label === percent.format(0)) return `<${percent.format(.001)}`;
  if (ratio !== 1 && label === percent.format(1)) return `${ratio > 1 ? ">" : "<"}${label}`;
  return label;
}
export function ContextDial({ context }: { context: StatisticsContextMeasurement }) {
  const measured = context.unit !== "unavailable";
  const ratio = measured && context.maximum > 0 ? context.used / context.maximum : null;
  const label = ratio === null ? "—" : ratioLabel(ratio);
  // Leave the full readout at a readable type size even for extreme over-capacity ratios.
  const width = Math.max(100, label.length * 9 + 42), center = width / 2;
  return <div className="stat-measure"><svg viewBox={`0 0 ${width} 53`} width={width} height="53" aria-hidden="true" className="stat-dial" data-unknown={ratio === null}>
    {Array.from({ length: 16 }, (_, i) => <line key={i} x1={-43} y1={0} x2={-35} y2={0} strokeWidth={3.5} strokeLinecap="round"
      transform={`translate(${center} 46) scale(${(width - 14) / 86} 1) rotate(${(i + .5) * 180 / 16})`} data-filled={ratio !== null && i < Math.ceil(ratio * 16)} />)}
    <text x={center} y={43} textAnchor="middle">{label}</text>
  </svg><div>{measured ? <>{ratio !== null && <span className="sr-only">{label} of capacity</span>}<span>{number.format(context.used)} / {number.format(context.maximum)} {context.unit} · {context.unit === "characters" ? "application budget" : "model capacity"}</span>
    <small>Measured <When at={context.measuredAt} />{ratio === null && " · Ratio unavailable"}</small></> : <span className="stat-note">Context not measured</span>}</div></div>;
}
