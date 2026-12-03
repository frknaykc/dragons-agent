import { isAbsolute } from "node:path";
import { parseDesktopAppearance, readDragonsConfigSnapshot, updateDragonsConfig, type DesktopAppearance, type DragonsConfig, type DragonsConfigSnapshot } from "../config.js";
import { isSafeProfileName } from "../profiles.js";
import { isCatalogueModelId, modelCatalogueChoices } from "../provider/model-catalogue.js";
import { REASONING_LEVELS, reasoningLevels, type ReasoningLevel } from "../provider/reasoning.js";
import type { ProviderRegistry } from "../provider/registry.js";
import { readDesktopModels, type DesktopModelCatalogue } from "./model-catalogue.js";
import { parseSubagentModelSelection, type SubagentModelSelection } from "../subagent-model.js";

export const MAX_DESKTOP_SETTINGS_CHARACTERS = 16_384;
export const DEFAULT_DESKTOP_APPEARANCE: Readonly<DesktopAppearance> = Object.freeze({
  compactLayout: false, sidebarRight: false, hudMode: false, sidebarWidth: 240, inspectorWidth: 340,
});
export type DesktopFallback = {
  enabled: boolean;
  consent: "allow-context-sharing" | null;
  targets: { provider: string; model: string }[];
};
export type DesktopSubagent = SubagentModelSelection;
export type DesktopSettingsInput = {
  appearance: DesktopAppearance;
  defaults: { provider: string; model: string; reasoning: string };
  /** Omitted by older clients: preserve the saved configuration. */
  fallback?: DesktopFallback;
  /** Omitted preserves the saved choice; null restores parent-model inheritance. */
  subagent?: DesktopSubagent | null;
};
export type DesktopSettingsSnapshot = DesktopSettingsInput & {
  version: 1;
  revision: string;
  profile: string;
  providers: { id: string; label: string; models: { id: string; reasoningLevels: string[] }[]; fallbackModels: string[] }[];
};
export type DesktopSettingsService = {
  read(): Promise<DesktopSettingsSnapshot>;
  models(provider: string, refresh?: boolean): Promise<DesktopModelCatalogue>;
  save(revision: string, content: string): Promise<DesktopSettingsSnapshot>;
  close(): Promise<void>;
};

function exactObject(value: unknown, keys: string[]): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value)
    && Object.keys(value).length === keys.length && Object.keys(value).every((key) => keys.includes(key));
}
function parseFallback(value: unknown): DesktopFallback {
  if (!exactObject(value, ["enabled", "consent", "targets"]) || typeof value.enabled !== "boolean"
    || (value.consent !== null && value.consent !== "allow-context-sharing")
    || !Array.isArray(value.targets) || value.targets.length > 3 || (value.enabled && !value.targets.length)
    || ((value.enabled || value.targets.length > 0) && value.consent !== "allow-context-sharing")) throw new Error("Invalid Desktop fallback consent or targets.");
  const seen = new Set<string>();
  const targets = value.targets.map((target: unknown) => {
    if (!exactObject(target, ["provider", "model"]) || typeof target.provider !== "string"
      || !/^[a-z][a-z0-9-]{0,63}$/.test(target.provider) || !isCatalogueModelId(target.model)) throw new Error("Invalid Desktop fallback target.");
    const key = JSON.stringify([target.provider, target.model]);
    if (seen.has(key)) throw new Error("Duplicate Desktop fallback target.");
    seen.add(key);
    return { provider: target.provider, model: target.model };
  });
  return { enabled: value.enabled, consent: value.consent, targets };
}
/** Shape validation at both IPC and the service boundary. Catalogue validation is host-only. */
export function parseDesktopSettingsInput(content: string): DesktopSettingsInput {
  if (typeof content !== "string" || content.length > MAX_DESKTOP_SETTINGS_CHARACTERS) throw new Error("Invalid Desktop settings content.");
  const value: unknown = JSON.parse(content);
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Invalid Desktop settings keys.");
  const keys = ["appearance", "defaults", ...("fallback" in value ? ["fallback"] : []), ...("subagent" in value ? ["subagent"] : [])];
  if (!exactObject(value, keys) || !exactObject(value.defaults, ["provider", "model", "reasoning"])) throw new Error("Invalid Desktop settings keys.");
  const { provider, model, reasoning } = value.defaults;
  if (typeof provider !== "string" || !/^[a-z][a-z0-9-]{0,63}$/.test(provider) || !isCatalogueModelId(model)
    || typeof reasoning !== "string" || (reasoning !== "default" && !REASONING_LEVELS.includes(reasoning as ReasoningLevel))) throw new Error("Invalid Desktop settings defaults.");
  return { appearance: parseDesktopAppearance(value.appearance), defaults: { provider, model, reasoning },
    ...("fallback" in value ? { fallback: parseFallback(value.fallback) } : {}),
    ...("subagent" in value ? { subagent: value.subagent === null ? null : parseSubagentModelSelection(value.subagent) } : {}) };
}

