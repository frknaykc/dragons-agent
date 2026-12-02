import { join } from "node:path";
import type { AgentTool } from "./tools.js";
import { MAX_CATALOG_TOOLS } from "./tool-catalog.js";
import { ReviewedPluginCatalog, type ReviewedPluginSnapshot } from "./plugin-catalog.js";
import { StoreMutationBusyError } from "./store-mutation-lock.js";
import { PluginManagementContractError, type PluginManagementErrorCode, type PluginManagementResult } from "./plugin-management-contracts.js";

export const pluginManagementFailure = (code: PluginManagementErrorCode): PluginManagementResult => ({ ok: false, error: { code } });
export const pluginManagementMessages: Readonly<Record<PluginManagementErrorCode, string>> = {
  INVALID_MESSAGE: "Invalid plugin command.", UNSUPPORTED_SOURCE: "Only bundled plugins are supported.",
  UNSUPPORTED_SCOPE: "Plugins are managed in the active profile only.", NOT_FOUND: "Reviewed plugin version not found.",
  CONFIRMATION_REQUIRED: "Explicit confirmation and exact revision pins are required.",
  CONFLICT: "Plugin state changed; inspect it again.", MODIFIED_INSTALLATION: "Preserve and review local plugin changes before managing this installation.",
  CORRUPT_INSTALLATION: "Installed plugin metadata cannot be safely managed.", SOURCE_CHANGED: "Bundled plugin differs from its reviewed digest.",
  CORRUPT_ENABLEMENT: "Plugin enablement is corrupt; it was not reset.", FACTORY_UNAVAILABLE: "No reviewed host factory is available.",
  UNAVAILABLE: "Plugin state is unavailable. An interrupted mutation may have revoked enablement; inspect again.",
  BUSY: "Plugin management is busy.", NO_SESSION: "Attach a saved session first.", STALE_SESSION: "The session is no longer attached.",
  CLOSED: "Plugin management is closed.", CANCELLED: "Plugin action cancelled before commit.",
};
function errorCode(error: unknown): PluginManagementErrorCode {
  return error instanceof PluginManagementContractError ? error.code : error instanceof StoreMutationBusyError ? "BUSY" : "UNAVAILABLE";
}
export type PluginSnapshotResult = Readonly<{ ok: true; snapshot: ReviewedPluginSnapshot } | { ok: false; error: { code: PluginManagementErrorCode } }>;

/** Validate the complete top-level composition, not just names within the plugin registry. */
export function mergeProfilePluginTools(base: readonly AgentTool[], plugins: readonly AgentTool[]): AgentTool[] {
  const tools = [...base, ...plugins];
  if (tools.length > MAX_CATALOG_TOOLS) throw new Error("Tool catalog exceeds tool count limit.");
  if (new Set(tools.map((tool) => tool.name)).size !== tools.length) throw new Error("Plugin tool name conflicts with an existing tool.");
  return tools;
}

/** Host-only profile service. Requests cannot choose paths, factories, profiles or active runs.
 * Snapshot admission is separate from renderer DTOs and must be invoked once per future run.
 */
export function createPluginManagementService(profileDirectory: string) {
  const catalog = new ReviewedPluginCatalog(join(profileDirectory, "plugins"));
  const lifetime = new AbortController();
  let closed = false;
  let active: Promise<unknown> | undefined;
  const combined = (signal?: AbortSignal): AbortSignal => signal ? AbortSignal.any([signal, lifetime.signal]) : lifetime.signal;
  function admit<T>(run: () => Promise<T>, fail: (code: PluginManagementErrorCode) => T): Promise<T> {
    if (closed || active) return Promise.resolve(fail(closed ? "CLOSED" : "BUSY"));
    const pending = run().catch((error: unknown) => fail(errorCode(error)));
    active = pending;
    void pending.finally(() => { if (active === pending) active = undefined; });
    return pending;
  }
  return {
    /** Trusted foreground composition only. Reservation spans snapshot through run cleanup.
     * Do not inject into children, unattended jobs or remote runtime hosts.
     */
    async run<T>(compose: (tools: readonly AgentTool[], signal: AbortSignal) => Promise<T>, signal?: AbortSignal): Promise<T> {
      if (closed || active) throw new PluginManagementContractError(closed ? "CLOSED" : "BUSY");
      const runSignal = combined(signal);
      const pending = Promise.resolve().then(async () => {
        const snapshot = await catalog.snapshot(runSignal).catch((error: unknown) => { throw new PluginManagementContractError(errorCode(error)); });
        runSignal.throwIfAborted();
        return compose(snapshot.tools, runSignal);
      });
      active = pending;
      try { return await pending; } finally { if (active === pending) active = undefined; }
    },
    request(input: unknown, signal?: AbortSignal, beforeCommit?: () => Promise<void>): Promise<PluginManagementResult> {
      return admit(() => catalog.request(input, combined(signal), beforeCommit), pluginManagementFailure);
    },
    snapshot(signal?: AbortSignal, beforeCompose?: () => Promise<void>): Promise<PluginSnapshotResult> {
      return admit<PluginSnapshotResult>(async () => ({ ok: true, snapshot: await catalog.snapshot(combined(signal), beforeCompose) }),
        (code) => ({ ok: false, error: { code } }));
    },
    async close(): Promise<void> { closed = true; lifetime.abort(); await active?.catch(() => {}); },
  };
}
export type PluginManagementService = ReturnType<typeof createPluginManagementService>;
