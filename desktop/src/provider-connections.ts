import { useEffect } from "react";
import { atom } from "nanostores";
import { presentation } from "./presentation.js";

export interface ProviderConnection { id: string; label: string; kind: "account" | "api-key" | "local"; connected: boolean; loginPending?: boolean }
export interface ProviderConnections { revision: string; providers: ProviderConnection[]; localEndpoint: string }
export const connectionSnapshot = atom<ProviderConnections | null>(null);
export const connectionStatus = atom<"idle" | "loading" | "ready" | "unavailable">("idle");
let generation = 0;

export function parseConnections(value: unknown): ProviderConnections {
  if (!value || typeof value !== "object") throw new Error("Invalid provider connections");
  const result = value as ProviderConnections;
  if (!/^[a-f0-9]{64}$/.test(result.revision) || !Array.isArray(result.providers) || result.providers.length > 128
    || typeof result.localEndpoint !== "string" || result.localEndpoint.length > 2048 || /[\x00-\x20\x7f]/.test(result.localEndpoint)) throw new Error("Invalid provider connections");
  const seen = new Set<string>();
  const providers = result.providers.map((provider) => {
    if (!provider || typeof provider !== "object" || typeof provider.id !== "string" || !/^[a-z][a-z0-9-]{0,63}$/.test(provider.id)
      || seen.has(provider.id) || typeof provider.label !== "string" || !/^[\x20-\x7e]{1,120}$/.test(provider.label)
      || !["account", "api-key", "local"].includes(provider.kind) || typeof provider.connected !== "boolean"
      || (provider.loginPending !== undefined && typeof provider.loginPending !== "boolean")) throw new Error("Invalid provider connections");
    seen.add(provider.id);
    return { id: provider.id, label: provider.label, kind: provider.kind, connected: provider.connected,
      ...(provider.kind === "account" && provider.loginPending !== undefined ? { loginPending: provider.loginPending } : {}) };
  });
  if (result.localEndpoint) {
    const url = new URL(result.localEndpoint);
    if (!["http:", "https:"].includes(url.protocol) || url.username || url.password || url.search || url.hash) throw new Error("Invalid provider endpoint");
  }
  return { revision: result.revision, providers, localEndpoint: result.localEndpoint };
}
export function invalidateConnections() {
  generation++; connectionSnapshot.set(null); connectionStatus.set("idle");
}
export async function loadConnections() {
  if (presentation.activity.get().stopped || presentation.activity.get().busy) return;
  const token = ++generation;
  connectionStatus.set("loading");
  try {
    let reply = await window.dragons.request({ type: "provider_connections" });
    // Startup's controller/status reads may own the host briefly. Retry only BUSY,
    // bounded and revoked by the same generation as the original read.
    for (let attempt = 0; !reply.ok && reply.error?.code === "BUSY" && attempt < 3; attempt++) {
      await new Promise((resolve) => setTimeout(resolve, 150 * (attempt + 1)));
      if (token !== generation || presentation.activity.get().stopped) return;
      if (presentation.activity.get().busy) { connectionStatus.set("idle"); return; }
      reply = await window.dragons.request({ type: "provider_connections" });
    }
    if (token !== generation || presentation.activity.get().stopped) return;
    // A run may have acquired admission while this metadata read was in flight.
    // Do not publish a snapshot whose model refresh would be suppressed by busy;
    // the activity listener retries once admission is released.
    if (presentation.activity.get().busy) { connectionStatus.set("idle"); return; }
    if (!reply.ok) throw new Error("Unavailable connections");
    const snapshot = parseConnections(reply.value);
    const changed = JSON.stringify(snapshot) !== JSON.stringify(connectionSnapshot.get());
    connectionSnapshot.set(changed ? snapshot : connectionSnapshot.get()); connectionStatus.set("ready");
    if (changed) window.dispatchEvent(new CustomEvent("dragons:connections-updated", { detail: snapshot }));
  } catch {
    if (token === generation && !presentation.activity.get().stopped) {
      if (presentation.activity.get().busy) { connectionStatus.set("idle"); return; }
      connectionSnapshot.set(null); connectionStatus.set("unavailable");
      window.dispatchEvent(new CustomEvent("dragons:connections-updated", { detail: null }));
    }
  }
}
/** Credentials remain host-owned; this projection only controls presentation choices. */
export function ProviderConnectionEffects() {
  useEffect(() => {
    // Device login can outlive the composer command without opening Settings.
    // Retain the pending observation across transient read failures, but never
    // across an explicit account invalidation, disconnect or effect teardown.
    let loginPending = connectionSnapshot.get()?.providers.some((provider) => provider.loginPending === true) === true;
    const unsubscribeSnapshot = connectionSnapshot.listen((snapshot) => {
      if (snapshot) loginPending = snapshot.providers.some((provider) => provider.loginPending === true);
    });
    const timer = window.setInterval(() => {
      const state = presentation.activity.get();
      if (loginPending && !state.busy && !state.stopped && connectionStatus.get() !== "loading") void loadConnections();
    }, 2500);
    void loadConnections();
    const invalidate = () => { loginPending = false; invalidateConnections(); };
    const refresh = () => { void loadConnections(); };
    let wasBusy = presentation.activity.get().busy;
    const unsubscribe = presentation.activity.listen((state) => {
      if (state.stopped) invalidate();
      else if (wasBusy && !state.busy && connectionStatus.get() === "idle") void loadConnections();
      wasBusy = state.busy;
    });
    window.addEventListener("dragons:account-changed", invalidate);
    window.addEventListener("dragons:connections-changed", refresh);
    // Defaults/appearance saves share the config revision with endpoint changes.
    window.addEventListener("dragons:defaults-saved", refresh);
    return () => {
      window.clearInterval(timer); unsubscribeSnapshot(); unsubscribe(); invalidateConnections();
      window.removeEventListener("dragons:account-changed", invalidate);
      window.removeEventListener("dragons:connections-changed", refresh);
      window.removeEventListener("dragons:defaults-saved", refresh);
    };
  }, []);
  return null;
}
