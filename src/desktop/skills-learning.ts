import {
  SkillLearningContractError, validateSkillLearningRequest, validateSkillLearningResult,
  type DesktopSkillLearningCommand, type SkillLearningResult,
} from "../skill-learning-contracts.js";
import type { createSkillLearningService } from "../skill-learning.js";
import type { DragonsRuntime } from "../runtime.js";
import type { KnowledgeResult } from "./knowledge-service.js";
export { listSkillLearningInventory as desktopLearningInventory } from "../skill-learning-inventory.js";

/** Only management is presented to Desktop. Run admissions and receipts stay in the runtime. */
export type DesktopSkillLearning = {
  readonly workspace: string;
  readonly lifetime: AbortSignal;
  request: ReturnType<typeof createSkillLearningService>["request"];
};

/** Service snapshot tokens are profile/workspace scoped. A window may redeem only
 * tokens it actually received in the current attachment, including same-ID resumes. */
export class DesktopLearningAttachment {
  #epoch = new AbortController();
  readonly #pins = new Map<string, DesktopSkillLearning>();
  #archive?: { snapshot: string; candidates: Map<string, string>; reviewed?: string };

  /** Bind the next document reply to the suggestions visible when the read began. */
  documentRead(): (result: KnowledgeResult) => void {
    const review = this.#archive;
    return result => {
      if (!review || review !== this.#archive) return;
      review.reviewed = undefined;
      if ("revision" in result && result.kind === "skill" && result.scope === "USER" && result.redacted === false
        && review.candidates.get(result.id) === result.revision) review.reviewed = result.id;
    };
  }

  invalidate(): void {
    this.#epoch.abort();
    this.#epoch = new AbortController();
    this.#pins.clear();
    this.#archive = undefined;
  }

  async execute(command: DesktopSkillLearningCommand, host: DesktopSkillLearning, runtime: DragonsRuntime,
    current: () => boolean): Promise<SkillLearningResult> {
    const request = validateSkillLearningRequest(JSON.parse(command.content));
    const signal = AbortSignal.any([this.#epoch.signal, host.lifetime]);
    const check = () => {
      if (signal.aborted || !current()) throw new SkillLearningContractError("STALE_SESSION");
    };
    const guard = async () => {
      check();
      const { session, activeRunId } = await runtime.status({ sessionId: command.sessionId });
      check();
      if (session?.id !== command.sessionId || session.workingDirectory !== host.workspace) throw new SkillLearningContractError("STALE_SESSION");
      if (activeRunId) throw new SkillLearningContractError("BUSY");
    };
    await guard();
    check();
    if ("expected" in request && this.#pins.get(`${request.expected.generation}:${request.expected.snapshot}`) !== host) {
      return { ok: false, action: request.action, code: "CONFLICT" };
    }
    if (request.action === "archive") {
      const review = this.#archive;
      const { id, digest } = request.suggestion.target;
      if (!review || request.expected.snapshot !== review.snapshot || review.reviewed !== id || review.candidates.get(id) !== digest) {
        return { ok: false, action: "archive", code: "CONFIRMATION_REQUIRED" };
      }
    }
    this.#archive = undefined;
    const result = validateSkillLearningResult(await host.request(request, signal, guard), request);
    // Never publish a late private response or re-arm an old pin. A committed write
    // is not undone/replayed when its original attachment goes away.
    await guard();
    check();
    if (result.ok) {
      if ("expected" in request) this.#pins.clear();
      // Match the service's bounded pin cache; freshness, inventory and state
      // correspondence are independently checked by that service under its lock.
      if (this.#pins.size >= 32) this.#pins.delete(this.#pins.keys().next().value!);
      this.#pins.set(`${result.status.pin.generation}:${result.status.pin.snapshot}`, host);
      if (result.action === "suggestions") {
        this.#archive = { snapshot: result.status.pin.snapshot,
          candidates: new Map(result.entries.filter(s => s.kind === "archive" && s.target.scope === "USER").map(s => [s.target.id, s.target.digest])) };
      }
    }
    return result;
  }
}
