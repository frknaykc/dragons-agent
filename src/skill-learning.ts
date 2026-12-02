import { createHmac, randomBytes, randomUUID } from "node:crypto";
import { realpath } from "node:fs/promises";
import { createSkillLearningCommitBridge, type SkillLearningSessionRun } from "./skill-learning-commit.js";
import type { SessionStore } from "./session-store.js";
import { StoreMutationBusyError } from "./store-mutation-lock.js";
import { SkillLearningContractError, validateSkillLearningRequest, validateSkillLearningResult, type SkillLearningErrorCode, type SkillLearningPin, type SkillLearningRequest, type SkillLearningResult, type SkillLearningStatus, type SkillLearningSuggestion, type SkillLearningTarget, type SkillLearningUsage } from "./skill-learning-contracts.js";
import { DAY, SkillLearningStorage, emptyLearningEvidence, learningFail, learningTarget, retainedEvidence, sha256, stateError, suggestionKey, targetKey, type LearningControl, type LearningSnapshot } from "./skill-learning-storage.js";

/** Trusted inventory projection only; no caller-selected document paths/content are read. */
export type SkillLearningInventoryItem = { scope: "USER" | "PROJECT"; id: string; digest: string };
export type SkillLearningOptions = {
  profileDirectory: string; workspaceDirectory: string;
  inventory: () => Promise<readonly SkillLearningInventoryItem[]>;
  archiveUserSkill?: (id: string, digest: string, beforeMove: () => Promise<void>, finalCheck: () => void) => Promise<string>;
  clock?: () => number;
};
export type SkillLearningRecordResult = {
  status: "recorded" | "duplicate" | "skipped" | "dropped";
  code: SkillLearningErrorCode | null; accepted: number; dropped: number;
};
/** Host-only capability, never a browser DTO. W9 must bind this to actual final inclusion
 * and successful persistence; issuance itself does NOT prove either. One receipt per admission. */
export type SkillLearningRunAdmission = {
  readonly commitId: string;
  issueCommitted(fullyIncluded: readonly SkillLearningInventoryItem[]): object;
  dispose(): void;
};
type Receipt = { commitId: string; committedAt: string; epoch: string; workspace: string; roots: string; targets: SkillLearningTarget[] };
type SnapshotPin = { view: LearningSnapshot; inventory: string | null; issued: number; monotonic: number };
function errorCode(error: unknown): SkillLearningErrorCode {
  if (error instanceof SkillLearningContractError) return error.code;
  if (error instanceof StoreMutationBusyError) return "BUSY";
  return "IO_ERROR";
}
const inventoryHash = (items: readonly SkillLearningInventoryItem[]): string => sha256(JSON.stringify(items));
const rootsKey = (s: LearningSnapshot): string => JSON.stringify(s.directories);

