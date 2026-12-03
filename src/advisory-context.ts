import type { ProjectContext } from "./project-context.js";
import { formatProjectContextForInstructions } from "./project-context.js";
import type { SkillsContext } from "./skills.js";
import { assembleSkillsForInstructions } from "./skills.js";
import type { IncludedSkill } from "./skill-context-inclusion.js";
import type { MemoryContext } from "./memory.js";
import { formatMemoryForInstructions } from "./memory.js";
import type { DragonsPlan } from "./plan.js";
import { formatPlanForInstructions } from "./plan.js";
import { DEFAULT_CONTEXT_BUDGET_CHARS } from "./context-budget.js";
import type { SessionSnapshotHistory } from "./session-snapshot-contracts.js";
import { formatSessionSnapshotContext } from "./session-snapshot-context.js";

export type AdvisoryRequestContext = {
  projectContext?: ProjectContext;
  skills?: SkillsContext;
  memory?: MemoryContext;
  plan?: DragonsPlan;
  /** Exact target's immutable history, never active task/continuation or skill proof. */
  snapshotHistory?: SessionSnapshotHistory;
  contextBudgetChars?: number;
};

function boundedText(value: string, maximum: number): string {
  if (value.length <= maximum) return value;
  let omitted = value.length;
  for (;;) {
    const marker = `[advisory context truncated; omitted ${omitted} characters]`;
    const retained = Math.max(0, maximum - marker.length);
    const nextOmitted = value.length - retained;
    if (nextOmitted === omitted) return `${value.slice(0, retained)}${marker}`;
    omitted = nextOmitted;
  }
}

/**
 * Provider-neutral ordered advisory context. It is immutable request data, never authority,
 * continuation, or transcript state, and is capped by the existing conservative char budget.
 */
export type AdvisoryAssembly = Readonly<{ text: string | undefined }>;
const manifests = new WeakMap<AdvisoryAssembly, readonly IncludedSkill[]>();

export function includedAdvisorySkills(assembly: AdvisoryAssembly): readonly IncludedSkill[] {
  return manifests.get(assembly) ?? [];
}

export function formatAdvisoryContextForInstructions(context: AdvisoryRequestContext): string | undefined {
  return assembleAdvisoryContextForInstructions(context).text;
}

export function assembleAdvisoryContextForInstructions(context: AdvisoryRequestContext): AdvisoryAssembly {
  const maximum = context.contextBudgetChars ?? DEFAULT_CONTEXT_BUDGET_CHARS;
  const project = formatProjectContextForInstructions(context.projectContext);
  const skills = assembleSkillsForInstructions(context.skills);
  const sections = [
    project,
    skills.text,
    formatMemoryForInstructions(context.memory),
    formatPlanForInstructions(context.plan),
  ].filter((value): value is string => Boolean(value));
  const original = sections.join("\n\n");
  if (context.snapshotHistory !== undefined) {
    const snapshot = formatSessionSnapshotContext(context.snapshotHistory);
    if (!Number.isSafeInteger(maximum) || maximum < snapshot.text.length) {
      throw new Error("Advisory budget cannot hold the complete framed session snapshot.");
    }
    const remaining = Math.max(0, maximum - snapshot.text.length - 2);
    const other = boundedSnapshotRemainder(original, remaining);
    // The fixed-width omission label fits even with zero remaining advisory space.
    const framed = formatSessionSnapshotContext(context.snapshotHistory, original.length - other.retained).text;
    const text = framed + (other.text ? `\n\n${other.text}` : "");
    const assembly = Object.freeze({ text });
    const offset = project ? project.length + 2 : 0;
    manifests.set(assembly, Object.freeze(skills.spans.filter(({ end }) => offset + end <= other.retained)
      .map(({ skill }) => Object.freeze({ ...skill }))));
    return assembly;
  }
  const text = sections.length === 0 ? undefined : boundedText(original, maximum);
  let retained = original.length;
  if (original.length > maximum) {
    let omitted = original.length;
    for (;;) {
      retained = Math.max(0, maximum - `[advisory context truncated; omitted ${omitted} characters]`.length);
      const next = original.length - retained;
      if (next === omitted) break;
      omitted = next;
    }
  }
  const offset = project ? project.length + 2 : 0;
  const assembly = Object.freeze({ text });
  manifests.set(assembly, Object.freeze(skills.spans.filter(({ end }) => offset + end <= retained)
    .map(({ skill }) => Object.freeze({ ...skill }))));
  return assembly;
}

/** Snapshot branch only: legacy assembly is unchanged. Never split a Unicode point,
 * or emit a marker larger than the remaining space. The snapshot label reports all loss. */
function boundedSnapshotRemainder(value: string, maximum: number): { text: string; retained: number } {
  if (value.length <= maximum) return { text: value, retained: value.length };
  // Use a conservative full-length counter to avoid digit-boundary oscillation.
  const reservation = `[advisory context truncated; omitted ${value.length} UTF-16 units]`.length;
  if (reservation > maximum) return { text: "", retained: 0 };
  let prefix = "";
  for (const point of value) {
    if (prefix.length + point.length + reservation > maximum) break;
    prefix += point;
  }
  return { text: `${prefix}[advisory context truncated; omitted ${value.length - prefix.length} UTF-16 units]`, retained: prefix.length };
}
