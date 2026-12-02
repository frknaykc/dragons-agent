import { join } from "node:path";
import { checkedDirectory } from "../profile-usage.js";
import type { DesktopStatisticsSummary, StatisticsContextMeasurement, StatisticsDemoDetails } from "./statistics-contracts.js";

export const STATISTICS_SAMPLE_MARKER = ".statistics-sample-v1";

/** An opt-in frozen sample, never a fallback for missing measurements. The marker contains no data. */
export async function installedStatisticsSample(profileName: string, directory: string) {
  if (profileName !== "demo" || !await checkedDirectory(join(directory, STATISTICS_SAMPLE_MARKER))) return undefined;
  return buildSample();
}

function buildSample() {
  const asOf = "2026-11-26T23:59:59.999Z";
  const names = {
    models: ["GPT-5", "Claude Sonnet 4", "Gemini 2.5 Pro", "o4-mini", "Llama 3.3 70B"],
    skills: ["analysis", "coding", "writing", "research", "design"],
    bots: ["Navigator", "Reviewer", "Archivist", "Planner", "Scout"],
    mcps: ["filesystem", "github", "notion", "postgres", "brave-search"],
    projects: ["Studio", "Atlas", "Field Notes", "Observatory", "Northstar"],
  };
  let seed = 81037;
  const random = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
  const pick = () => Math.floor(random() ** 1.5 * 5);
  const zero = () => [0, 0, 0, 0, 0];
  const totals = { models: zero(), skills: zero(), bots: zero(), mcps: zero(), projects: zero() };
  const rank = (kind: keyof typeof totals) => names[kind].map((label, i) => ({ label, count: totals[kind][i]! })).sort((a,b) => b.count - a.count);
  const daily: StatisticsDemoDetails["daily"] = [];
  const days: { day: string; count: number }[] = [];
  const tokens: number[] = [];
  const latest = new Map<number, { unit: "characters"; used: number; maximum: number; measuredAt: string }>();
  let runs = 0, successfulRuns = 0, context = 0;
  for (let i = 0; i < 180; i++) {
    const day = new Date(Date.parse(asOf) + (i - 179) * 86400000).toISOString().slice(0, 10);
    const count = random() < .17 ? 0 : Math.max(1, Math.round(6 + i * .028 + 5 * Math.sin(i * .32) + 6 * random()));
    const row = { day, input: 0, output: 0, cached: 0, projects: zero() };
    for (let j = 0; j < count; j++) {
      const project = pick(), model = pick(), skill = pick(), bot = random() < .16 ? pick() : null;
      const mcp = pick(), calls = 1 + Math.floor(random() * 4), session = Math.floor(random() * 312);
      const used = 1500 + Math.floor(random() * 11400), success = random() > .027;
      const input = 60 + Math.floor(random() * 190), output = 80 + Math.floor(random() * 260), cached = Math.floor(random() * 85);
      const n = input + output + cached;
      row.input += input; row.output += output; row.cached += cached;
      if (i < 90) continue;
      row.projects[project]! += n; totals.projects[project]! += n;
      totals.models[model]!++; totals.skills[skill]!++; if (bot !== null) totals.bots[bot]!++;
      totals.mcps[mcp]! += calls; runs++; context += used; if (success) successfulRuns++;
      latest.set(session, { unit: "characters", used, maximum: 16000, measuredAt: `${day}T12:00:${String(j).padStart(2, "0")}.000Z` });
    }
    tokens.push(row.input + row.output + row.cached);
    if (i >= 90) { daily.push(row); days.push({ day, count }); }
  }
  const since = `${days[0]!.day}T00:00:00.000Z`;
  const complete = <T>(value: T) => ({ coverage: "complete", since, value }) as const;
  const sum = (values: number[]) => values.reduce((a,b) => a+b, 0);
  const windows = ([30, 60, 90] as const).map(days => ({ days, tokens: sum(tokens.slice(-days)), previous: sum(tokens.slice(-days * 2, -days)) }));
  const projects = rank("projects");
  const contexts: { label: string; context: StatisticsContextMeasurement }[] = [...latest].sort((a,b) => b[1].measuredAt.localeCompare(a[1].measuredAt))
    .map(([id, measurement]) => ({ label: `Session ${(0x7945bf00 + id * 131071).toString(16).toUpperCase()}`, context: measurement }));
  const summary: DesktopStatisticsSummary = { version: 1, scope: "active_profile", asOf, models: complete(rank("models")), skills: complete(rank("skills")),
    bots: complete(rank("bots")), projectTokens: complete(projects), totalTokens: complete(sum(tokens.slice(-90))), activity: complete({ timeZone: "UTC", days }),
    demo: { sessions: latest.size, averageContext: Math.round(context / runs), successfulRuns, mcps: rank("mcps"), projectLabels: names.projects, daily, windows } };
  return { summary, since, projects, contexts };
}

export type StatisticsSample = NonNullable<Awaited<ReturnType<typeof installedStatisticsSample>>>;
