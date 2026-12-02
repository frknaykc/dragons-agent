import { SkillHub, SkillHubLookupError, SkillHubSourceChangedError } from "./skill-hub.js";
import { StoreMutationBusyError } from "./store-mutation-lock.js";
import { SkillHubContractError, validateSkillHubRequest, validateSkillHubResult, type SkillHubErrorCode, type SkillHubResult } from "./extension-management-contracts.js";

export const skillHubFailure = (code: SkillHubErrorCode): SkillHubResult => ({ ok: false, error: { code } });
export const skillHubMessages: Readonly<Record<SkillHubErrorCode, string>> = {
  INVALID_MESSAGE: "Invalid Skills Hub command.", UNSUPPORTED_SOURCE: "Only the bundled source is supported.",
  UNSUPPORTED_SCOPE: "Skills Hub supports USER installation only.", NOT_FOUND: "Bundled skill version not found.",
  CONFLICT: "Skill revision changed; inspect it again.", BUSY: "Skills Hub is busy; retry after the current operation.",
  NO_SESSION: "Attach a saved session first.", STALE_SESSION: "The session is no longer attached.", CLOSED: "Skills Hub is closed.",
  MODIFIED_INSTALLATION: "Local skill files differ; preserve and review them before managing this installation.",
  CORRUPT_INSTALLATION: "The installed skill cannot be safely managed.", SOURCE_CHANGED: "Source bytes differ from the pinned catalog.",
  UNAVAILABLE: "Skills Hub storage or source is unavailable.", CONFIRMATION_REQUIRED: "Explicit confirmation and exact revision pins are required.",
  CANCELLED: "Skills Hub action cancelled before commit.",
};

/** A profile-owned local service, not a model tool. No activation or provider access. */
export function createExtensionManagementService(skillsDirectory: string) {
  const hub = new SkillHub(skillsDirectory);
  const lifetime = new AbortController();
  let closed = false;
  let active: Promise<SkillHubResult> | undefined;
  async function run(input: unknown, signal?: AbortSignal, beforeCommit?: () => Promise<void>): Promise<SkillHubResult> {
    try {
      const request = validateSkillHubRequest(input);
      return validateSkillHubResult(await hub.request(request, signal ? AbortSignal.any([signal, lifetime.signal]) : lifetime.signal, beforeCommit), request);
    } catch (error) {
      const code: SkillHubErrorCode = error instanceof SkillHubContractError ? error.code
        : error instanceof StoreMutationBusyError ? "BUSY"
        : error instanceof SkillHubLookupError ? "NOT_FOUND"
        : error instanceof SkillHubSourceChangedError ? "SOURCE_CHANGED" : "UNAVAILABLE";
      return skillHubFailure(code);
    }
  }
  return {
    request(input: unknown, signal?: AbortSignal, beforeCommit?: () => Promise<void>): Promise<SkillHubResult> {
      if (closed || active) return Promise.resolve(skillHubFailure(closed ? "CLOSED" : "BUSY"));
      const pending = run(input, signal, beforeCommit);
      active = pending;
      void pending.finally(() => { if (active === pending) active = undefined; });
      return pending;
    },
    async close(): Promise<void> { closed = true; lifetime.abort(); await active; },
  };
}
export type ExtensionManagementService = ReturnType<typeof createExtensionManagementService>;
