/** Dependency-free presentation contract shared by the host and sandboxed renderer. */
export const THEME_IDS = ["dragon", "dragons-blue", "nous", "github", "catppuccin", "everforest", "solarized", "classic", "midnight", "ember", "mono", "slate", "cyberpunk"] as const;
export const SCALE_STEPS = [90, 100, 110, 125, 150, 175] as const;
export const LAYOUT_PANES = ["sessions", "agent", "inspector", "terminal"] as const;
export const LAYOUT_PRESETS = ["default", "basic", "focus", "terminal-deck", "quad", "custom"] as const;
export interface DesktopLayout {
  preset: typeof LAYOUT_PRESETS[number];
  panes: (typeof LAYOUT_PANES[number])[];
  columns: 1 | 2 | 3;
}
export interface DesktopLayoutTemplate { name: string; layout: DesktopLayout }
export interface DesktopCustomization {
  layout: DesktopLayout | null;
  layoutTemplates: DesktopLayoutTemplate[];
  theme: typeof THEME_IDS[number];
  mode: "light" | "dark" | "system";
  uiScale: number;
  chatScale: number;
  chatFont: string;
  terminalFont: string;
  introSplash: boolean;
  inAppTips: boolean;
  interfaceMode: "simple" | "advanced";
  sessionDensity: "compact" | "comfortable" | "detailed";
  appActions: "left" | "right";
  chatBackdrop: boolean;
  pixelMotion: "system" | "animated" | "reduced" | "static";
  messageTransparency: number;
  textDirection: "auto" | "rtl" | "ltr";
  hideTimeline: boolean;
  messageReactions: boolean;
  vibeHearts: boolean;
  toolDisplay: "product" | "technical";
  hideCodeDiffs: boolean;
  petEnabled: boolean;
  pet: "dragon" | "cat" | "fox";
  petSize: number;
  petRoam: boolean;
}
export const DEFAULT_CUSTOMIZATION: Readonly<DesktopCustomization> = Object.freeze({
  layout: null, layoutTemplates: [],
  theme: "dragon", mode: "dark", uiScale: 100, chatScale: 100, chatFont: "", terminalFont: "",
  introSplash: true, inAppTips: true, interfaceMode: "advanced", sessionDensity: "compact", appActions: "right",
  chatBackdrop: false, pixelMotion: "system", messageTransparency: 0, textDirection: "auto", hideTimeline: false,
  messageReactions: false, vibeHearts: false, toolDisplay: "product", hideCodeDiffs: false,
  petEnabled: false, pet: "dragon", petSize: 75, petRoam: false,
});
const choices: Partial<Record<keyof DesktopCustomization, readonly (string | number)[]>> = {
  pixelMotion: ["system", "animated", "reduced", "static"],
  theme: THEME_IDS, mode: ["light", "dark", "system"], uiScale: SCALE_STEPS, chatScale: SCALE_STEPS,
  interfaceMode: ["simple", "advanced"], sessionDensity: ["compact", "comfortable", "detailed"],
  appActions: ["left", "right"], textDirection: ["auto", "rtl", "ltr"], toolDisplay: ["product", "technical"], pet: ["dragon", "cat", "fox"],
};
export function parseDesktopLayout(value: unknown): DesktopLayout {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Invalid Desktop layout.");
  const layout = value as DesktopLayout;
  if (Object.keys(layout).length !== 3 || !LAYOUT_PRESETS.includes(layout.preset) || ![1, 2, 3].includes(layout.columns)
    || !Array.isArray(layout.panes) || layout.panes.length < 1 || layout.panes.length > 4
    || !layout.panes.includes("agent") || layout.panes.some((pane) => !LAYOUT_PANES.includes(pane))
    || new Set(layout.panes).size !== layout.panes.length) throw new Error("Invalid Desktop layout.");
  return { preset: layout.preset, columns: layout.columns, panes: [...layout.panes] };
}
export function parseDesktopCustomization(value: unknown): Partial<DesktopCustomization> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Invalid Desktop customization.");
  const result: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(value)) {
    if (!Object.hasOwn(DEFAULT_CUSTOMIZATION, key)) throw new Error("Unknown Desktop customization key.");
    const field = key as keyof DesktopCustomization;
    const options = choices[field];
    let valid: boolean;
    if (field === "layout") { result[key] = item === null ? null : parseDesktopLayout(item); continue; }
    if (field === "layoutTemplates") {
      if (!Array.isArray(item) || item.length > 6) throw new Error("Invalid Desktop layout templates.");
      const templates = item.map((entry: unknown) => {
        if (!entry || typeof entry !== "object" || Array.isArray(entry)) throw new Error("Invalid Desktop layout template.");
        const template = entry as Record<string, unknown>;
        if (Object.keys(template).length !== 2 || typeof template.name !== "string" || !template.name.trim() || template.name.length > 40 || /[\u0000-\u001f\u007f]/.test(template.name)) throw new Error("Invalid Desktop layout template.");
        return { name: template.name, layout: parseDesktopLayout(template.layout) };
      });
      if (new Set(templates.map((template) => template.name)).size !== templates.length) throw new Error("Duplicate Desktop layout template.");
      result[key] = templates; continue;
    }
    if (options) valid = options.includes(item as string | number);
    else if (field === "chatFont" || field === "terminalFont") valid = typeof item === "string" && item.length <= 128 && /^[a-zA-Z0-9 ,_'"-]*$/.test(item);
    else if (field === "messageTransparency" || field === "petSize") valid = Number.isSafeInteger(item) && (item as number) >= (field === "petSize" ? 35 : 0) && (item as number) <= (field === "petSize" ? 150 : 100);
    else valid = typeof item === "boolean";
    if (!valid) throw new Error("Invalid Desktop customization value.");
    result[key] = item;
  }
  return result as Partial<DesktopCustomization>;
}
