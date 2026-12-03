import type { DesktopStatisticsSummary, StatisticsDay, StatisticsMetric } from "../../../src/desktop/statistics-contracts.js";

const dayMs = 86_400_000;
const monthName = new Intl.DateTimeFormat("en", { month: "short", timeZone: "UTC" });
export const number = new Intl.NumberFormat();
export const timestamp = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });
export const coverageLabel = (coverage: StatisticsMetric<unknown>["coverage"]) =>
  coverage === "partial" ? "Partial history" : coverage === "complete" ? "Complete interval" : "Unavailable";
export const activityLevel = (count: number | null) => count === null ? "unknown" : count === 0 ? "zero" : count <= 7 ? "low" : count <= 15 ? "medium" : "high";
const ordinal = (day: string) => Date.parse(`${day}T00:00:00.000Z`) / dayMs;
const keyAt = (ordinal: number) => new Date(ordinal * dayMs).toISOString().slice(0, 10);

// Date keys are civil dates in the host zone. Use UTC only as a calendar arithmetic coordinate.
export function hostDay(asOf: string, zone: string) {
  const parts = new Intl.DateTimeFormat("en", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date(asOf));
  const part = (key: Intl.DateTimeFormatPartTypes) => parts.find(p => p.type === key)!.value;
  return `${part("year")}-${part("month")}-${part("day")}`;
}
export function validCalendar(days: StatisticsDay[], zone: string, asOf: string) {
  let end: string;
  try { end = hostDay(asOf, zone); } catch { return false; }
  return days.every(({ day }, i) => Number.isFinite(ordinal(day)) && keyAt(ordinal(day)) === day
    && day <= end && ordinal(end) - ordinal(day) < 90 && (i === 0 || days[i - 1].day < day));
}

function calendar(days: StatisticsDay[]) {
  const start = days[0]?.day, end = days.at(-1)?.day;
  const first = start ? ordinal(start) : 0;
  const offset = (new Date(first * dayMs).getUTCDay() + 6) % 7;
  const counts = new Map(days.map(d => [d.day, d.count]));
  const months: { label: string; week: number }[] = [];
  const cells = Array.from({ length: end ? ordinal(end) - first + 1 : 0 }, (_, i) => {
    const day = keyAt(first + i), count = counts.get(day) ?? null;
    const week = Math.floor((offset + i) / 7), weekday = (offset + i) % 7;
    if (!i || day.endsWith("-01")) months.push({ label: monthName.format((first + i) * dayMs), week });
    return { day, count, week, weekday, level: activityLevel(count), description: `${day} · ${count === null ? "Not measured" : `${number.format(count)} completed ${count === 1 ? "run" : "runs"}`}` };
  });
  return { cells, months, weeks: cells.length ? cells.at(-1)!.week + 1 : 13, start, end };
}
export type CalendarModel = ReturnType<typeof calendar>;
export type ComparisonRow = { label: string; value: number | null; detail?: string };

export function activityModel(activity: DesktopStatisticsSummary["activity"], asOf: string) {
  const days = activity.value?.days ?? [], zone = activity.value?.timeZone;
  const endDay = zone ? hostDay(asOf, zone) : undefined;
  const end = endDay ? ordinal(endDay) : NaN;
  const measured = days.flatMap(({ day, count }) => count === null ? [] : [{ ordinal: ordinal(day), count }]);
  const runs = (rows: typeof measured) => rows.length ? rows.reduce((sum, d) => sum + d.count, 0) : null;
  const windows: ComparisonRow[] = [30, 60, 90].map(size => {
    const known = measured.filter(d => end - size < d.ordinal && d.ordinal <= end);
    return { label: `Last ${size} days`, value: runs(known), detail: `${known.length} / ${size} days measured` };
  });
  return { calendar: calendar(days), zone, endDay, windows, runs: runs(measured), activeDays: measured.length ? measured.filter(d => d.count > 0).length : null, measuredDays: measured.length };
}
