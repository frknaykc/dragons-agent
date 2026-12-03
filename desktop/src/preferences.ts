import { atom } from "nanostores";
import { parseDesktopCustomization, type DesktopCustomization } from "../../src/desktop-appearance.js";
import { customizationDraft } from "./appearance.js";
import type { DesktopFallback, DesktopSubagent } from "../../dist/desktop/settings-service.js";
import { compactLayout, hudMode, inspectorWidth, presentation, sidebarRight, sidebarWidth } from "./presentation.js";

export interface DesktopAppearance {
  compactLayout: boolean;
  sidebarRight: boolean;
  hudMode: boolean;
  sidebarWidth: number;
  inspectorWidth: number;
  customization?: Partial<DesktopCustomization>;
}
export interface DesktopDefaults { provider: string; model: string; reasoning: string }
export interface SettingsSnapshot {
  version: 1;
  revision: string;
  profile: string;
  appearance: DesktopAppearance;
  defaults: DesktopDefaults;
  fallback?: DesktopFallback;
  subagent?: DesktopSubagent | null;
  providers: { id: string; label: string; models: { id: string; reasoningLevels: string[] }[]; fallbackModels?: string[] }[];
}
export const settingsSnapshot = atom<SettingsSnapshot | null>(null);
export const settingsDefaults = atom<DesktopDefaults | null>(null);
export const settingsFallback = atom<DesktopFallback | undefined>(undefined);
export type SubagentDraft = Omit<DesktopSubagent, "consent"> & { consent: DesktopSubagent["consent"] | null };
export const settingsSubagent = atom<SubagentDraft | null | undefined>(undefined);
export const settingsStatus = atom<"idle" | "loading" | "ready" | "saving" | "unavailable">("idle");
export const settingsError = atom("");
export const settingsNotice = atom("");
const appearanceStores = { compactLayout, sidebarRight, hudMode, sidebarWidth, inspectorWidth };
let generation = 0;

