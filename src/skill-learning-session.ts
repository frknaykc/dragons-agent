import { isSafeSkillId, type SkillScope } from "./skills.js";

/**
 * Inert durable envelope. Parsing is NOT authentication or recording authority.
 * The host-only commit bridge verifies the finalized seal, built-in store ownership,
 * canonical workspace, profile salt and current enabled epoch. Drafts cannot replay.
 * There is deliberately no JSON-to-receipt API in this module.
 */
export type SkillLearningSessionCommit = {
  version: 1;
  phase: "draft" | "finalized";
  evidence: "committed_context_inclusion";
  commitId: string;
  sessionId: string;
  epoch: string;
  workspaceSaltId: string;
  workspaceKey: string;
  committedAt: string;
  targets: { scope: SkillScope; id: string; digest: string }[];
  seal: string;
};
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const hex = /^[a-f0-9]{64}$/;
function exact(value: unknown, keys: string[]): value is Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== null && prototype !== Object.prototype) return false;
  const ownKeys = Reflect.ownKeys(value);
  return ownKeys.length === keys.length && keys.every(key => {
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    return descriptor?.enumerable === true && "value" in descriptor;
  });
}
function boundedTargets(value: unknown): value is unknown[] {
  if (!Array.isArray(value) || Object.getPrototypeOf(value) !== Array.prototype
    || value.length === 0 || value.length > 128 || Reflect.ownKeys(value).length !== value.length + 1) return false;
  for (let index = 0; index < value.length; index++) {
    const descriptor = Object.getOwnPropertyDescriptor(value, String(index));
    if (!descriptor?.enumerable || !("value" in descriptor)) return false;
  }
  return true;
}
function token(value: unknown, pattern: RegExp, length: number): value is string {
  return typeof value === "string" && value.length === length && pattern.test(value);
}

/** Optional legacy-compatible schema, maximum 128 exact scoped revisions / 32 KiB. */
export function isSkillLearningSessionCommit(value: unknown, sessionId: string): value is SkillLearningSessionCommit {
  try { return validate(value, sessionId); } catch { return false; }
}

function validate(value: unknown, sessionId: string): value is SkillLearningSessionCommit {
  if (!exact(value, ["version", "phase", "evidence", "commitId", "sessionId", "epoch", "workspaceSaltId", "workspaceKey", "committedAt", "targets", "seal"])
    || value.version !== 1 || value.evidence !== "committed_context_inclusion"
    || (value.phase !== "draft" && value.phase !== "finalized")
    || !token(value.commitId, uuid, 36) || !token(value.sessionId, uuid, 36) || value.sessionId !== sessionId
    || !token(value.epoch, uuid, 36) || !token(value.workspaceSaltId, hex, 64) || !token(value.workspaceKey, hex, 64)
    || !token(value.seal, hex, 64) || typeof value.committedAt !== "string" || value.committedAt.length !== 24
    || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(value.committedAt)
    || !Number.isFinite(Date.parse(value.committedAt)) || new Date(value.committedAt).toISOString() !== value.committedAt
    || !boundedTargets(value.targets)) return false;
  const seen = new Set<string>();
  for (const target of value.targets) {
    if (!exact(target, ["scope", "id", "digest"]) || (target.scope !== "USER" && target.scope !== "PROJECT")
      || typeof target.id !== "string" || !isSafeSkillId(target.id) || !token(target.digest, hex, 64)) return false;
    const key = JSON.stringify([target.scope, target.id, target.digest]);
    if (seen.has(key)) return false;
    seen.add(key);
  }
  return Buffer.byteLength(JSON.stringify(value), "utf8") <= 32_768;
}
