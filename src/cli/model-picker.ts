import { parseDragonsConfig, type DragonsConfig } from "../config.js";
import { createProviderRegistry, type ProviderRegistry } from "../provider/registry.js";
import { reasoningLevels, validateReasoning, type ReasoningLevel } from "../provider/reasoning.js";
import { discoveredReasoning, type ModelDiscoverySnapshot } from "../provider/model-discovery.js";
import type { LineInput } from "./line-input.js";
import type { MenuPage } from "./selection-menu.js";

export type ModelSelection = { provider: string; model: string; effort?: ReasoningLevel | "default" };
const cancel = { value: "cancel", label: "Cancel", pinned: true };
const back = { value: "back", label: "<- Back", pinned: true };
const refresh = { value: "refresh", label: "Refresh account models", pinned: true };

/** Navigation never changes model/config/session; discovery may refresh existing OAuth credentials. */
export async function pickModel(
  lines: Pick<LineInput, "select">,
  providers: ProviderRegistry,
  config: DragonsConfig,
  current: { provider: string; model: string },
): Promise<ModelSelection | undefined> {
  let provider = current.provider;
  let model = current.model;
  let page: "provider" | "model" | "effort" = "provider";
  let snapshot: ModelDiscoverySnapshot | undefined;
  let forceRefresh = false;
  const models = (id: string): string[] => {
    const descriptor = providers.get(id);
    return [...new Set([...(descriptor.modelCatalogue ?? []), descriptor.defaultModel,
      ...(config.models?.[id] ? [config.models[id]!] : []), ...(id === current.provider ? [current.model] : [])])];
  };
  for (;;) {
    if (page === "provider") {
      const choice = await lines.select({
        title: "Model Picker - Select Provider",
        description: `Current: ${current.model} on ${providers.get(current.provider).label}`,
        initialValue: `provider:${provider}`,
        choices: [...providers.list().map((entry) => ({ value: `provider:${entry.id}`,
          label: `${entry.label} (${entry.discoverModels ? "account models" : `${models(entry.id).length} models`})${entry.id === current.provider ? " <- current" : ""}` })), cancel],
      });
      if (choice.action !== "select" || choice.value === "cancel") return undefined;
      provider = choice.value.slice("provider:".length);
      model = provider === current.provider ? current.model : config.models?.[provider] ?? providers.get(provider).defaultModel;
      page = "model";
    } else if (page === "model") {
      const descriptor = providers.get(provider);
      const title = `Model Picker - ${descriptor.label}`;
      const accountPage = (status: string): MenuPage => {
        const listed = snapshot?.models.filter((entry) => entry.visible) ?? [];
        const custom = [...new Set([config.models?.[provider], ...(provider === current.provider ? [current.model] : [])])]
          .filter((id): id is string => Boolean(id) && !listed.some((entry) => entry.id === id));
        return { title, description: status, initialValue: `model:${model}`,
          choices: [...listed.map((entry) => ({ value: `model:${entry.id}`, label: `${entry.id} - ${entry.label}` })),
            ...custom.map((id) => ({ value: `model:${id}`, label: `${id} [configured; not account-listed]` })), refresh, back, cancel] };
      };
      const choice = descriptor.discoverModels ? await lines.select({ title, description: "Loading account models... Esc/Left back; Ctrl+C cancel.", choices: [back, cancel] }, async (signal) => {
        snapshot = undefined;
        try {
          const result = await descriptor.discoverModels!({ signal, refresh: forceRefresh });
          signal.throwIfAborted();
          snapshot = result;
          const empty = !result.models.some((entry) => entry.visible);
          const status = empty
            ? result.source === "stale" ? "No visible account models; refresh failed (stale)" : `No visible account models (${result.source}); try Refresh`
            : result.source === "stale" ? "Cached; refresh failed, access unverified" : `Account-listed (${result.source})`;
          return accountPage(`${status} | Updated ${result.fetchedAt}`);
        } catch {
          signal.throwIfAborted();
          return accountPage("Discovery unavailable. Sign in: dragons auth login --provider chatgpt");
        } finally { forceRefresh = false; }
      }) : await lines.select({
        title,
        description: "Registered/configured IDs, not account entitlement. Type to filter.",
        initialValue: `model:${model}`,
        choices: [...models(provider).map((id) => ({ value: `model:${id}`, label: `${id}${provider === current.provider && id === current.model ? " <- current" : ""}` })), back, cancel],
      });
      if (choice.action === "cancel" || (choice.action === "select" && choice.value === "cancel")) return undefined;
      if (choice.action === "back" || choice.value === "back") { page = "provider"; continue; }
      if (choice.value === "refresh") { forceRefresh = true; continue; }
      model = choice.value.slice("model:".length);
      page = "effort";
    } else {
      const dynamic = Boolean(providers.get(provider).discoverModels);
      const capabilities = dynamic ? snapshot && snapshot.source !== "stale" ? discoveredReasoning(snapshot) : undefined : providers.get(provider).reasoningModels;
      const levels = reasoningLevels(capabilities, model);
      const effort = config.reasoning?.[provider]?.[model];
      const keep = !dynamic || effort === undefined || levels.includes(effort);
      const choice = await lines.select({
        title: `Model Picker - Reasoning effort for ${model}`,
        description: levels.length ? "Enter applies model + effort to this profile; starts a fresh session." : "Reasoning unsupported/unverified; no effort is sent. Confirm model below.",
        initialValue: !keep ? "default" : effort === undefined ? "keep" : `effort:${effort}`,
        choices: [...levels.map((level) => ({ value: `effort:${level}`, label: `${level}${level === "none" ? " (disable reasoning)" : ""}${level === effort ? " <- current" : ""}` })),
          ...(levels.length || dynamic ? [{ value: "default", label: `default (provider decides)${effort === undefined ? " <- current" : ""}` }] : []),
          ...(keep ? [{ value: "keep", label: levels.length ? "Keep current effort for this model" : "Use this model" }] : []), back, cancel],
      });
      if (choice.action === "cancel" || (choice.action === "select" && choice.value === "cancel")) return undefined;
      if (choice.action === "back" || choice.value === "back") { page = "model"; continue; }
      return { provider, model, ...(choice.value === "keep" ? {} : {
        effort: choice.value === "default" ? "default" : validateReasoning(capabilities, model, choice.value.slice("effort:".length)),
      }) };
    }
  }
}

export function modelSelectionConfig(config: DragonsConfig, selection: ModelSelection, providers: ProviderRegistry): DragonsConfig {
  const { provider, model, effort } = selection;
  const next: DragonsConfig = { ...config, version: 1, provider, models: { ...config.models, [provider]: model } };
  providers.get(provider);
  if (effort !== undefined) {
    const preferences = { ...config.reasoning?.[provider] };
    if (effort === "default") delete preferences[model];
    else preferences[model] = providers.get(provider).discoverModels ? effort : validateReasoning(providers.get(provider).reasoningModels, model, effort);
    next.reasoning = { ...config.reasoning, [provider]: preferences };
  }
  const parsed = parseDragonsConfig(next, providers.ids());
  // Validate all merged preferences before touching disk or the active registry.
  // A concurrent external edit may be schema-valid but unsupported by this host.
  const validation = createProviderRegistry(providers.list());
  validation.configureReasoning(parsed.reasoning);
  validation.configureFallback(parsed.fallback ? { enabled: parsed.fallback.enabled, targets: parsed.fallback.targets } : undefined);
  return parsed;
}
