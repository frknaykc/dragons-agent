import type { PluginManifest } from "../plugins.js";

/** Presentation-only data. The renderer must insert title/body/text with textContent,
 * never innerHTML, and must not treat a theme/layout suggestion as an action. */
export type PluginUiPanel = Readonly<{ id: string; title: string; slot: "sidebar" | "details"; body: string }>;
export type PluginUiSlot = Readonly<{ id: string; slot: "header" | "status"; text: string }>;
export type PluginUiTheme = Readonly<{ accent: string }>;
export type PluginUiLayout = Readonly<{ preset: "default" | "focus" | "split" }>;
export type PluginUiContribution = Readonly<{
  pluginId: string;
  version: string;
  panels: readonly PluginUiPanel[];
  slots: readonly PluginUiSlot[];
  theme?: PluginUiTheme;
  layout?: PluginUiLayout;
}>;

const ID = /^[a-z][a-z0-9-]{0,31}$/;
const VERSION = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
const ACCENT = /^#[0-9a-fA-F]{6}$/;
const CONTROL = /[\x00-\x1f\x7f]/;
const MAX_UI_BYTES = 8_192;

function object(value: unknown, required: readonly string[], optional: readonly string[] = []): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)
    || (Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null)) {
    throw new Error("Plugin UI must contain plain objects.");
  }
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record);
  if (required.some((key) => !Object.hasOwn(record, key)) || keys.some((key) => !required.includes(key) && !optional.includes(key))) {
    throw new Error("Plugin UI contains missing or unsupported fields.");
  }
  return record;
}

function text(value: unknown, limit: number): string {
  if (typeof value !== "string" || value.length < 1 || value.length > limit || CONTROL.test(value)) {
    throw new Error("Invalid plugin UI text.");
  }
  return value;
}

/** Validate at the host boundary, even for entries authored in trusted source. No URLs,
 * stylesheets, HTML, handlers, commands, arbitrary colors or renderer code cross this DTO. */
export function validatePluginUiContribution(value: unknown, manifest: PluginManifest): PluginUiContribution {
  const data = object(value, ["pluginId", "version", "panels", "slots"], ["theme", "layout"]);
  if (!ID.test(data.pluginId as string) || !VERSION.test(data.version as string)
    || data.pluginId !== manifest.id || data.version !== manifest.version) {
    throw new Error("Plugin UI identity does not match the installed plugin.");
  }
  if (!Array.isArray(data.panels) || data.panels.length > 4 || !Array.isArray(data.slots) || data.slots.length > 4) {
    throw new Error("Plugin UI has too many panels or slots.");
  }
  const ids = new Set<string>();
  const panels = data.panels.map((item: unknown): PluginUiPanel => {
    const entry = object(item, ["id", "title", "slot", "body"]);
    const id = text(entry.id, 32);
    if (!ID.test(id) || ids.has(id) || (entry.slot !== "sidebar" && entry.slot !== "details")) throw new Error("Invalid plugin UI panel.");
    ids.add(id);
    return { id, title: text(entry.title, 80), slot: entry.slot, body: text(entry.body, 2_048) };
  });
  const slots = data.slots.map((item: unknown): PluginUiSlot => {
    const entry = object(item, ["id", "slot", "text"]);
    const id = text(entry.id, 32);
    if (!ID.test(id) || ids.has(id) || (entry.slot !== "header" && entry.slot !== "status")) throw new Error("Invalid plugin UI slot.");
    ids.add(id);
    return { id, slot: entry.slot, text: text(entry.text, 256) };
  });
  let theme: PluginUiTheme | undefined;
  if (Object.hasOwn(data, "theme")) {
    const entry = object(data.theme, ["accent"]);
    if (typeof entry.accent !== "string" || !ACCENT.test(entry.accent)) throw new Error("Invalid plugin UI accent.");
    theme = { accent: entry.accent.toLowerCase() };
  }
  let layout: PluginUiLayout | undefined;
  if (Object.hasOwn(data, "layout")) {
    const entry = object(data.layout, ["preset"]);
    if (entry.preset !== "default" && entry.preset !== "focus" && entry.preset !== "split") throw new Error("Invalid plugin UI layout.");
    layout = { preset: entry.preset };
  }
  const result: PluginUiContribution = { pluginId: data.pluginId as string, version: data.version as string,
    panels, slots, ...(theme === undefined ? {} : { theme }), ...(layout === undefined ? {} : { layout }) };
  if (Buffer.byteLength(JSON.stringify(result), "utf8") > MAX_UI_BYTES) throw new Error("Plugin UI exceeds its byte limit.");
  return result;
}
