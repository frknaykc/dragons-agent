import { isCatalogueModelId, modelCatalogueChoices } from "../provider/model-catalogue.js";
import { REASONING_LEVELS, reasoningLevels, type ReasoningLevel } from "../provider/reasoning.js";
import type { ProviderRegistry } from "../provider/registry.js";

/** Display metadata only. No account identity, endpoint, credential or opaque auth scope. */
export type DesktopModelCatalogue = {
  provider: string;
  source: "live" | "cache" | "stale" | "catalogue";
  models: { id: string; label: string; reasoningLevels: string[] }[];
};

export async function readDesktopModels(providers: ProviderRegistry, providerId: string, signal: AbortSignal, refresh = false): Promise<DesktopModelCatalogue> {
  signal.throwIfAborted();
  const provider = providers.get(providerId);
  if (!provider.discoverModels) return { provider: providerId, source: "catalogue", models: modelCatalogueChoices(provider).map(({ value }) => ({
    id: value, label: value, reasoningLevels: [...reasoningLevels(provider.reasoningModels, value)],
  })) };
  // Bound even injected/non-cooperative adapters. The adapter still owns auth scope and cache.
  const bounded = AbortSignal.any([signal, AbortSignal.timeout(15_000)]);
  let aborted: (() => void) | undefined;
  try {
    const interrupted = new Promise<never>((_, reject) => {
      aborted = () => reject(new Error("Model discovery cancelled or timed out."));
      bounded.addEventListener("abort", aborted, { once: true });
      if (bounded.aborted) aborted();
    });
    const snapshot = await Promise.race([provider.discoverModels({ signal: bounded, refresh }), interrupted]);
    bounded.throwIfAborted();
    if (!["live", "cache", "stale"].includes(snapshot.source) || !Array.isArray(snapshot.models) || snapshot.models.length > 512) throw new Error("Invalid model catalogue.");
    const seen = new Set<string>();
    const models: DesktopModelCatalogue["models"] = [];
    for (const model of snapshot.models) {
      if (!model || !isCatalogueModelId(model.id) || seen.has(model.id) || typeof model.visible !== "boolean"
        || typeof model.label !== "string" || !/^[\x20-\x7e]{1,256}$/.test(model.label)
        || !Array.isArray(model.reasoning) || model.reasoning.length > REASONING_LEVELS.length
        || !model.reasoning.every((level: unknown) => typeof level === "string" && REASONING_LEVELS.includes(level as ReasoningLevel))) throw new Error("Invalid model catalogue.");
      seen.add(model.id);
      if (model.visible) models.push({ id: model.id, label: model.label, reasoningLevels: snapshot.source === "stale" ? [] : [...new Set<string>(model.reasoning)] });
    }
    return { provider: providerId, source: snapshot.source, models };
  } finally {
    if (aborted) bounded.removeEventListener("abort", aborted);
  }
}
