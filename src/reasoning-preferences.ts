import { updateDragonsConfig, type DragonsConfig } from "./config.js";
import type { ProviderRegistry } from "./provider/registry.js";

/** Host-only wiring: profile path never comes from a renderer or runtime request. */
export function configureProfileReasoning(providers: ProviderRegistry, config: DragonsConfig, configPath?: string): void {
  // Catalogue validation occurs against the actual host registry, before any request.
  providers.configureFallback(config.fallback ? { enabled: config.fallback.enabled, targets: config.fallback.targets } : undefined);
  let previous = structuredClone(config.reasoning ?? {});
  providers.configureReasoning(config.reasoning, async (preferences) => {
    // Merge only changed selections: this running registry does not own newer Desktop defaults.
    const changes = [...new Set([...Object.keys(previous), ...Object.keys(preferences)])].flatMap((provider) =>
      [...new Set([...Object.keys(previous[provider] ?? {}), ...Object.keys(preferences[provider] ?? {})])]
        .filter((model) => previous[provider]?.[model] !== preferences[provider]?.[model])
        .map((model) => ({ provider, model, next: preferences[provider]?.[model] })));
    await updateDragonsConfig(configPath, providers.ids(), (current) => {
      const reasoning = structuredClone(current.reasoning ?? {});
      for (const { provider, model, next } of changes) {
        const models = reasoning[provider] ??= {};
        if (next === undefined) delete models[model];
        else models[model] = next;
      }
      return { ...current, reasoning };
    });
    previous = structuredClone(preferences);
    config.reasoning = preferences;
  });
}
