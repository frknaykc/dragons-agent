import type { ReasoningLevel, ReasoningModels } from "./reasoning.js";

/** Credential-free, bounded metadata. Never an entitlement or quota guarantee. */
export type DiscoveredModel = Readonly<{
  id: string;
  label: string;
  visible: boolean;
  reasoning: readonly ReasoningLevel[];
}>;
export type ModelDiscoverySnapshot = Readonly<{
  models: readonly DiscoveredModel[];
  fetchedAt: string;
  source: "live" | "cache" | "stale";
  /** Opaque process-local auth scope, not an account name or a credential. */
  scope: string;
}>;
export type DiscoverModels = (options?: { signal?: AbortSignal; refresh?: boolean }) => Promise<ModelDiscoverySnapshot>;

export function discoveredReasoning(snapshot: ModelDiscoverySnapshot): ReasoningModels {
  return Object.fromEntries(snapshot.models.map((model) => [model.id, model.reasoning]));
}
