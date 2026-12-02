import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { lstat, realpath } from "node:fs/promises";
import { join } from "node:path";
import { AgentRunCancelledError, type AgentRunResult } from "./agent.js";
import { claimIncludedSkillsForRun } from "./skill-context-inclusion.js";
import { learningSessionOwner, type DragonsSession, type SessionStore } from "./session-store.js";
import type { SkillLearningSessionCommit } from "./skill-learning-session.js";
import { learningFail, sha256, type LearningSnapshot, type SkillLearningStorage } from "./skill-learning-storage.js";
import type { SkillLearningRecordResult, SkillLearningRunAdmission } from "./skill-learning.js";

const DAY = 86_400_000;
const digest = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const body = (session: DragonsSession) => digest({ ...session, skillLearning: undefined });
type Admission = { capability: SkillLearningRunAdmission; view: LearningSnapshot; key: string; expiresAt: number };
type Dependencies = {
  storage: SkillLearningStorage; signal: AbortSignal; now(): number;
  admit(): Promise<Admission | null>; workspace(): Promise<string>;
  record(view: LearningSnapshot, metadata: SkillLearningSessionCommit, signal: AbortSignal): Promise<SkillLearningRecordResult>;
  loss(error?: unknown, cancelled?: boolean): SkillLearningRecordResult;
};
export type SkillLearningSessionRun = {
  store: SessionStore; sessionId: string; signal?: AbortSignal;
  run(signal: AbortSignal): Promise<AgentRunResult>;
  update(current: DragonsSession, result: AgentRunResult): DragonsSession;
};
export type PreparedLearningSession = {
  result: AgentRunResult; saved: DragonsSession;
  /** Call only AFTER original execution/plugin cleanup has succeeded. */
  complete(finalize: () => boolean): Promise<void>;
  dispose(): Promise<void>;
};

