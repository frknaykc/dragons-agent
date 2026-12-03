import { isCatalogueModelId } from "./provider/model-catalogue.js";

/** Trusted-host selection, never a model-supplied delegation argument or permission grant. */
export type SubagentModelSelection = {
  provider: string;
  model: string;
  consent: "allow-context-sharing";
};

export function parseSubagentModelSelection(value: unknown, providerIds?: readonly string[]): SubagentModelSelection {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Invalid subagent model selection.");
  const source = value as Record<string, unknown>;
  if (Object.keys(source).length !== 3 || Object.keys(source).some((key) => !["provider", "model", "consent"].includes(key))
    || typeof source.provider !== "string" || !/^[a-z][a-z0-9-]{0,63}$/.test(source.provider)
    || (providerIds !== undefined && !providerIds.includes(source.provider))
    || !isCatalogueModelId(source.model) || source.consent !== "allow-context-sharing") {
    throw new Error("Invalid subagent provider, model or context-sharing consent.");
  }
  return { provider: source.provider, model: source.model, consent: source.consent };
}
