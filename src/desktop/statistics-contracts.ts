/** Browser-safe projections. These commands never identify or attach a real session. */
export type DesktopStatisticsCommand = { type: "statistics_read" } | { type: "statistics_contexts"; cursor?: string } | { type: "statistics_projects"; cursor?: string };

/** Coverage refers to the stated interval, never to all history before measurement. */
export type StatisticsMetric<T> =
  | { coverage: "complete" | "partial"; since: string; value: T }
  | { coverage: "unavailable"; since: string | null; value: null };

/** Display labels only; never transcript-derived titles, paths, or addressable IDs. */
export type StatisticsRank = { label: string; count: number };
// An inventory can have rows even when no measurement start is known.
export type StatisticsInventory<T> = StatisticsMetric<T> | { coverage: "partial"; since: null; value: T };
export type StatisticsProject = { label: string; count: number | null };
export type StatisticsDay = { day: string; count: number | null };
/** Supplementary 90-day measurements from the explicitly installed synthetic sample only. */
export type StatisticsDemoDetails = {
  sessions: number; averageContext: number; successfulRuns: number;
  mcps: StatisticsRank[]; projectLabels: string[];
  daily: { day: string; input: number; output: number; cached: number; projects: number[] }[];
  windows: { days: 30 | 60 | 90; tokens: number; previous: number }[];
};
export type DesktopStatisticsSummary = {
  demo?: StatisticsDemoDetails;
  version: 1;
  scope: "active_profile";
  asOf: string;
  models: StatisticsMetric<StatisticsRank[]>;
  skills: StatisticsMetric<StatisticsRank[]>;
  bots: StatisticsMetric<StatisticsRank[]>;
  projectTokens: StatisticsMetric<StatisticsRank[]>;
  totalTokens: StatisticsMetric<number>;
  activity: StatisticsMetric<{ timeZone: string; days: StatisticsDay[] }>;
};

export type StatisticsContextMeasurement =
  | { unit: "characters" | "tokens"; used: number; maximum: number; measuredAt: string }
  | { unit: "unavailable" };
export type DesktopStatisticsContexts = {
  version: 1;
  scope: "active_profile";
  asOf: string;
  sessions: StatisticsInventory<{ label: string; context: StatisticsContextMeasurement }[]>;
  nextCursor: string | null;
};

export type DesktopStatisticsProjects = {
  version: 1; scope: "active_profile"; asOf: string; projects: StatisticsInventory<StatisticsProject[]>; nextCursor: string | null;
};

/** Bound to the composed host profile, not a renderer-selected directory. */
export type DesktopStatisticsReader = {
  summary(): Promise<DesktopStatisticsSummary>;
  contexts(cursor?: string): Promise<DesktopStatisticsContexts>;
  projects(cursor?: string): Promise<DesktopStatisticsProjects>;
  invalidate(): void;
};