export function createSkillLearningService(options: SkillLearningOptions) {
  const storage = new SkillLearningStorage(options.profileDirectory);
  const generation = randomUUID(); const clock = options.clock ?? Date.now;
  const pins = new Map<string, SnapshotPin>();
  const receipts = new WeakMap<object, Receipt>();
  const admissionContexts = new WeakMap<SkillLearningRunAdmission, { view: LearningSnapshot; key: string; expiresAt: number }>();
  const closing = new AbortController();
  const receiptTimes = new Map<string, number>();
  const admissions = new Map<string, number>();
  const owned = new Set<Promise<unknown>>();
  let closed = false; let mutating = false; let inhibited = false;
  let inhibitionVersion = 0;
  let checkingWithdrawals = 0;
  const recordingPaused = () => inhibited || checkingWithdrawals > 0;
  let ownerWorkspace: string | null = null;
  let dropped = 0; let lastError: SkillLearningErrorCode | null = null;
  function now(): number {
    const value = clock();
    if (!Number.isSafeInteger(value) || value < 0 || value > 253402300799999) learningFail("CLOCK_ANOMALY");
    return value;
  }
  function check(signal?: AbortSignal): void {
    if (closed) learningFail("CLOSED");
    if (signal?.aborted) learningFail("CANCELLED");
  }
  function track<T>(work: Promise<T>): Promise<T> {
    owned.add(work); void work.then(() => owned.delete(work), () => owned.delete(work)); return work;
  }
  async function inventory(): Promise<SkillLearningInventoryItem[]> {
    const source = await options.inventory();
    if (!Array.isArray(source) || source.length > 256) learningFail("CAPACITY");
    const items = source.map(i => {
      const t = learningTarget({ scope: i.scope, workspace: i.scope === "USER" ? null : "0".repeat(64), id: i.id, digest: i.digest });
      return { scope: t.scope, id: t.id, digest: t.digest };
    }).sort((a, b) => `${a.scope}:${a.id}`.localeCompare(`${b.scope}:${b.id}`, "en"));
    if (new Set(items.map(i => `${i.scope}:${i.id}`)).size !== items.length) learningFail("UNAVAILABLE");
    return items;
  }
  async function canonicalWorkspace(): Promise<string> {
    const canonical = await realpath(options.workspaceDirectory);
    if (ownerWorkspace !== null && ownerWorkspace !== canonical) learningFail("STALE_SESSION");
    ownerWorkspace = canonical;
    return canonical;
  }
  async function workspace(control: LearningControl): Promise<string> {
    const canonical = await canonicalWorkspace();
    return createHmac("sha256", Buffer.from(control.workspaceSalt, "hex")).update(canonical).digest("hex");
  }
  function targets(items: readonly SkillLearningInventoryItem[], key: string): SkillLearningTarget[] {
    return items.map(i => learningTarget({ ...i, workspace: i.scope === "USER" ? null : key }));
  }
  function status(view: LearningSnapshot, items: readonly SkillLearningInventoryItem[] | null): SkillLearningStatus {
    const time = now();
    for (const [key, pin] of pins) if (time < pin.issued || time - pin.issued >= 300_000 || performance.now() - pin.monotonic >= 300_000) pins.delete(key);
    if (pins.size >= 32) pins.delete(pins.keys().next().value!);
    const snapshot = randomUUID(); pins.set(snapshot, { view, inventory: items && inventoryHash(items), issued: time, monotonic: performance.now() });
    return { pin: { generation, snapshot }, state: view.state, enabled: view.state === "ready" && view.control?.enabled === true && !inhibited,
      dropped, lastError, evidence: "committed_context_inclusion", coverage: "bounded_not_complete", lossScope: "host_lifetime", retentionDays: 365, dedupeDays: 30 };
  }
  function livePin(pin: SkillLearningPin): SnapshotPin {
    const held = pins.get(pin.snapshot); const time = now();
    if (pin.generation !== generation || !held || time < held.issued || time - held.issued >= 300_000
      || performance.now() - held.monotonic >= 300_000) return learningFail("CONFLICT");
    return held;
  }
  function confirm(pin: SkillLearningPin, view: LearningSnapshot, items: readonly SkillLearningInventoryItem[] | null): void {
    const held = livePin(pin);
    if (held.view.fingerprint !== view.fingerprint
      || rootsKey(held.view) !== rootsKey(view) || (items !== null && held.inventory !== inventoryHash(items))) learningFail("CONFLICT");
  }
  function healthy(view: LearningSnapshot): void {
    if (view.state !== "absent" && view.state !== "ready") learningFail(stateError(view.state));
  }
  async function usage(view: LearningSnapshot, items: readonly SkillLearningInventoryItem[]): Promise<SkillLearningUsage[]> {
    healthy(view); if (!view.control || !view.evidence) return [];
    const key = await workspace(view.control); const current = targets(items, key);
    const rows = new Map<string, SkillLearningUsage>();
    for (const o of retainedEvidence(view.evidence, now()).observations) {
      if (o.target.scope === "PROJECT" && o.target.workspace !== key) continue;
      const identity = targetKey(o.target); const row = rows.get(identity);
      if (row) { row.count++; row.firstIncludedAt = o.committedAt < row.firstIncludedAt ? o.committedAt : row.firstIncludedAt; row.lastIncludedAt = o.committedAt > row.lastIncludedAt ? o.committedAt : row.lastIncludedAt; }
      else rows.set(identity, { target: o.target, count: 1, firstIncludedAt: o.committedAt, lastIncludedAt: o.committedAt,
        revisionState: current.some(t => targetKey(t) === identity) ? "current" : current.some(t => t.scope === o.target.scope && t.id === o.target.id) ? "historical" : "missing" });
    }
    return [...rows.values()].sort((a, b) => targetKey(a.target).localeCompare(targetKey(b.target), "en"));
  }
  async function suggestions(view: LearningSnapshot, items: readonly SkillLearningInventoryItem[]): Promise<SkillLearningSuggestion[]> {
    healthy(view); if (!view.control || !view.evidence) return [];
    const key = await workspace(view.control); const current = targets(items, key); const rows = await usage(view, items); const time = now();
    const result: SkillLearningSuggestion[] = [];
    const hidden = new Set(retainedEvidence(view.evidence, time).dismissals.map(d => suggestionKey(d.suggestion)));
    const add = (s: SkillLearningSuggestion) => {
      if (!hidden.has(suggestionKey(s))) result.push(s);
      if (result.length > 256) learningFail("CAPACITY");
    };
    for (const target of current) {
      const row = rows.find(r => targetKey(r.target) === targetKey(target));
      if (!row) {
        const changed = rows.some(r => r.target.scope === target.scope && r.target.workspace === target.workspace && r.target.id === target.id);
        add({ target, kind: "maintenance", reason: changed ? "changed" : "no_observation", other: null });
      } else {
        const age = time - Date.parse(row.lastIncludedAt);
        if (age >= 90 * DAY) add({ target, kind: "maintenance", reason: "stale", other: null });
        if (age >= 180 * DAY && row.count <= 2) add({ target, kind: "archive", reason: "stale", other: null });
      }
    }
    for (let i = 0; i < current.length; i++) for (let j = i + 1; j < current.length; j++) {
      const a = current[i]!; const b = current[j]!;
      if (a.scope === b.scope && a.workspace === b.workspace && a.digest === b.digest) add({ target: a, kind: "merge", reason: "duplicate", other: b });
    }
    return result;
  }
  function freshControl(old: LearningControl | null, enabled: boolean): LearningControl {
    return { version: 1, revision: randomUUID(), enabled, epoch: randomUUID(), workspaceSalt: old?.workspaceSalt ?? randomBytes(32).toString("hex") };
  }
  async function runRequest(request: SkillLearningRequest, signal?: AbortSignal, beforeCommit?: () => Promise<void>): Promise<SkillLearningResult> {
    const mutation = request.action !== "status" && request.action !== "usage" && request.action !== "suggestions";
    let held = false;
    let checkingWithdrawal = false;
    let verifiedWithdrawal = false;
    let admittedInhibition = inhibitionVersion;
    try {
      check(signal);
      if (mutation) {
        if (request.action === "disable" || request.action === "reset") {
          livePin(request.expected);
          // Pause evidence while validating, but never retain a veto for a stale preview.
          checkingWithdrawals++; checkingWithdrawal = true;
        } else if (mutating) learningFail("BUSY");
        if (!mutating) { mutating = true; held = true; }
      }
      await canonicalWorkspace();
      const view = await storage.read();
      if (request.action === "status") {
        // An unreadable inventory must not prevent withdrawing profile consent.
        // A pin without an inventory hash is never valid for inventory-bound writes.
        const preview = await inventory().catch(() => null); check(signal);
        return { ok: true, action: "status", status: status(view, preview) };
      }
      const revoking = request.action === "disable";
      const items = revoking ? [] : await inventory(); check(signal);
      if (request.action === "usage") return { ok: true, action: "usage", status: status(view, items), entries: await usage(view, items) };
      if (request.action === "suggestions") return { ok: true, action: "suggestions", status: status(view, items), entries: await suggestions(view, items) };
      if (!("expected" in request)) return learningFail("INVALID_REQUEST");
      // A competing local mutation won't enter our storage transaction. Validate
      // its withdrawal against the disk *after* any asynchronous inventory read.
      const reviewed = checkingWithdrawal && !held ? await storage.read() : view;
      check(signal); confirm(request.expected, reviewed, revoking ? null : items);
      if (checkingWithdrawal) {
        verifiedWithdrawal = true; admittedInhibition = ++inhibitionVersion;
        if (!held) learningFail("BUSY");
      }
      // Consent checks precede any creating helper, even for an absent profile.
      if (request.action === "enable" || "suggestion" in request) healthy(view);
      if (request.action === "disable" && !view.control && view.leaves.control.state !== "absent") learningFail(stateError(view.leaves.control.state));
      if ("suggestion" in request && view.state !== "ready") learningFail("CONFLICT");
      if (request.action === "archive" && !options.archiveUserSkill) learningFail("UNAVAILABLE");
      const inventoryPin = inventoryHash(items);
      const finalCheck = () => {
        check(signal);
        if (request.action === "enable" && admittedInhibition !== inhibitionVersion) learningFail("DISABLED");
        livePin(request.expected);
      };
      const guard = async () => {
        check(signal); await beforeCommit?.(); check(signal);
        await canonicalWorkspace();
        if (!revoking && inventoryHash(await inventory()) !== inventoryPin) learningFail("CONFLICT");
        finalCheck();
      };
      const beforePublish = () => {
        finalCheck();
        // Past this point a partial withdrawal may already be durable.
        if (verifiedWithdrawal) inhibited = true;
      };
      check(signal);
      await storage.transaction(view, async initial => {
        let current = initial;
        const write = async (key: "control" | "evidence", value: Parameters<SkillLearningStorage["write"]>[1]) => {
          await storage.write(key, value, current, guard, beforePublish); current = await storage.read();
        };
        if (request.action === "enable") {
          const control = freshControl(current.control, true);
          if (current.state === "absent") await write("evidence", emptyLearningEvidence(control));
          await write("control", control);
        } else if (request.action === "disable") {
          // Off is written first, regardless of evidence corruption or absence.
          const control = freshControl(current.control, false);
          await write("control", control);
          if (current.leaves.evidence.state === "absent" && current.leaves.legacy.state === "absent") await write("evidence", emptyLearningEvidence(control));
        } else if (request.action === "reset") {
          const recoverControl = current.leaves.control.state !== "absent" && !current.control;
          const count = Number(recoverControl) + Number(current.leaves.evidence.state !== "absent") + Number(current.leaves.legacy.state !== "absent");
          await storage.recoveryCapacity(count);
          // Invalid control is already effectively off; preserve its entry before replacing it.
          if (recoverControl) { await guard(); await storage.quarantine("control", current, beforePublish); current = await storage.read(); }
          const control = freshControl(current.control, false);
          await write("control", control);
          for (const key of ["evidence", "legacy"] as const) if (current.leaves[key].state !== "absent") {
            await guard(); await storage.quarantine(key, current, beforePublish); current = await storage.read();
          }
          await write("evidence", emptyLearningEvidence(control));
        } else if ("suggestion" in request) {
          const available = await suggestions(current, items);
          if (!available.some(s => suggestionKey(s) === suggestionKey(request.suggestion))) learningFail("CONFLICT");
          if (request.action === "archive") {
            const target = request.suggestion.target;
            await guard();
            await options.archiveUserSkill!(target.id, target.digest, async () => {
              await guard();
              confirm(request.expected, await storage.read(), items);
            }, finalCheck);
            return;
          }
          const evidence = retainedEvidence(current.evidence!, now());
          if (evidence.dismissals.length >= 256) learningFail("CAPACITY");
          const time = now(); evidence.dismissals.push({ suggestion: request.suggestion, dismissedAt: new Date(time).toISOString(), expiresAt: new Date(time + 180 * DAY).toISOString() });
          evidence.revision = randomUUID(); await write("evidence", evidence);
        }
      });
      pins.clear(); if (request.action === "enable" && admittedInhibition === inhibitionVersion) inhibited = false;
      const after = await storage.read(); const updated = revoking ? await inventory().catch(() => null) : await inventory(); check(signal);
      const resultStatus = status(after, updated);
      if (request.action === "enable" && !resultStatus.enabled) learningFail(after.state === "ready" ? "DISABLED" : stateError(after.state));
      if (("suggestion" in request || request.action === "reset") && after.state !== "ready") learningFail(stateError(after.state));
      if (request.action === "disable" || request.action === "reset") {
        // The durable epoch now rejects all old receipts. Keep a local veto only
        // for an outstanding/failed opt-out, not against future profile consent.
        if (after.control?.enabled !== false) learningFail("CONFLICT");
        if (admittedInhibition === inhibitionVersion) inhibited = false;
      }
      return "suggestion" in request
        ? { ok: true, action: request.action, expected: request.expected, suggestion: request.suggestion, status: resultStatus }
        : { ok: true, action: request.action, expected: request.expected, status: resultStatus };
    } catch (error) {
      let code = errorCode(error);
      if (verifiedWithdrawal && error instanceof StoreMutationBusyError && "expected" in request) {
        // A writer can publish a changed ledger before releasing the lock. Only
        // a still-current withdrawal may turn contention into a local veto.
        try { confirm(request.expected, await storage.read(), null); }
        catch (reviewError) { code = errorCode(reviewError); }
      }
      // A rejected stale preview never creates a lasting veto. Other verified
      // withdrawal failures (including lock contention) still fail closed.
      if (verifiedWithdrawal && code !== "CONFLICT") inhibited = true;
      return { ok: false, action: request.action, code };
    }
    finally { if (checkingWithdrawal) checkingWithdrawals--; if (held) mutating = false; }
  }
  function request(input: unknown, signal?: AbortSignal, beforeCommit?: () => Promise<void>): Promise<SkillLearningResult> {
    const admitted = validateSkillLearningRequest(input);
    return track(runRequest(admitted, signal, beforeCommit).then(result => validateSkillLearningResult(result, admitted)));
  }
  async function admit(signal?: AbortSignal): Promise<SkillLearningRunAdmission | null> {
    check(signal); if (recordingPaused()) return null;
    const view = await storage.read(); check(signal);
    if (view.state !== "ready" || !view.control?.enabled || recordingPaused()) return null;
    const time = now(); const key = await workspace(view.control); check(signal);
    if (recordingPaused()) return null;
    for (const [id, issued] of admissions) if (time - issued > 30 * DAY) admissions.delete(id);
    if (admissions.size >= 128) learningFail("CAPACITY");
    const commitId = randomUUID(); const epoch = view.control.epoch;
    admissions.set(commitId, time);
    let issued = false;
    const capability = Object.freeze({ commitId, issueCommitted(included: readonly SkillLearningInventoryItem[]): object {
      check(signal);
      if (issued || !admissions.has(commitId)) learningFail("CONFLICT");
      if (!Array.isArray(included) || included.length > 128) learningFail("CAPACITY");
      const selected = targets(included, key).sort((a, b) => targetKey(a).localeCompare(targetKey(b), "en"));
      if (new Set(selected.map(targetKey)).size !== selected.length) learningFail("CONFLICT");
      const committed = now();
      for (const [id, at] of receiptTimes) if (committed - at > 30 * DAY) receiptTimes.delete(id);
      if (receiptTimes.size >= 1024) learningFail("CAPACITY");
      issued = true; admissions.delete(commitId); receiptTimes.set(commitId, committed);
      const receipt = Object.freeze(Object.create(null) as object);
      receipts.set(receipt, { commitId, committedAt: new Date(committed).toISOString(), epoch, workspace: key, roots: rootsKey(view), targets: selected });
      return receipt;
    }, dispose() { admissions.delete(commitId); } });
    admissionContexts.set(capability, { view, key, expiresAt: time + 30 * DAY });
    return capability;
  }
  function loss(code: SkillLearningErrorCode, count: number): SkillLearningRecordResult {
    dropped = Math.min(1_000_000, dropped + count); lastError = code;
    return { status: "dropped", code, accepted: 0, dropped: count };
  }
  async function record(input: unknown, signal?: AbortSignal): Promise<SkillLearningRecordResult> {
    const receipt = input !== null && typeof input === "object" ? receipts.get(input) : undefined;
    let held = false;
    try {
      check(signal); if (!receipt) return loss("INVALID_REQUEST", 1);
      if (recordingPaused()) return loss("DISABLED", receipt.targets.length);
      if (!receipt.targets.length) return { status: "skipped", code: null, accepted: 0, dropped: 0 };
      if (mutating) return loss("BUSY", receipt.targets.length);
      mutating = true; held = true;
      const view = await storage.read();
      const guard = async () => {
        check(signal); if (recordingPaused()) learningFail("DISABLED");
        const current = await storage.read();
        if (rootsKey(current) !== receipt.roots) learningFail("STALE_SESSION");
        if (!current.control?.enabled || current.control.epoch !== receipt.epoch) learningFail("DISABLED");
        if (current.state !== "ready") learningFail(stateError(current.state));
        if (await workspace(current.control) !== receipt.workspace) learningFail("STALE_SESSION");
        const time = now(); const committed = Date.parse(receipt.committedAt);
        if (time < committed || time - committed > 30 * DAY || (current.evidence!.lastCommittedAt !== null && time < Date.parse(current.evidence!.lastCommittedAt))) learningFail("CLOCK_ANOMALY");
        check(signal);
      };
      await guard();
      return await storage.transaction(view, async current => {
        await guard(); const evidence = retainedEvidence(current.evidence!, now());
        const prior = evidence.observations.filter(o => o.commitId === receipt.commitId);
        const duplicate = evidence.dedupe.find(d => d.commitId === receipt.commitId);
        if (prior.length || duplicate) {
          if (prior.length !== receipt.targets.length || prior.some(o => o.committedAt !== receipt.committedAt)
            || JSON.stringify(prior.map(o => targetKey(o.target)).sort()) !== JSON.stringify(receipt.targets.map(targetKey).sort())
            || (duplicate && duplicate.committedAt !== receipt.committedAt)) learningFail("CONFLICT");
          return { status: "duplicate", code: null, accepted: 0, dropped: 0 };
        }
        if (evidence.observations.length + receipt.targets.length > 4096 || evidence.dedupe.length >= 1024
          || new Set([...evidence.observations.map(o => targetKey(o.target)), ...receipt.targets.map(targetKey)]).size > 256) learningFail("CAPACITY");
        for (const target of receipt.targets) evidence.observations.push({ commitId: receipt.commitId, committedAt: receipt.committedAt, target });
        evidence.dedupe.push({ commitId: receipt.commitId, committedAt: receipt.committedAt });
        evidence.lastCommittedAt = !evidence.lastCommittedAt || evidence.lastCommittedAt < receipt.committedAt ? receipt.committedAt : evidence.lastCommittedAt;
        evidence.revision = randomUUID();
        await storage.write("evidence", evidence, current, guard, () => { check(signal); if (recordingPaused()) learningFail("DISABLED"); });
        pins.clear(); return { status: "recorded", code: null, accepted: receipt.targets.length, dropped: 0 };
      });
    } catch (error) { return loss(errorCode(error), receipt?.targets.length ?? 1); }
    finally { if (held) mutating = false; }
  }
  const commitBridge = createSkillLearningCommitBridge({ storage, signal: closing.signal, now, workspace: canonicalWorkspace,
    async admit() { const capability = await admit(closing.signal); return capability ? { capability, ...admissionContexts.get(capability)! } : null; },
    loss(error, cancelled) { return loss(cancelled ? "CANCELLED" : errorCode(error), 1); },
    async record(view, metadata, signal) {
      const receipt = Object.freeze(Object.create(null) as object);
      receipts.set(receipt, { commitId: metadata.commitId, committedAt: metadata.committedAt, epoch: metadata.epoch,
        workspace: metadata.workspaceKey, roots: rootsKey(view), targets: targets(metadata.targets, metadata.workspaceKey) });
      return record(receipt, signal);
    },
  });
  return {
    request,
    invalidateReviewPins: () => pins.clear(),
    runSession: (input: SkillLearningSessionRun) => track(commitBridge.runSession(input)),
    retrySession: (store: SessionStore, id: string, signal?: AbortSignal) => track(commitBridge.retrySession(store, id, signal)),
    admitRun: (signal?: AbortSignal) => track(admit(signal)),
    recordCommitted: (receipt: unknown, signal?: AbortSignal) => track(record(receipt, signal)),
    async close(): Promise<void> {
      closed = true; inhibited = true; pins.clear(); admissions.clear(); receiptTimes.clear();
      closing.abort();
      await Promise.allSettled([...owned]);
      await commitBridge.close();
    },
  };
}
