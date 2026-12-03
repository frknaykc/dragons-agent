import { ToggleGroup, ToggleGroupItem } from "../ui/toggle-group.js";
import { FeedbackMessage } from "../ui/alert.js";
import { useState } from "react";
import { Ban, CheckCircle2, Circle, CircleDot } from "lucide-react";
import type { PlanTaskStatus } from "../../../../src/plan.js";
import { Trace, TraceIcon, TraceLine, TraceTitle } from "../ui/trace.js";
import { Badge } from "../ui/badge.js";
import { EmptyState } from "../ui/empty.js";
import { Progress } from "../ui/progress.js";

type Row = Readonly<{ id: string; title: string; status: PlanTaskStatus }>;
const icons = { TODO: Circle, IN_PROGRESS: CircleDot, DONE: CheckCircle2, BLOCKED: Ban };
export function validTasks(tasks: unknown): tasks is Row[] {
  return Array.isArray(tasks) && tasks.length <= 100 && tasks.every(row => row && typeof row.id === "string" && !!row.id && row.id.length <= 128
    && typeof row.title === "string" && !!row.title.trim() && row.title.length <= 200 && !/[\p{C}]/u.test(row.title)
    && typeof row.status === "string" && Object.hasOwn(icons, row.status)) && new Set(tasks.map(row => row.id)).size === tasks.length;
}
export function Task({ task }: { task: Row }) {
  const Icon = icons[task.status];
  return <li><TraceLine><TraceIcon><Icon size="var(--icon-sm)" /></TraceIcon> <TraceTitle><strong>{task.title}</strong></TraceTitle> · <Badge variant="secondary">{task.status}</Badge></TraceLine></li>;
}
/** A filter of the same ordered list, not another query or task collection. */
export function Queue({ tasks }: { tasks: readonly Row[] }) {
  const [filter, setFilter] = useState<"All" | "Remaining" | "Completed">("All");
  const visible = tasks.filter(t => filter === "All" || (filter === "Completed") === (t.status === "DONE"));
  return <><ToggleGroup type="single" aria-label="Plan queue view" value={filter} onValueChange={value => { if (value === "All" || value === "Remaining" || value === "Completed") setFilter(value); }}>{(["All", "Remaining", "Completed"] as const).map(mode =>
    <ToggleGroupItem key={mode} value={mode}>{mode}</ToggleGroupItem>)}</ToggleGroup>
    {visible.length ? <ol>{visible.map(task => <Task key={task.id} task={task} />)}</ol> : <EmptyState size="compact" description={`No ${filter.toLowerCase()} plan tasks.`} />}</>;
}
export function Plan({ tasks }: { tasks: readonly Row[] }) {
  if (!validTasks(tasks)) return <FeedbackMessage variant="warning">Session plan unavailable.</FeedbackMessage>;
  if (!tasks.length) return <EmptyState size="compact" description="No persisted plan tasks. These are separate from background jobs." />;
  const completed = tasks.filter(task => task.status === "DONE").length;
  const summary = `${completed} of ${tasks.length} completed`;
  return <Trace>
    <p>{summary}</p>
    <Progress aria-label="Plan completion" aria-valuetext={summary} value={completed} max={tasks.length} />
    <Queue tasks={tasks} />
  </Trace>;
}