export function currentAppearance(): DesktopAppearance {
  const draft = customizationDraft.get();
  return { compactLayout: compactLayout.get(), sidebarRight: sidebarRight.get(), hudMode: hudMode.get(), sidebarWidth: sidebarWidth.get(), inspectorWidth: inspectorWidth.get(), ...(draft === undefined ? {} : { customization: draft }) };
}
export function hasSettingsDraft(): boolean {
  const saved = settingsSnapshot.get();
  return !!saved && (JSON.stringify(saved.appearance) !== JSON.stringify(currentAppearance())
    || JSON.stringify(saved.defaults) !== JSON.stringify(settingsDefaults.get())
    || JSON.stringify(saved.fallback) !== JSON.stringify(settingsFallback.get())
    || JSON.stringify(saved.subagent) !== JSON.stringify(settingsSubagent.get()));
}
function applyAppearance(value: DesktopAppearance, unchanged?: DesktopAppearance) {
  const current = customizationDraft.get();
  if (!unchanged || JSON.stringify(current) === JSON.stringify(unchanged.customization)) customizationDraft.set(value.customization);
  else {
    const merged = { ...value.customization };
    for (const key of new Set([...Object.keys(current ?? {}), ...Object.keys(unchanged.customization ?? {})]) as Set<keyof DesktopCustomization>) {
      if (current?.[key] !== unchanged.customization?.[key]) {
        if (current?.[key] === undefined) delete merged[key];
        else Object.assign(merged, { [key]: current[key] });
      }
    }
    customizationDraft.set(merged);
  }
  for (const key of ["compactLayout", "sidebarRight", "hudMode"] as const) {
    if (!unchanged || appearanceStores[key].get() === unchanged[key]) appearanceStores[key].set(value[key]);
  }
  for (const key of ["sidebarWidth", "inspectorWidth"] as const) {
    if (!unchanged || appearanceStores[key].get() === unchanged[key]) appearanceStores[key].set(value[key]);
  }
}
function boundedText(value: unknown, limit: number): value is string { return typeof value === "string" && value.length > 0 && value.length <= limit; }
function safeModel(value: unknown): value is string { return typeof value === "string" && /^[\x21-\x7e]{1,256}$/.test(value) && !["__proto__", "prototype", "constructor"].includes(value); }
function validFallback(value: DesktopFallback): boolean {
  return !!value && typeof value === "object" && !Array.isArray(value)
    && Object.keys(value).length === 3 && Object.keys(value).every((key) => ["enabled", "consent", "targets"].includes(key))
    && typeof value.enabled === "boolean" && (value.consent === null || value.consent === "allow-context-sharing")
    && Array.isArray(value.targets) && value.targets.length <= 3
    && value.targets.every((target) => !!target && Object.keys(target).length === 2 && typeof target.provider === "string"
      && /^[a-z][a-z0-9-]{0,63}$/.test(target.provider) && safeModel(target.model))
    && new Set(value.targets.map((target) => JSON.stringify([target.provider, target.model]))).size === value.targets.length;
}
export function fallbackSettingsError(value: DesktopFallback | undefined): string {
  if (value === undefined) return "";
  if (!validFallback(value)) return "Choose at most three distinct fallback targets.";
  if (value.enabled && !value.targets.length) return "Add a fallback target before enabling fallback.";
  if ((value.enabled || value.targets.length > 0) && value.consent !== "allow-context-sharing") return "Allow context sharing with the listed providers before saving targets, or remove the targets.";
  return "";
}
export function subagentSettingsError(value: SubagentDraft | null | undefined): string {
  if (value === undefined || value === null) return "";
  if (!value || typeof value !== "object" || Array.isArray(value)
    || Object.keys(value).length !== 3 || !Object.keys(value).every((key) => ["provider", "model", "consent"].includes(key))
    || typeof value.provider !== "string" || !/^[a-z][a-z0-9-]{0,63}$/.test(value.provider) || !safeModel(value.model)) return "Choose a subagent provider and model.";
  if (value.consent !== "allow-context-sharing") return "Allow context sharing with the selected subagent provider before saving, or inherit the main model.";
  return "";
}
function parseSnapshot(value: unknown): SettingsSnapshot {
  if (!value || typeof value !== "object") throw new Error("Invalid settings");
  const result = value as SettingsSnapshot;
  const appearance = result.appearance;
  if (appearance && "customization" in appearance) parseDesktopCustomization(appearance.customization);
  if (result.version !== 1 || !/^[a-f0-9]{64}$/.test(result.revision) || !boundedText(result.profile, 128)
    || !appearance || typeof appearance.compactLayout !== "boolean" || typeof appearance.sidebarRight !== "boolean" || typeof appearance.hudMode !== "boolean"
    || !Number.isInteger(appearance.sidebarWidth) || appearance.sidebarWidth < 180 || appearance.sidebarWidth > 360
    || !Number.isInteger(appearance.inspectorWidth) || appearance.inspectorWidth < 280 || appearance.inspectorWidth > 520
    || !result.defaults || !boundedText(result.defaults.provider, 128) || !boundedText(result.defaults.model, 256) || !boundedText(result.defaults.reasoning, 32)
    || !Array.isArray(result.providers) || result.providers.length > 64) throw new Error("Invalid settings");
  for (const provider of result.providers) {
    if (!provider || !boundedText(provider.id, 128) || !boundedText(provider.label, 256) || !Array.isArray(provider.models) || provider.models.length > 512) throw new Error("Invalid settings");
    if (provider.fallbackModels !== undefined && (!Array.isArray(provider.fallbackModels) || provider.fallbackModels.length > 129
      || !provider.fallbackModels.every(safeModel) || new Set(provider.fallbackModels).size !== provider.fallbackModels.length)) throw new Error("Invalid settings");
    for (const model of provider.models) {
      if (!model || !boundedText(model.id, 256) || !Array.isArray(model.reasoningLevels) || model.reasoningLevels.length > 16 || !model.reasoningLevels.every((level) => boundedText(level, 32))) throw new Error("Invalid settings");
    }
  }
  if (result.fallback !== undefined && (fallbackSettingsError(result.fallback)
    || result.fallback.targets.some((target) => !result.providers.some((provider) => provider.id === target.provider)))) throw new Error("Invalid settings");
  if (subagentSettingsError(result.subagent)) throw new Error("Invalid settings");
  return result;
}

