import { createSessionSnapshotService, type SessionSnapshotServiceOptions } from "../session-snapshot-service.js";
import { SessionSnapshotContractError, type SessionSnapshotSelection } from "../session-snapshot-contracts.js";

/** Main-process bindings, never deserialized from a Desktop command. */
export type DesktopSnapshotAuthority = {
  identity(): object | undefined;
  /** Checks the actual bridge reservation, attachment and runtime status around its awaits. */
  guard(signal?: AbortSignal): Promise<void>;
  current(): boolean;
};
export type DesktopSnapshotPolicy = { defaults: SessionSnapshotSelection; allowed: SessionSnapshotSelection[] };
export type DesktopSnapshotHost = ReturnType<typeof createDesktopSnapshotHost>;

/** One profile/workspace owner; each bridge receives its own bounded pin cache.
 * Policy reads are credential-free, local and must not initialize missing directories. */
export function createDesktopSnapshotHost(options: Pick<SessionSnapshotServiceOptions, "store" | "workspace" | "profileDirectory" | "publication"> & {
  readPolicy(signal?: AbortSignal): Promise<DesktopSnapshotPolicy>;
}) {
  let closed = false; let policyStamp: string | undefined; let policyEpoch = {};
  const services = new Set<ReturnType<typeof createSessionSnapshotService>>();
  const invalidate = () => { policyEpoch = {}; for (const service of services) service.invalidate(); };
  return {
    invalidate,
    /** Read-only profile/workspace lifetime; no inspection, pin or admission. */
    readIdentity(): object | undefined { return closed ? undefined : policyEpoch; },
    close(): void { closed = true; invalidate(); for (const service of services) service.close(); services.clear(); },
    create(authority: DesktopSnapshotAuthority) {
      if (closed) throw new SessionSnapshotContractError("CLOSED");
      let bridgeIdentity: object | undefined; let observedPolicy = policyEpoch; let identity = {};
      const service = createSessionSnapshotService({ ...options,
        identity: () => {
          const current = authority.identity();
          if (closed || !current) return undefined;
          if (current !== bridgeIdentity || observedPolicy !== policyEpoch) { bridgeIdentity = current; observedPolicy = policyEpoch; identity = {}; }
          return identity;
        },
        resolveSelection: async (requested, signal) => {
          await authority.guard(signal);
          const policy = await options.readPolicy(signal);
          // A policy revision revokes every outstanding pin, including pending inspections.
          const stamp = JSON.stringify(policy);
          if (policyStamp !== undefined && stamp !== policyStamp) invalidate();
          policyStamp = stamp;
          await authority.guard(signal);
          if (closed) throw new SessionSnapshotContractError("CLOSED");
          const selected = requested ?? policy.defaults;
          return policy.allowed.some(entry => entry.provider === selected.provider && entry.model === selected.model) ? { ...selected } : null;
        },
        admit: async signal => {
          await authority.guard(signal);
          return { current: () => !closed && authority.current(), release() { /* The bridge owns and releases the entire operation reservation. */ } };
        },
      });
      services.add(service);
      return Object.freeze({ execute: service.execute, invalidate: service.invalidate,
        close(): void { service.close(); services.delete(service); },
      });
    },
  };
}
