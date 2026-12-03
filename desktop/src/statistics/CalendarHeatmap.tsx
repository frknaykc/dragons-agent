import { CalendarDays } from "lucide-react";
import { EmptyState } from "../components/ui/empty.js";
import { useRef, useState } from "react";
import { ToggleGroup, ToggleGroupItem } from "../components/ui/toggle-group.js";
import type { CalendarModel } from "./model.js";

const weekdays = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const levels = [["zero", "0"], ["low", "1–7"], ["medium", "8–15"], ["high", "16+"], ["unknown", "Not measured"]];
export function CalendarHeatmap({ model, zone }: { model: CalendarModel; zone?: string }) {
  const { cells, months, weeks, start, end } = model;
  const pitch = 15, top = 28;
  const [selected, select] = useState(Math.max(0, cells.length - 1));
  const [hovered, hover] = useState<number | null>(null);
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const current = Math.min(selected, cells.length - 1);
  const x = (week: number) => `${100 * week / weeks}%`;
  if (!cells.length) return <EmptyState size="compact" icon={CalendarDays}
    description={zone ? "No days in the measured interval." : "No completed runs have been measured."} />;
  return <>
    <div className="stat-calendar-grid" data-empty="false"><svg width="30" height={top + 7 * pitch} className="stat-calendar" aria-hidden="true">
      {weekdays.map((name, row) => <text key={name} x={0} y={top + row * pitch + 10}>{name}</text>)}
    </svg><div className="stat-heatmap"><svg width="100%" height={top} className="stat-calendar" aria-hidden="true">
      <g aria-hidden="true">{months.map((m, i) => <text key={i} x={m.week === weeks - 1 && i > 0 ? "100%" : x(m.week)} textAnchor={m.week === weeks - 1 && i > 0 ? "end" : "start"} y={i && m.week - months[i - 1].week < 2 ? 24 : 11}>{m.label}</text>)}
      </g>
    </svg>
      <ToggleGroup type="single" orientation="vertical" loop={false} aria-label="Activity by day. Use arrow keys to explore."
        value={cells[current]?.day} onValueChange={day => { if (day) select(cells.findIndex(cell => cell.day === day)); }}
        className="stat-heatmap-days" style={{ gridTemplateColumns: `repeat(${weeks}, minmax(0, 1fr))` }}>
        {cells.map((cell, i) => <ToggleGroupItem key={cell.day} ref={node => { refs.current[i] = node; }}
          value={cell.day} className="stat-day" data-level={cell.level} aria-label={cell.description}
          style={{ gridColumn: cell.week + 1, gridRow: cell.weekday + 1 }}
          onMouseEnter={() => hover(i)} onMouseLeave={() => hover(null)} onFocus={() => { hover(null); select(i); }}
          onKeyDown={event => {
            // Radix handles the chronological axis. Horizontal movement follows the same weekday across weeks.
            const week = event.key === "ArrowLeft" ? -7 : event.key === "ArrowRight" ? 7 : 0;
            if (week) {
              event.preventDefault();
              refs.current[Math.max(0, Math.min(cells.length - 1, i + week))]?.focus();
            }
          }} />)}
      </ToggleGroup>
    </div></div>
    <div className="stat-calendar-key"><div className="stat-legend" aria-label="Completed runs per day">{levels.map(([level, label]) => <span key={level}><i className="stat-swatch" data-level={level} aria-hidden="true" />{label}</span>)}</div>
    <p className="stat-inspection" aria-live="polite">{cells[hovered ?? current]?.description}</p>
    {start && <span className="sr-only">{start} – {end} · {zone}</span>}</div>
  </>;
}
