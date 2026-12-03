import { StrictMode } from "react";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { activityLevel, activityModel } from "../../desktop/src/statistics/model.js";
import { CalendarHeatmap } from "../../desktop/src/statistics/CalendarHeatmap.js";
import { ContextDial, SegmentedRank } from "../../desktop/src/statistics/Indicators.js";
import { Statistics } from "../../desktop/src/Statistics.js";
import { WorkspaceReadRoute } from "../../desktop/src/workspace-route.js";
import { NavigationRail } from "../../desktop/src/NavigationRail.js";
import { ShellPanels } from "../../desktop/src/ShellPanels.js";
import { presentation } from "../../desktop/src/presentation.js";
import type { DesktopStatisticsCommand } from "../../src/desktop/statistics-contracts.js";

const since = "2026-11-01T00:00:00.000Z", asOf = "2026-11-03T14:05:00.000Z";
const base = { version: 1, scope: "active_profile", asOf };
const partial = <T,>(value: T) => ({ coverage: "partial", since, value });
const missing = { coverage: "unavailable", since: null, value: null };
const ranks = (label: string) => partial([{ label, count: 1 }]);
const summary = (label = "Actual model") => ({ ...base, models: ranks(label), skills: ranks("User · formatter"), bots: missing,
  projectTokens: ranks("Project 1"), totalTokens: partial(0), activity: partial({ timeZone: "Europe/Istanbul", days: [
    { day: "2026-11-01", count: null }, { day: "2026-11-02", count: 0 }, { day: "2026-11-03", count: 8 },
  ] }) });
