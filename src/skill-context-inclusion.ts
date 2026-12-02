import type { AgentRequest, AgentRunResult } from "./agent.js";
import { includedAdvisorySkills, type AdvisoryAssembly } from "./advisory-context.js";
import type { SkillScope } from "./skills.js";

/** Metadata only. This is dispatch evidence, never proof of session commit or skill success. */
export type IncludedSkill = Readonly<{ scope: SkillScope; id: string; digest: string }>;
const tracking = Symbol("host skill context tracking");
type TrackingRequest = AgentRequest & { [tracking]?: object };
const trackers = new WeakMap<object, SkillContextTracker>();
const results = new WeakMap<AgentRunResult, readonly IncludedSkill[]>();
const starts = new WeakMap<AgentRunResult, number>();
const claimed = new WeakSet<AgentRunResult>();

export class SkillContextTracker {
  private readonly started = performance.now();
  private readonly included = new Map<string, IncludedSkill>();
  private overflow = false;
  private finished = false;

  request(request: AgentRequest): AgentRequest {
    // Enumerable symbol survives provider-owned shallow request wrappers, never JSON/IPC.
    const token = Object.freeze({});
    trackers.set(token, this);
    return Object.assign(request, { [tracking]: token });
  }

  dispatched(skills: readonly IncludedSkill[]): void {
    if (this.finished || this.overflow) return;
    for (const skill of skills) {
      this.included.set(JSON.stringify([skill.scope, skill.id, skill.digest]), Object.freeze({ ...skill }));
      if (this.included.size > 128) { this.included.clear(); this.overflow = true; return; }
    }
  }

  finish(result: AgentRunResult): AgentRunResult {
    this.finished = true;
    results.set(result, Object.freeze([...this.included.values()]));
    starts.set(result, this.started);
    this.included.clear();
    return result;
  }
}

/**
 * Built-in adapters call this only around their final transport invocation, after
 * binding assembly.text into their wire payload. Merely formatting never records.
 * Rejected transports and aborted dispatches contribute nothing. Failed overall
 * runs never publish a result. The transport/protocol remains provider-owned.
 */
export async function dispatchWithSkillContext<T>(request: AgentRequest, assembly: AdvisoryAssembly, dispatch: () => PromiseLike<T>): Promise<T> {
  request.signal?.throwIfAborted();
  const value = await dispatch();
  if (!request.signal?.aborted && request.tools.length > 0) {
    const token = (request as TrackingRequest)[tracking];
    if (token) trackers.get(token)?.dispatched(includedAdvisorySkills(assembly));
  }
  return value;
}

/** Host-local identity lookup; copied/serialized results and custom model claims have no proof. */
export function includedSkillsForRun(result: AgentRunResult): readonly IncludedSkill[] {
  return results.get(result) ?? [];
}

/** One host commit attempt per newly executed run identity, allocated after admission. */
export function claimIncludedSkillsForRun(result: AgentRunResult, admittedAt: number): readonly IncludedSkill[] {
  const started = starts.get(result);
  if (started === undefined || started < admittedAt || claimed.has(result)) return [];
  claimed.add(result);
  return includedSkillsForRun(result);
}