/** Host-only shared integration; no renderer DTO, arbitrary-envelope restore or key export. */
export function createSkillLearningCommitBridge(deps: Dependencies) {
  const pending = new Set<() => Promise<void>>();
  const check = (signal: AbortSignal) => { if (signal.aborted) throw new AgentRunCancelledError(); };
  function seal(view: LearningSnapshot, binding: string, session: DragonsSession, metadata: SkillLearningSessionCommit): string {
    // Secret is the original random 256-bit host control salt, NEVER its public ID/workspace hash.
    // Domain separation prevents use of workspace pseudonym HMACs as signing oracles.
    const key = createHmac("sha256", Buffer.from(view.control!.workspaceSalt, "hex")).update("dragons.learning.integrity-key.v1").digest();
    return createHmac("sha256", key).update(JSON.stringify([
      "dragons.learning.finalized-session.v1", view.directories, binding, body(session),
      metadata.version, metadata.phase, metadata.evidence, metadata.commitId, metadata.sessionId,
      metadata.epoch, metadata.workspaceSaltId, metadata.workspaceKey, metadata.committedAt,
      metadata.targets.map(t => [t.scope, t.id, t.digest]),
    ])).digest("hex");
  }
  async function eligible(view: LearningSnapshot, metadata: SkillLearningSessionCommit, session: DragonsSession, signal: AbortSignal) {
    check(signal);
    const now = Math.max(deps.now(), view.evidence?.lastCommittedAt ? Date.parse(view.evidence.lastCommittedAt) : 0);
    if (view.state !== "ready" || !view.control?.enabled || !view.evidence
      || view.control.epoch !== metadata.epoch || sha256(view.control.workspaceSalt) !== metadata.workspaceSaltId
      || view.evidence.workspaceSaltId !== metadata.workspaceSaltId || metadata.sessionId !== session.id
      || metadata.workspaceKey !== createHmac("sha256", Buffer.from(view.control.workspaceSalt, "hex")).update(await deps.workspace()).digest("hex")
      || await realpath(session.workingDirectory) !== await deps.workspace()
      || Date.parse(metadata.committedAt) > now || now - Date.parse(metadata.committedAt) >= 30 * DAY) learningFail("STALE_SESSION");
    // A pre-existing broadly readable control file is not an acceptable integrity-key store.
    if (process.platform !== "win32" && ((await lstat(join(deps.storage.profile, "skill-learning-control.json"))).mode & 0o077)) learningFail("UNAVAILABLE");
    check(signal);
  }
  async function retryOwned(store: SessionStore, id: string, signal: AbortSignal): Promise<SkillLearningRecordResult> {
    try {
      check(signal); const owner = learningSessionOwner(store); if (!owner) learningFail("UNAVAILABLE");
      const current = await owner.read(id); const metadata = current.session.skillLearning;
      if (!metadata || metadata.phase !== "finalized") learningFail("STALE_SESSION");
      const view = await deps.storage.read(); await eligible(view, metadata, current.session, signal);
      const expected = seal(view, current.binding, current.session, metadata);
      if (!timingSafeEqual(Buffer.from(expected, "hex"), Buffer.from(metadata.seal, "hex"))) learningFail("STALE_SESSION");
      check(signal); return await deps.record(view, metadata, signal);
    } catch (error) {
      return deps.loss(error, signal.aborted);
    }
  }
  async function retrySession(store: SessionStore, id: string, signal?: AbortSignal): Promise<SkillLearningRecordResult> {
    const combined = AbortSignal.any([deps.signal, ...(signal ? [signal] : [])]);
    const owner = learningSessionOwner(store); let release: (() => Promise<void>) | undefined;
    try { check(combined); if (!owner) learningFail("UNAVAILABLE"); release = await owner.acquireExecution(id); return await retryOwned(store, id, combined); }
    catch (error) { return deps.loss(error, combined.aborted); }
    finally { try { await release?.(); } catch (error) { deps.loss(error); } }
  }
  async function runSession(input: SkillLearningSessionRun): Promise<PreparedLearningSession> {
    const signal = AbortSignal.any([deps.signal, ...(input.signal ? [input.signal] : [])]);
    const owner = learningSessionOwner(input.store); let admission: Admission | null = null;
    let ownerBinding: string | undefined;
    let reservation: Awaited<ReturnType<NonNullable<typeof owner>["reserveCompletion"]>> | undefined;
    let transferred = false;
    let uncertainPublication = false;
    const release = async () => {
      admission?.capability.dispose();
      // A publication/dirsync error has ambiguous on-disk outcome. Preserve the
      // reservation: both future runs and restart retry fail closed, never reclaim
      // automatically. Host recovery must inspect this abandoned reservation.
      if (uncertainPublication) return;
      try { await reservation?.release(); } catch (error) { deps.loss(error); }
    };
    const prepared = (result: AgentRunResult, saved: DragonsSession, publish?: (finalize: () => boolean) => Promise<void>): PreparedLearningSession => {
      let completion: Promise<void> | undefined; let disposal: Promise<void> | undefined;
      const dispose = () => completion ? completion.catch(() => {}) : disposal ??= release().finally(() => pending.delete(dispose));
      pending.add(dispose); transferred = true;
      return { result, saved, dispose,
        complete(finalize) {
          if (disposal) return Promise.reject(new AgentRunCancelledError());
          return completion ??= (async () => {
            check(signal);
            if (publish) await publish(finalize);
            else if (!finalize()) throw new AgentRunCancelledError();
          })().finally(async () => { await release(); pending.delete(dispose); });
        },
      };
    };
    try {
      check(signal);
      try {
        if (owner) {
          admission = await deps.admit();
          if (admission) {
            reservation = await owner.reserveCompletion(input.sessionId);
            const prior = await owner.read(input.sessionId); ownerBinding = prior.binding;
            if (await realpath(prior.session.workingDirectory) !== await deps.workspace()) learningFail("STALE_SESSION");
            // Single latest envelope, not an outbox. Best effort retry before replacement.
            if (prior.session.skillLearning?.phase === "finalized") await retryOwned(input.store, input.sessionId, signal);
          }
        }
      } catch (error) { deps.loss(error, signal.aborted); admission?.capability.dispose(); admission = null; }
      check(signal);
      const admittedAt = performance.now();
      const result = await input.run(signal); check(signal);
      if (admission && deps.now() >= admission.expiresAt) {
        deps.loss(); admission.capability.dispose(); admission = null;
      }
      const targets = claimIncludedSkillsForRun(result, admittedAt);
      if (!admission || !owner || !targets.length) {
        const update = (current: DragonsSession) => {
          if (!admission && current.skillLearning) deps.loss(); // Unverified replacement; not an outbox/delivery claim.
          return { ...input.update(current, result), skillLearning: undefined };
        };
        const saved = input.store.mutate ? await input.store.mutate(input.sessionId, update) : await (async () => {
          const current = await input.store.load(input.sessionId); if (!current) return undefined;
          const next = update(current); await input.store.save(next); return next;
        })();
        if (!saved) throw new Error("Runtime session was not found.");
        check(signal);
        return prepared(result, saved);
      }
      const captured = admission;
      // Timestamp candidate is fixed immediately before the successful conversation save,
      // not a claim about rename-exact wall time. Both finalization and retries preserve it.
      const metadata: SkillLearningSessionCommit = { version: 1, phase: "draft", evidence: "committed_context_inclusion",
        commitId: captured.capability.commitId, sessionId: input.sessionId, epoch: captured.view.control!.epoch,
        workspaceSaltId: sha256(captured.view.control!.workspaceSalt), workspaceKey: captured.key,
        committedAt: new Date(deps.now()).toISOString(), targets: targets.map(t => ({ ...t })), seal: "0".repeat(64) };
      const saved = await owner.mutate(input.sessionId, current => ({ ...input.update(current, result), skillLearning: metadata }), async () => { check(signal); });
      // The conversation is already durable. If its identity cannot be pinned,
      // leave the draft ineligible rather than failing the turn or retrying the save.
      const savedIdentity = await owner.read(input.sessionId).catch(error => {
        check(signal);
        deps.loss(error);
        return null;
      });
      if (!savedIdentity) return prepared(result, saved);
      return prepared(result, saved, async finalize => {
        let finalized = false;
        try {
          check(signal);
          await reservation!.check();
          // Lock order: completion reservation -> profile -> session mutation.
          // No execution lease is reacquired, and all admissions honor the reservation.
          await deps.storage.transaction(await deps.storage.read(), async view => {
            await eligible(view, metadata, saved, signal);
            if (JSON.stringify(view.directories) !== JSON.stringify(captured.view.directories)) learningFail("STALE_SESSION");
            await owner.mutate(input.sessionId, async current => {
              const fresh = await owner.read(input.sessionId);
              if (fresh.binding !== ownerBinding || fresh.stamp !== savedIdentity.stamp || body(current) !== body(saved)
                || JSON.stringify(current.skillLearning) !== JSON.stringify(metadata)) learningFail("STALE_SESSION");
              const final: SkillLearningSessionCommit = { ...metadata, phase: "finalized" };
              final.seal = seal(view, fresh.binding, current, final);
              return { ...current, skillLearning: final };
            }, async () => {
              check(signal); await reservation!.check();
              const fresh = await deps.storage.read();
              if (fresh.fingerprint !== view.fingerprint || JSON.stringify(fresh.directories) !== JSON.stringify(view.directories)) learningFail("CONFLICT");
            }, () => {
              // Original terminal-failing cleanup has settled. Publication is advisory:
              // rename/fsync ambiguity cannot retroactively turn this success into failure.
              check(signal); if (!finalize()) throw new AgentRunCancelledError(); finalized = true;
            });
          });
          await retryOwned(input.store, input.sessionId, signal);
        } catch (error) {
          if (!finalized && (signal.aborted || error instanceof AgentRunCancelledError)) throw new AgentRunCancelledError();
          uncertainPublication = finalized;
          deps.loss(error);
        }
      });
    } finally { if (!transferred) await release(); }
  }
  return { runSession, retrySession, async close() { await Promise.allSettled([...pending].map(dispose => dispose())); } };
}