/** Invalidates pending replies on renderer teardown. It does not undo a host commit. */
export function invalidateDesktopSettings() { generation++; settingsSubagent.set(undefined); }
export async function loadDesktopSettings() {
  if (settingsStatus.get() === "saving" || presentation.activity.get().stopped) return;
  const token = ++generation;
  const before = currentAppearance();
  settingsStatus.set("loading"); settingsError.set(""); settingsNotice.set("");
  try {
    const reply = await window.dragons.request({ type: "settings_read" });
    if (token !== generation || presentation.activity.get().stopped) return;
    if (!reply.ok) throw new Error("Unavailable settings");
    const snapshot = parseSnapshot(reply.value);
    settingsSnapshot.set(snapshot); settingsDefaults.set({ ...snapshot.defaults }); settingsFallback.set(structuredClone(snapshot.fallback));
    settingsSubagent.set(structuredClone(snapshot.subagent));
    applyAppearance(snapshot.appearance, before);
    settingsStatus.set("ready");
  } catch {
    if (token !== generation || presentation.activity.get().stopped) return;
    settingsStatus.set("unavailable");
    settingsSubagent.set(undefined);
    settingsError.set("Profile defaults are unavailable. Nothing was changed on the host. Reload saved settings to retry.");
  }
}
export function discardDesktopSettings() {
  const snapshot = settingsSnapshot.get();
  if (!snapshot || settingsStatus.get() !== "ready") return;
  applyAppearance(snapshot.appearance); settingsDefaults.set({ ...snapshot.defaults }); settingsFallback.set(structuredClone(snapshot.fallback)); settingsError.set(""); settingsNotice.set("");
  settingsSubagent.set(structuredClone(snapshot.subagent));
}
/** Save only layout fields; unrelated staged appearance/model drafts remain unsaved. */
export async function saveDesktopLayout(): Promise<boolean> {
  const snapshot = settingsSnapshot.get();
  const activity = presentation.activity.get();
  if (!snapshot || settingsStatus.get() !== "ready" || activity.busy || activity.stopped) return false;
  const draft = customizationDraft.get();
  const appearance: DesktopAppearance = { ...snapshot.appearance, customization: {
    ...snapshot.appearance.customization,
    interfaceMode: draft?.interfaceMode ?? "advanced",
    layout: draft?.layout ?? null,
    layoutTemplates: draft?.layoutTemplates ?? [],
  } };
  const token = ++generation;
  settingsStatus.set("saving"); settingsError.set(""); settingsNotice.set("");
  try {
    const reply = await window.dragons.request({ type: "settings_save", revision: snapshot.revision, content: JSON.stringify({ appearance, defaults: snapshot.defaults }) });
    if (token !== generation || presentation.activity.get().stopped) return false;
    if (!reply.ok) throw new Error("Layout not saved");
    const saved = parseSnapshot(reply.value);
    if (saved.profile !== snapshot.profile) throw new Error("Unexpected profile");
    settingsSnapshot.set(saved); applyAppearance(saved.appearance, appearance);
    settingsStatus.set("ready"); settingsNotice.set("Layout saved to this profile.");
    window.dispatchEvent(new Event("dragons:connections-changed"));
    return true;
  } catch {
    if (token !== generation || presentation.activity.get().stopped) return false;
    settingsStatus.set("ready"); settingsError.set("Layout was not saved. Your preview is kept. Reload saved settings if this profile changed elsewhere.");
    return false;
  }
}
export async function saveDesktopSettings() {
  const snapshot = settingsSnapshot.get();
  const defaults = settingsDefaults.get();
  const activity = presentation.activity.get();
  if (!snapshot || !defaults || settingsStatus.get() !== "ready" || activity.busy || activity.stopped) return;
  const fallback = settingsFallback.get();
  const invalidFallback = fallbackSettingsError(fallback);
  if (invalidFallback) { settingsError.set(invalidFallback); return; }
  const subagent = settingsSubagent.get();
  const invalidSubagent = subagentSettingsError(subagent);
  if (invalidSubagent) { settingsError.set(invalidSubagent); return; }
  const token = ++generation;
  const appearance = currentAppearance();
  const submitted = { appearance, defaults: { ...defaults }, ...(fallback === undefined ? {} : { fallback: structuredClone(fallback) }), ...(subagent === undefined ? {} : { subagent: structuredClone(subagent) }) };
  settingsStatus.set("saving"); settingsError.set(""); settingsNotice.set("");
  try {
    const reply = await window.dragons.request({ type: "settings_save", revision: snapshot.revision, content: JSON.stringify(submitted) });
    if (token !== generation || presentation.activity.get().stopped) return;
    if (!reply.ok) throw new Error("Settings not saved");
    const saved = parseSnapshot(reply.value);
    if (saved.profile !== snapshot.profile) throw new Error("Unexpected profile");
    settingsSnapshot.set(saved); applyAppearance(saved.appearance, appearance);
    if (JSON.stringify(settingsDefaults.get()) === JSON.stringify(defaults)) settingsDefaults.set({ ...saved.defaults });
    if (JSON.stringify(settingsFallback.get()) === JSON.stringify(fallback)) settingsFallback.set(structuredClone(saved.fallback));
    if (JSON.stringify(settingsSubagent.get()) === JSON.stringify(subagent)) settingsSubagent.set(structuredClone(saved.subagent));
    settingsStatus.set("ready");
    settingsNotice.set("Saved to this profile. New sessions use the saved provider/model defaults without restart. Restart Desktop to apply fallback and subagent runtime settings. Saving does not change the attached session or draft.");
    window.dispatchEvent(new Event("dragons:defaults-saved"));
  } catch {
    if (token !== generation || presentation.activity.get().stopped) return;
    settingsStatus.set("ready");
    settingsError.set("Settings were not saved. Your edits are kept. Reload saved settings before retrying if another window or the host changed this profile.");
  }
}
