import { isAbsolute } from "node:path";
import { parseDragonsConfig, readDragonsConfigSnapshot, updateDragonsConfig, type DragonsConfigSnapshot } from "../config.js";
import type { ProviderRegistry } from "../provider/registry.js";

export type DesktopProviderConnectionsSnapshot = {
  revision: string;
  providers: { id: string; label: string; kind: "account" | "api-key" | "local"; connected: boolean; loginPending?: boolean }[];
  localEndpoint: string;
};
export type DesktopProviderConnections = {
  read(): Promise<DesktopProviderConnectionsSnapshot>;
  save(revision: string, endpoint: string): Promise<DesktopProviderConnectionsSnapshot>;
  close(): Promise<void>;
};

/** Credential/config presence only. No discovery, refresh, quota or server health requests. */
export function createDesktopProviderConnections(options: {
  configPath: string;
  providers: ProviderRegistry;
  /** Trusted credential resolver; only its boolean result can leave this service. */
  connected(provider: string): Promise<boolean>;
  /** Local attempt lifecycle, separate from any previously stored credential. */
  loginPending?(provider: string): boolean;
  /** Publish only a committed, validated endpoint to factories for future models. */
  endpointChanged(endpoint: string | undefined): void;
}): DesktopProviderConnections {
  if (!isAbsolute(options.configPath)) throw new Error("Invalid provider connections scope.");
  const ids = options.providers.ids();
  let closed = false;
  let closing: Promise<void> | undefined;
  const pending = new Set<Promise<unknown>>();
  const assertOpen = () => { if (closed) throw new Error("Provider connections are closed."); };
  const track = <T>(operation: () => Promise<T>): Promise<T> => {
    const task = Promise.resolve().then(() => { assertOpen(); return operation(); });
    pending.add(task);
    void task.finally(() => pending.delete(task)).catch(() => {});
    return task;
  };
  const snapshot = async ({ config, revision }: DragonsConfigSnapshot): Promise<DesktopProviderConnectionsSnapshot> => {
    const providers: DesktopProviderConnectionsSnapshot["providers"] = [];
    for (const id of ids) {
      assertOpen();
      const provider = options.providers.get(id);
      if (id !== "local" && provider.credentialRequirement !== "api-key" && provider.credentialRequirement !== "oauth") continue;
      let connected = id === "local" && config.localEndpoint !== undefined;
      if (id !== "local") {
        try { connected = (await options.connected(id)) === true; }
        catch { connected = false; } // Storage failures are not public provider errors or environment fallback.
      }
      assertOpen();
      providers.push({ id, label: provider.label, kind: id === "local" ? "local" : provider.credentialRequirement === "oauth" ? "account" : "api-key", connected,
        ...(provider.credentialRequirement === "oauth" ? { loginPending: options.loginPending?.(id) === true } : {}) });
    }
    return { revision, providers, localEndpoint: config.localEndpoint ?? "" };
  };
  return {
    read: () => track(async () => snapshot(await readDragonsConfigSnapshot(options.configPath, ids))),
    save: (revision, endpoint) => track(async () => {
      if (typeof revision !== "string" || !/^[a-f0-9]{64}$/.test(revision) || typeof endpoint !== "string") throw new Error("Invalid endpoint settings.");
      // Reuse the config boundary; empty is an explicit disconnect, not an implicit default.
      const normalized = endpoint === "" ? undefined : parseDragonsConfig({ localEndpoint: endpoint }, ids).localEndpoint;
      const saved = await updateDragonsConfig(options.configPath, ids, (current, currentRevision) => {
        assertOpen();
        if (currentRevision !== revision) throw new Error("Provider settings revision is stale.");
        const next = { ...current };
        if (normalized === undefined) delete next.localEndpoint;
        else next.localEndpoint = normalized;
        return next;
      }, assertOpen);
      assertOpen();
      options.endpointChanged(saved.config.localEndpoint);
      return snapshot(saved);
    }),
    close: () => {
      closed = true;
      return closing ??= Promise.allSettled([...pending]).then(() => {});
    },
  };
}
