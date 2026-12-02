import { Item } from "../components/ui/item.js";
import { Bar, BarChart, CartesianGrid, XAxis, YAxis } from "recharts";
import { ChartContainer } from "../components/ui/chart.js";
import { EmptyState } from "../components/ui/empty.js";
import { number, type ComparisonRow } from "./model.js";
import { unmeasured } from "./Indicators.js";

const compact = new Intl.NumberFormat(undefined, { notation: "compact", maximumFractionDigits: 1 });
export function ComparisonBars({ rows, unit, empty }: { rows: ComparisonRow[]; unit: "tokens" | "runs"; empty: string }) {
  const measured = rows.some(r => r.value !== null);
  return <div className="stat-comparison">
    {rows.length ? <ol className="stat-bar-labels">{rows.map((row, i) => <Item asChild key={row.label}><li>
      <span className="stat-index" aria-hidden="true">{String(i + 1).padStart(2, "0")}</span>
      <div><span>{row.label}</span><strong>{row.value === null ? unmeasured : `${number.format(row.value)} ${row.value === 1 ? unit.slice(0, -1) : unit}`}</strong>
        {row.detail && <small>{row.detail}</small>}</div>
    </li></Item>)}</ol> : <EmptyState size="compact" description={empty} />}
    {measured ? <ChartContainer className="stat-plot" aria-hidden="true" data-measured="true">
        <BarChart layout="vertical" data={rows} accessibilityLayer={false} margin={{ top: 0, right: 22, bottom: 0, left: 10 }}>
          <CartesianGrid horizontal={false} stroke="var(--color-border)" strokeDasharray="2 4" />
          <XAxis type="number" domain={[0, Math.max(1, ...rows.map(r => r.value ?? 0))]} allowDecimals={false} tickCount={4} height={24}
            tickFormatter={value => compact.format(value)} tickLine={false} tick={{ fill: "var(--color-muted-foreground)", fontSize: "var(--text-caption)" }} stroke="var(--color-border)" />
          <YAxis type="category" dataKey="label" hide />
          <Bar dataKey="value" fill="var(--color-signal)" barSize={13} radius={[0, 3, 3, 0]} isAnimationActive={false} />
        </BarChart>
      </ChartContainer> : <div className="stat-plot" aria-hidden="true" data-measured="false" />}
  </div>;
}