/** Only the trusted host supplies profile identity/path; explicit discovery stays host-owned. */
export function createDesktopSettingsService(options: { configPath: string; profileName: string; providers: ProviderRegistry }): DesktopSettingsService {
  if (!isAbsolute(options.configPath) || !isSafeProfileName(options.profileName)) throw new Error("Invalid host Desktop settings scope.");
  const { configPath, profileName, providers } = options;
  const providerIds = providers.ids();
  if (!providerIds.length || providerIds.length > 64) throw new Error("Invalid Desktop settings provider catalogue.");
  let closed = false;
  let closing: Promise<void> | undefined;
  const controller = new AbortController();
  const pending = new Set<Promise<unknown>>();
  const assertOpen = (): void => { if (closed) throw new Error("Desktop settings service is closed."); };
  const track = <T>(operation: () => Promise<T>): Promise<T> => {
    const task = Promise.resolve().then(() => { assertOpen(); return operation(); });
    pending.add(task);
    void task.finally(() => pending.delete(task)).catch(() => {});
    return task;
  };
  const metadata = (config: DragonsConfig): DesktopSettingsSnapshot["providers"] => {
    const selected = config.provider ?? providerIds[0]!;
    return providerIds.map((id) => providers.get(id)).map((provider) => ({ id: provider.id, label: provider.label,
      fallbackModels: modelCatalogueChoices(provider).map(({ value }) => value),
      models: modelCatalogueChoices(provider, config.models?.[provider.id] ?? (provider.id === selected ? config.model : undefined))
        .map(({ value }) => ({ id: value, reasoningLevels: [...reasoningLevels(provider.reasoningModels, value)] })),
    }));
  };
  const validateDefaults = (defaults: DesktopSettingsInput["defaults"], catalogue: Pick<DesktopSettingsSnapshot["providers"][number], "id" | "models">[]): void => {
    const model = catalogue.find((provider) => provider.id === defaults.provider)?.models.find((model) => model.id === defaults.model);
    if (!model || (defaults.reasoning !== "default" && !model.reasoningLevels.includes(defaults.reasoning))) throw new Error("Unsupported Desktop settings provider, model or reasoning.");
  };
  const snapshot = ({ config, revision }: DragonsConfigSnapshot): DesktopSettingsSnapshot => {
    const provider = config.provider ?? providerIds[0]!;
    const model = config.models?.[provider] ?? config.model ?? providers.get(provider).defaultModel;
    const defaults = { provider, model, reasoning: config.reasoning?.[provider]?.[model] ?? "default" };
    const catalogue = metadata(config);
    // Report persisted defaults faithfully, including discovery-only reasoning previously saved
    // by the CLI. Reading does not claim static support; new saves still validate the catalogue.
    return { version: 1, revision, profile: profileName, appearance: { ...(config.desktop?.appearance ?? DEFAULT_DESKTOP_APPEARANCE) }, defaults, providers: catalogue,
      fallback: config.fallback ? structuredClone(config.fallback) : { enabled: false, consent: null, targets: [] },
      subagent: config.desktop?.subagentModel ? { ...config.desktop.subagentModel } : null };
  };
  return {
    read: () => track(async () => {
      const value = snapshot(await readDragonsConfigSnapshot(configPath, providerIds));
      assertOpen();
      return value;
    }),
    models: (provider, refresh = false) => track(async () => {
      const result = await readDesktopModels(providers, provider, controller.signal, refresh);
      assertOpen();
      return result;
    }),
    save: (revision, content) => track(async () => {
      if (typeof revision !== "string" || !/^[a-f0-9]{64}$/.test(revision)) throw new Error("Invalid Desktop settings revision.");
      const input = parseDesktopSettingsInput(content);
      const saved = await updateDragonsConfig(configPath, providerIds, async (current, currentRevision) => {
        if (revision !== currentRevision) throw new Error("Desktop settings revision is stale. Reload settings before saving.");
        const existing = snapshot({ config: current, revision: currentRevision }).defaults;
        // Preserve discovery-only preferences on appearance-only saves without
        // offering them as supported choices for a new model or provider.
        if (input.defaults.provider !== existing.provider || input.defaults.model !== existing.model || input.defaults.reasoning !== existing.reasoning) {
          try { validateDefaults(input.defaults, metadata(current)); }
          catch {
            // Never trust dynamic IDs/efforts from renderer state or a previous account.
            let catalogue: DesktopModelCatalogue;
            try { catalogue = await readDesktopModels(providers, input.defaults.provider, controller.signal); }
            catch { throw new Error("Unsupported Desktop settings provider, model or reasoning."); }
            assertOpen();
            if (catalogue.source === "stale") throw new Error("Unsupported Desktop settings: refresh account models first.");
            validateDefaults(input.defaults, [{ id: catalogue.provider, models: catalogue.models }]);
          }
        }
        const { provider, model, reasoning: selection } = input.defaults;
        const reasoning = structuredClone(current.reasoning ?? {});
        const models = reasoning[provider] ??= {};
        if (selection === "default") delete models[model];
        else models[model] = selection as ReasoningLevel;
        const legacyModels = current.model === undefined ? {} : { [current.provider ?? providerIds[0]!]: current.model };
        const next: DragonsConfig = { ...current, provider, models: { ...legacyModels, ...current.models, [provider]: model }, reasoning,
          desktop: { ...current.desktop, appearance: { ...input.appearance,
            ...(input.appearance.customization === undefined && current.desktop?.appearance.customization !== undefined
              ? { customization: current.desktop.appearance.customization } : {}) } } };
        if (input.subagent !== undefined) {
          if (input.subagent === null) delete next.desktop!.subagentModel;
          else {
            const target = parseSubagentModelSelection(input.subagent, providerIds);
            const previous = current.desktop?.subagentModel;
            if (target.provider !== previous?.provider || target.model !== previous?.model) {
              const adapter = providers.get(target.provider);
              if (target.model !== adapter.defaultModel && !adapter.modelCatalogue?.includes(target.model)) {
                const catalogue = await readDesktopModels(providers, target.provider, controller.signal);
                assertOpen();
                if (catalogue.source === "stale") throw new Error("Unsupported Desktop subagent model: refresh account models first.");
                if (!catalogue.models.some((model) => model.id === target.model)) throw new Error("Unsupported Desktop subagent model.");
              }
            }
            next.desktop!.subagentModel = target;
          }
        }
        if (input.fallback !== undefined) {
          // Match ProviderRegistry.configureFallback exactly; discovery-only and configured
          // custom main models are not valid fallback targets in the existing runtime.
          for (const target of input.fallback.targets) {
            const adapter = providers.list().find((item) => item.id === target.provider);
            if (!adapter || (target.model !== adapter.defaultModel && !adapter.modelCatalogue?.includes(target.model))) throw new Error("Unsupported Desktop fallback provider or model.");
          }
          if (input.fallback.consent === null) delete next.fallback;
          else next.fallback = { ...input.fallback, consent: input.fallback.consent };
        }
        // The per-provider map is canonical; do not leave a stale global model affecting other providers.
        delete next.model;
        return next;
      }, assertOpen);
      assertOpen();
      return snapshot(saved);
    }),
    close: () => {
      closed = true;
      controller.abort();
      return closing ??= Promise.allSettled([...pending]).then(() => {});
    },
  };
}