const pc = "1".repeat(32), sc = "2".repeat(32);
const panelTitles = ["Activity Overview", "Token Consumption", "Top AI Models", "Top Skills", "Top Bots", "Top MCPs", "Session Context", "Projects by Tokens", "Time Range Comparison", "Token Usage by Project"];
const tileTitles = ["Total Tokens", "Total Runs", "Active Days", "Sessions", "Avg. Context", "Success Rate"];
function expand(name: string) {
  const button = screen.getByRole("button", {name});
  if (button.getAttribute("aria-expanded") === "false") fireEvent.click(button);
  return within(screen.getByRole("region", {name}));
}
function expectDashboard() {
  const titles = (selector: string) => Array.from(document.querySelectorAll(selector), el => el.getAttribute("aria-label"));
  expect(titles(".stat-tile")).toEqual(tileTitles);
  expect(titles(".stat-panel")).toEqual(panelTitles);
}
function fixture(c: DesktopStatisticsCommand) {
  if (c.type === "statistics_read") return { ok: true, value: summary() };
  if (c.type === "statistics_projects") return { ok: true, value: { ...base, projects: partial(Array.from({ length: c.cursor ? 6 : 25 }, (_, i) => ({label: `Project ${i + (c.cursor ? 26 : 1)}`, count: 1}))), nextCursor: c.cursor ? null : pc } };
  return { ok: true, value: { ...base, sessions: partial(c.cursor ? [{ label: "Session C", context: { unit: "tokens", used: 40, maximum: 80, measuredAt: asOf } }]
    : [{ label: "Session A", context: { unit: "characters", used: 12, maximum: 100, measuredAt: asOf } }, { label: "Session B", context: {unit: "unavailable"} }]), nextCursor: c.cursor ? null : sc } };
}
function bridge(impl: (c: DesktopStatisticsCommand) => unknown = fixture) {
  const request = vi.fn(async (c: DesktopStatisticsCommand) => impl(c));
  vi.stubGlobal("dragons", {request}); return request;
}
beforeEach(() => { presentation.status({busy: false, stopped: false}); presentation.profiles.set(null); presentation.currentSession.set(null); presentation.showPane("statistics"); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("active profile statistics", () => {
  it("shows all six cards and ten panels, and drops sample-only evidence immediately on profile change", async () => {
    const daily = Array.from({length:90}, (_, i) => ({day:new Date(Date.parse(asOf) - (89 - i) * 86_400_000).toISOString().slice(0,10), input:1, output:2, cached:1, projects:[4]}));
    const sample = {...summary(), totalTokens:partial(360), projectTokens:partial([{label:"Sample studio", count:360}]), activity:partial({timeZone:"UTC",days:daily.map(({day}) => ({day,count:1}))}),
      demo:{sessions:20, averageContext:45, successfulRuns:81, mcps:[{label:"Sample MCP",count:6}], projectLabels:["Sample studio"], daily, windows:([30,60,90] as const).map(days => ({days,tokens:4*days,previous:2*days}))}};
    let change = false; let finish!: (reply:unknown) => void;
    bridge(c => c.type !== "statistics_read" ? fixture(c) : change ? new Promise(resolve => {finish = resolve;}) : {ok:true,value:sample});
    render(<Statistics />); await screen.findByText("Sample MCP");
    expectDashboard();
    expect(screen.getByText("Demo · 90 days")).toBeTruthy();
    expect(within(screen.getByRole("region", {name:"Avg. Context"})).getByText("45 ch")).toBeTruthy();
    expect(screen.getByText("90.0%")).toBeTruthy();
    expect(screen.getAllByText("+100.0%")).toHaveLength(3);
    expect(screen.getByRole("region",{name:"Token Consumption"}).textContent).toContain("180");
    for (const title of ["Token Consumption", "Token Usage by Project"]) {
      const chart = within(screen.getByRole("region", {name:title})).getByRole("slider");
      act(() => chart.focus()); fireEvent.keyDown(chart, {key:"Home"});
      expect(chart.getAttribute("aria-valuetext")).toContain(daily[0]!.day);
      fireEvent.keyDown(chart, {key:"ArrowRight"});
      expect(chart.getAttribute("aria-valuetext")).toContain(daily[1]!.day);
    }
    change = true; act(() => presentation.profileList({current:"demo", names:["demo"]}));
    expect(screen.queryByText("Sample MCP")).toBeNull(); expect(screen.queryByText("90.0%")).toBeNull();
    await waitFor(() => expect(finish).toBeTypeOf("function")); await act(async () => finish({ok:true,value:summary()}));
    expectDashboard();
    for (const title of tileTitles.slice(3)) expect(within(screen.getByRole("region",{name:title})).getByText("Not measured")).toBeTruthy();
    expect(screen.queryByText(/Demo ·/)).toBeNull(); expect(screen.queryByRole("slider")).toBeNull();
    expect(screen.queryByText("Sample studio")).toBeNull(); expect(screen.queryByText("Sample MCP")).toBeNull();
  });
  it("uses fixed heat levels and host-zone civil dates across a Monday, month and DST transition", () => {
    expect([null, 0, 1, 7, 8, 15, 16, 400].map(activityLevel)).toEqual(["unknown", "zero", "low", "low", "medium", "medium", "high", "high"]);
    // The snapshot is still November 1 in Los Angeles; its UTC date is November 2.
    const model = activityModel({ coverage: "partial", since, value: { timeZone: "America/Los_Angeles", days: [
      {day:"2026-08-04", count:3}, {day:"2026-09-03", count:5}, {day:"2026-10-03", count:7}, {day:"2026-10-31", count:null}, {day:"2026-11-01", count:0},
    ] } }, "2026-11-02T02:00:00.000Z");
    expect(model.endDay).toBe("2026-11-01");
    expect(model.windows.map(r => [r.value,r.detail])).toEqual([[7,"2 / 30 days measured"],[12,"3 / 60 days measured"],[15,"4 / 90 days measured"]]);
    expect([model.runs, model.activeDays]).toEqual([15,3]);
    const { cells, months } = model.calendar;
    expect(cells[0].weekday).toBe(1); // Tuesday; there is no selectable leading Monday.
    expect(cells[6]).toMatchObject({day:"2026-08-10", weekday:0, week:1});
    expect(cells.at(-1)).toMatchObject({day:"2026-11-01", weekday:6, level:"zero"});
    expect(months.at(-1)).toEqual({label:"Nov", week:cells.at(-1)!.week});
    expect(cells.at(-2)?.level).toBe("unknown");
  });
  it.each([["2026-10-31", "2026-11-01", 0], ["2026-05-31", "2026-06-01", 1]] as const)("separates month headings from %s to %s", (start, end, weeks) => {
    const {calendar} = activityModel({coverage:"partial", since, value:{timeZone:"UTC",days:[{day:start,count:1},{day:end,count:0}]}}, `${end}T12:00:00.000Z`);
    const {container} = render(<CalendarHeatmap model={calendar} zone="UTC" />);
    const headings = calendar.months.map(m => within(container).getByText(m.label));
    expect(calendar.months.map(m => m.week)).toEqual([0, weeks]);
    expect(headings[0].getAttribute("y")).not.toBe(headings[1].getAttribute("y"));
  });
  it("retains measured zero and an unknown shorter window without extrapolating", () => {
    const { windows } = activityModel({coverage:"partial", since, value:{timeZone:"Pacific/Kiritimati",days:[{day:"2026-10-05",count:0}]}}, "2026-11-03T14:05:00.000Z");
    expect(windows.map(r => r.value)).toEqual([null, 0, 0]);
    expect(windows.map(r => r.detail)).toEqual(["0 / 30 days measured","1 / 60 days measured","1 / 90 days measured"]);
  });
  it("scales segments to their list leader, formats exact counts and withholds an invalid dial ratio", () => {
    const {container} = render(<><SegmentedRank title="Models" unit="runs" metric={{value:[{label:"First",count:2000},{label:"Second",count:1000}]}} />
      <ContextDial context={{unit:"tokens",used:12,maximum:0,measuredAt:asOf}} /></>);
    expect(screen.getByText("First").closest("li")?.textContent).toContain(`${new Intl.NumberFormat().format(2000)} runs`);
    const widths = [...container.querySelectorAll('[data-slot="progress"]')].map(el => Number(el.getAttribute("aria-valuenow")));
    expect(widths[1]).toBe(widths[0] / 2);
    expect(screen.getByText("12 / 0 tokens · model capacity")).toBeTruthy();
    expect(container.querySelector('.stat-dial line[data-filled="true"]')).toBeNull();
  });
  it.each([
    [0, 200, "0%", 0], [17, 200, "8.5%", 2], [265, 200, "132.5%", 16],
    [10001, 10000, ">100%", 16], [9999, 10000, "<100%", 16], [1, 10000, "<0.1%", 1], [1, 0, "—", 0],
  ] as const)("shows %i / %i in the dial without clamping its readout", (used, maximum, label, segments) => {
    const {container} = render(<ContextDial context={{unit:"tokens",used,maximum,measuredAt:asOf}} />);
    const dial = container.querySelector("svg")!;
    expect(dial.querySelector("text")?.textContent).toBe(label);
    expect(dial.querySelectorAll('[data-filled="true"]')).toHaveLength(segments);
    if (maximum) expect(screen.getByText(`${label} of capacity`)).toBeTruthy();
    else expect(container.textContent).toContain("Ratio unavailable");
  });
  it("renders segmented project ranks and actual Recharts rectangles for measured run windows", async () => {
    // jsdom has no layout engine. Supply observer dimensions, not a chart mock.
    vi.stubGlobal("ResizeObserver", class {
      constructor(private callback: (entries: {target: Element; contentRect: DOMRect}[]) => void) {}
      observe(target: Element) { this.callback([{target, contentRect:new DOMRect(0,0,480,140)}]); }
      unobserve() {} disconnect() {}
    });
    bridge(); render(<Statistics />);
    const projects = await screen.findByRole("region",{name:"Projects by Tokens"});
    expect(projects.querySelectorAll("li .stat-segments")).toHaveLength(1);
    expand("Measurement details");
    const region = screen.getByRole("region", {name:"Recorded runs by window"});
    await waitFor(() => expect(region.querySelectorAll(".recharts-bar-rectangle path")).toHaveLength(3));
    const bar = region.querySelector(".recharts-bar-rectangle path")!;
    expect(Number(bar.getAttribute("width"))).toBeGreaterThan(Number(bar.getAttribute("height")));
  });
  it.each(["bad zone", "bad day", "unbounded days"])("rejects %s before plotting", async kind => {
    bridge(c => c.type !== "statistics_read" ? fixture(c) : {ok:true,value:{...summary(), activity:partial({timeZone:kind === "bad zone" ? "nonsense" : "UTC",days:[{day:kind === "bad day" ? "2026-09-31" : kind === "unbounded days" ? "1600-01-01" : "2026-11-03",count:1}]})}});
    render(<Statistics />); await screen.findByRole("alert"); expect(screen.queryByText("Actual model")).toBeNull();
  });
  it("shows nested run windows with measured-day coverage, not interval token totals", async () => {
    bridge(); render(<Statistics />);
    await screen.findByText("Actual model"); expand("Measurement details");
    const windows = within(await screen.findByRole("region", { name: "Recorded runs by window" }));
    for (const size of [30, 60, 90]) {
      const row = windows.getByText(`Last ${size} days`).closest("li")!;
      expect(row.textContent).toContain("8 runs");
      expect(row.textContent).toContain(`2 / ${size} days measured`);
    }
  });
  it("keeps the chart frames on an empty profile without claiming measurements", async () => {
    bridge(c => ({ok:true,value:c.type === "statistics_read" ? {...base, models:missing, skills:missing, bots:missing, projectTokens:missing, totalTokens:missing, activity:missing}
      : {...base, [c.type === "statistics_projects" ? "projects" : "sessions"]:missing, nextCursor:null}}));
    render(<Statistics />); await screen.findByText("No completed runs have been measured.");
    const activity = screen.getByRole("heading", {name:"Activity Overview"}).closest("section")!;
    expect(activity.querySelector('[data-slot="empty"] [data-slot="empty-icon"]')).toBeTruthy();
    expect(within(activity).queryByRole("radiogroup")).toBeNull();
    expectDashboard();
    for (const title of ["Top AI Models", "Top Skills", "Top Bots", "Top MCPs", "Projects by Tokens"]) {
      const card = screen.getByRole("heading", {name:title}).closest("section")!;
      expect(within(card).getByText("Not measured")).toBeTruthy(); expect(within(card).queryByRole("listitem")).toBeNull();
    }
    const sessions = screen.getByRole("region", {name:"Session Context"});
    expect(sessions.querySelector('svg[data-unknown="true"]')).toBeTruthy();
    expect(document.querySelectorAll('.stat-missing-plot')).toHaveLength(2);
    expect(document.querySelector('.recharts-bar-rectangle')).toBeNull();
    expect(within(screen.getByRole("region", {name:"Total Tokens"})).getByText("Not measured")).toBeTruthy();
  });
  it("replaces only newly measured charts after a run, including reported zero", async () => {
    let measured = false;
    bridge(c => ({ok:true,value:c.type === "statistics_read" ? {...base, models:measured ? ranks("First model") : missing, skills:missing, bots:missing, projectTokens:missing, totalTokens:measured ? partial(0) : missing, activity:missing}
      : {...base, [c.type === "statistics_projects" ? "projects" : "sessions"]:missing, nextCursor:null}}));
    render(<Statistics />);
    expect(screen.queryByText("Awaiting activity")).toBeNull();
    await screen.findByText("Awaiting activity");
    const ghost = screen.getByRole("region", {name:"Token Consumption"}).querySelector('svg[aria-hidden="true"]');
    expect(ghost).toBeTruthy();
    act(() => presentation.status({busy:true,stopped:false})); measured = true;
    act(() => presentation.status({busy:false,stopped:false}));
    await screen.findByText("First model");
    expect(screen.queryByText("Awaiting activity")).toBeNull();
    expect(within(screen.getByRole("region", {name:"Total Tokens"})).getByText("0")).toBeTruthy();
    expect(screen.getByRole("region", {name:"Token Consumption"}).querySelector("svg")).toBe(ghost);
  });
  it("opens from the rail and preserves chat, draft and attachment on keyboard return", async () => {
    presentation.showPane(null); presentation.currentSession.set("attached-fixture");
    const request = bridge(); render(<StrictMode><NavigationRail /><ShellPanels onNavigate={vi.fn()} /><textarea id="prompt" defaultValue="unsent" /></StrictMode>);
    const target = screen.getByRole("button", {name: "Statistics"}); fireEvent.click(target);
    await screen.findByText("Actual model"); expect(target.getAttribute("aria-current")).toBe("page");
    expect(document.activeElement).toBe(screen.getByRole("heading", {name: "Statistics"}));
    expect(request.mock.calls.map(([command]) => command)).toEqual([{type:"statistics_read"},{type:"statistics_projects"},{type:"statistics_contexts"}]);
    fireEvent.keyDown(document.activeElement!, {key: "Escape"});
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("textbox")));
    expect(screen.queryByText("Actual model")).toBeNull(); expect(presentation.currentSession.get()).toBe("attached-fixture");
    expect((screen.getByRole("textbox") as HTMLTextAreaElement).value).toBe("unsent");
  });
  it("renders recorded units, time and missing days without inventing zeroes", async () => {
    bridge(); render(<Statistics />); await screen.findByText("Actual model");
    expand("Measurement details"); expect(within(screen.getByRole("region", {name:"Total Tokens"})).getByText("0")).toBeTruthy(); expect(screen.getByText(/not lifetime usage/)).toBeTruthy();
    const bots = screen.getByRole("heading", {name:"Top Bots"}).closest("section")!;
    expect(within(bots).getByText("Not measured")).toBeTruthy();
    const last = screen.getByRole("radio", {name:"2026-11-03 · 8 completed runs"}); act(() => last.focus());
    fireEvent.keyDown(last, {key:"ArrowUp"}); await waitFor(() => expect(document.activeElement?.getAttribute("aria-label")).toBe("2026-11-02 · 0 completed runs"));
    fireEvent.keyDown(document.activeElement!, {key:"Home"}); expect(await screen.findByText("2026-11-01 · Not measured")).toBeTruthy();
    expect(within(screen.getByRole("region", {name:"Activity Overview"})).getByText(/Europe\/Istanbul/)).toBeTruthy(); expect(screen.getByText("12 / 100 characters · application budget")).toBeTruthy();
    expect(expand("Session inventory").getByText("Context not measured")).toBeTruthy(); expect(document.querySelector(".stat-measure time")?.getAttribute("datetime")).toBe(asOf);
  });
  it("shows undated inventories without an earliest evidence date and distinguishes missing from zero", async () => {
    let mixed = false;
    bridge(c => c.type === "statistics_projects" ? {ok:true,value:{...base,projects:{coverage:"partial",since:mixed ? since : null,value:[{label:"Unrun project",count:null}, ...(mixed ? [{label:"Reported zero",count:0}] : [])]},nextCursor:null}}
      : c.type === "statistics_contexts" ? {ok:true,value:{...base,sessions:{coverage:"partial",since:null,value:[{label:"New session",context:{unit:"unavailable"}}]},nextCursor:null}} : fixture(c));
    render(<Statistics />); const section = expand("Known projects"); expand("Session inventory");
    await section.findByText("Unrun project"); expect(section.getByText("Not measured")).toBeTruthy();
    expect(section.getByText(/No retained measurement date/)).toBeTruthy(); expect(screen.getAllByText(/No retained measurement date/)).toHaveLength(2);
    mixed = true; act(() => presentation.attachSession("12345678-1234-1234-1234-123456789abc"));
    const refreshed = expand("Known projects");
    const zero = await refreshed.findByText("Reported zero"); expect(zero.closest("li")?.textContent).toContain("0 tokens");
    expect(refreshed.getByText("Unrun project").closest("li")?.textContent).toContain("Not measured");
  });
  it("rejects measured rows with missing measurement date", async () => {
    bridge(c => c.type === "statistics_projects" ? {ok:true,value:{...base,projects:{coverage:"partial",since:null,value:[{label:"Bad row",count:0}]},nextCursor:null}} : fixture(c));
    render(<Statistics />); expand("Known projects"); await screen.findByRole("alert"); expect(screen.queryByText("Bad row")).toBeNull();
  });
  it("pages beyond the top five without retaining pages or addressing sessions", async () => {
    const request = bridge(); render(<Statistics />);
    const projects = expand("Known projects"), sessions = expand("Session inventory");
    await projects.findByText("Project 25"); fireEvent.click(projects.getByRole("button", {name:"Next page"}));
    await projects.findByText("Project 31"); expect(projects.queryByText("Project 25")).toBeNull(); expect(projects.queryByRole("button", {name:"Next page"})).toBeNull();
    expect(request).toHaveBeenCalledWith({type:"statistics_projects",cursor:pc}); expect(document.activeElement).toBe(projects.getByRole("button",{name:"Known projects"}));
    fireEvent.click(sessions.getByRole("button",{name:"Next page"})); await sessions.findByText("40 / 80 tokens · model capacity");
    expect(sessions.getByText("Session C").closest("button, a")).toBeNull(); expect(request).toHaveBeenCalledWith({type:"statistics_contexts",cursor:sc});
    fireEvent.click(projects.getByRole("button",{name:"First page"})); await projects.findByText("Project 25"); expect(projects.queryByText("Project 31")).toBeNull();
  });
  it.each(["statistics_contexts", "statistics_projects"] as const)("restarts an expired %s page with no cursor", async kind => {
    const request = bridge(c => c.type === kind && c.cursor ? {ok:false,error:{code:"STALE_SESSION"}} : fixture(c)); render(<Statistics />);
    const section = expand(kind === "statistics_contexts" ? "Session inventory" : "Known projects");
    fireEvent.click(await section.findByRole("button",{name:"Next page"})); await section.findByText("Previous page expired. Showing page 1.");
    expect(request.mock.calls.map(([c]) => c).filter(c => c.type === kind)).toEqual([{type:kind},{type:kind,cursor:kind === "statistics_contexts" ? sc : pc},{type:kind}]);
  });
  it.each(["profile", "workspace reset", "attachment", "route"])("drops a pending reply and page state after %s change", async change => {
    let resolve!: (v:unknown) => void; let initial = true;
    bridge(c => { if (c.type !== "statistics_read") return fixture(c); if (!initial) return {ok:true,value:summary("Current model")}; initial = false; return new Promise(r => { resolve = r; }); });
    const tree = (key: string | null) => <WorkspaceReadRoute value={key}><Statistics /></WorkspaceReadRoute>;
    const view = render(tree("initial")); const projects = expand("Known projects");
    fireEvent.click(await projects.findByRole("button",{name:"Next page"})); await projects.findByText("Project 31");
    act(() => { if (change === "profile") { presentation.profileList({current:"other", names:["other"]}); presentation.profiles.set(null); }
      else if (change === "attachment") presentation.attachSession("12345678-1234-1234-1234-123456789abc");
      else if (change === "workspace reset") presentation.reset(); else view.rerender(tree(null)); });
    if (change === "route") { expect(screen.queryByText("Project 31")).toBeNull(); view.rerender(tree("returned")); }
    await screen.findByText("Current model"); await act(async () => resolve({ok:true,value:summary("Stale model")}));
    expand("Known projects"); expect(screen.queryByText("Stale model")).toBeNull(); expect(screen.queryByText("Project 31")).toBeNull(); expect(screen.getByText("Project 25")).toBeTruthy();
  });
  it("rejects a rolled-over snapshot before drawing charts and accepts a leap day on retry", async () => {
    let retry = false;
    bridge(c => c.type !== "statistics_read" ? fixture(c) : { ok: true, value: {
      ...summary(), asOf: retry ? "2028-02-29T12:00:00.000Z" : "2026-02-30T00:00:00.000Z",
      activity: { coverage: "partial", since: "2026-01-01T00:00:00.000Z", value: { timeZone: "UTC",
        days: [{ day: retry ? "2028-02-29" : "2026-03-02", count: 1 }] } },
    } });
    render(<Statistics />);
    const again = await screen.findByRole("button", { name: "Try again" });
    expect(screen.queryByRole("radiogroup", { name: /Activity by day/ })).toBeNull();
    retry = true; fireEvent.click(again);
    expect(await screen.findByRole("radio", { name: "2028-02-29 · 1 completed run" })).toBeTruthy();
  });
  it("shows loading, rejects malformed replies without echoing them, and retries an empty measured interval", async () => {
    let fail = true; bridge(c => c.type === "statistics_read" ? {ok:true,value:fail ? {...summary("Private diagnostic"),scope:"wrong"} : {...summary(),models:{coverage:"complete",since,value:[]}}} : fixture(c));
    render(<Statistics />); expand("Known projects"); expand("Session inventory");
    const statuses = screen.getAllByText("Loading measurements…");
    expect(statuses).toHaveLength(3);
    for (const status of statuses) {
      expect(status.getAttribute("role")).toBe("status");
      expect(status.querySelector('[data-slot="skeleton"]')?.getAttribute("aria-hidden")).toBe("true");
    }
    expect((await screen.findByRole("alert")).getAttribute("data-variant")).toBe("destructive");
    expect(screen.queryByText("Private diagnostic")).toBeNull();
    fail = false; fireEvent.click(screen.getByRole("button",{name:"Try again"})); await screen.findByText("No entries in this period"); expect(expand("Measurement details").getByText(/Complete interval/)).toBeTruthy();
    act(() => presentation.status({busy:false,stopped:true})); expect(screen.queryByText("Project 25")).toBeNull(); expect(screen.getByText(/while disconnected/)).toBeTruthy();
  });
});
