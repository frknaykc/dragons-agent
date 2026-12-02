import { atom, computed } from "nanostores";
import { DEFAULT_CUSTOMIZATION, parseDesktopCustomization, type DesktopCustomization } from "../../src/desktop-appearance.js";

export { DEFAULT_CUSTOMIZATION, SCALE_STEPS } from "../../src/desktop-appearance.js";
export type { DesktopCustomization } from "../../src/desktop-appearance.js";
/** Undefined preserves the wire shape of legacy appearance until the first edit. */
export const customizationDraft = atom<Partial<DesktopCustomization> | undefined>(undefined);
export const customization = computed(customizationDraft, (draft) => ({ ...DEFAULT_CUSTOMIZATION, ...draft }));
export function setCustomization<K extends keyof DesktopCustomization>(key: K, value: DesktopCustomization[K]) {
  customizationDraft.set(parseDesktopCustomization({ ...customizationDraft.get(), [key]: value }));
}

type Palette = { background: string; surface: string; raised: string; foreground: string; "muted-foreground": string; signal: string; "accent-ink": string };
type Theme = { id: DesktopCustomization["theme"]; name: string; description: string; dark: Palette; light: Palette };
function palette(background: string, surface: string, raised: string, foreground: string, muted: string, signal: string, accentInk = signal): Palette {
  return { background, surface, raised, foreground, "muted-foreground": muted, signal, "accent-ink": accentInk };
}
const light = (signal: string, background = "#f7f8fa", foreground = "#20252b") => palette(background, "#ffffff", "#e9ecf1", foreground, "#596579", signal);
export const THEMES: readonly Theme[] = [
  { id: "dragon", name: "Dragon", description: "Neutral surfaces with a Ferrari red accent", dark: palette("#111111", "#1b1b1b", "#242424", "#e8e8e8", "#a3a3a3", "#FF2800", "#ff5434"), light: palette("#f7f7f7", "#ffffff", "#eaeaea", "#202020", "#595959", "#b22109") },
  { id: "dragons-blue", name: "Dragons Blue", description: "Cream on deep mission blue", dark: palette("#102860", "#153372", "#204286", "#ffe8ce", "#b0bfe0", "#ffe1b5"), light: light("#1649ad", "#f0f4ff") },
  { id: "nous", name: "Nous", description: "Cool charcoal with a blue accent", dark: palette("#0b1016", "#121a24", "#1b293a", "#e6edf3", "#a1adbd", "#79b3ff"), light: light("#1659b8") },
  { id: "github", name: "GitHub", description: "Familiar neutrals and leafy green", dark: palette("#0d1117", "#161b22", "#21262d", "#e6edf3", "#9da7b3", "#65ce7a"), light: light("#1a7334", "#ffffff") },
  { id: "catppuccin", name: "Catppuccin", description: "Soothing pastels — Latte and Mocha", dark: palette("#1e1e2e", "#262638", "#363649", "#cdd6f4", "#b4b8d3", "#cba6f7"), light: palette("#eff1f5", "#e6e9ef", "#dce0e8", "#4c4f69", "#595d75", "#8839ef", "#762bd4") },
  { id: "everforest", name: "Everforest", description: "Warm forest greens and soft neutrals", dark: palette("#2d353b", "#343f44", "#425047", "#d3c6aa", "#b5c3b4", "#a7c080", "#b5d08c"), light: palette("#fdf6e3", "#f3ead3", "#e6e2cc", "#3e514b", "#506458", "#536d25", "#4b641e") },
  { id: "solarized", name: "Solarized", description: "Balanced teal with golden accents", dark: palette("#002b36", "#073642", "#154552", "#cad4d3", "#a4b1b1", "#e5b84b"), light: palette("#fdf6e3", "#eee8d5", "#e2dcc8", "#40575f", "#495f66", "#896600", "#775900") },
  { id: "classic", name: "Classic", description: "Gold on navy, terminal inspired", dark: palette("#19192b", "#222236", "#343247", "#fff6d5", "#c0b88e", "#e7b83c"), light: light("#806000", "#fff9e6") },
  { id: "midnight", name: "Midnight", description: "Deep blue-violet with cool accents", dark: palette("#09091b", "#14142d", "#242347", "#ddd7ff", "#aaa3cf", "#b2a2ff"), light: light("#6843c1", "#f5f2ff") },
  { id: "ember", name: "Ember", description: "Warm bronze and forge tones", dark: palette("#1b0d05", "#2a170b", "#402719", "#ffdbb2", "#c6a284", "#ffaf6d"), light: light("#994000", "#fff5e9") },
  { id: "mono", name: "Mono", description: "Clean grayscale, minimal and focused", dark: palette("#0f0f0f", "#191919", "#292929", "#eeeeee", "#aaaaaa", "#dddddd"), light: light("#333333", "#ffffff", "#171717") },
  { id: "slate", name: "Slate", description: "Cool slate blue for focused work", dark: palette("#0c1118", "#17212e", "#253348", "#d6dee9", "#a2aec0", "#90b4ed"), light: light("#3a5c8c", "#f2f5f9") },
  { id: "cyberpunk", name: "Cyberpunk", description: "Neon green on a near-black canvas", dark: palette("#030b04", "#08160b", "#14331b", "#a5ffb1", "#77b982", "#00f04c"), light: light("#006823", "#edfff0") },
];
export function resolvedPalette(value: DesktopCustomization, systemDark: boolean) {
  const mode = value.mode === "system" ? systemDark ? "dark" : "light" : value.mode;
  return { mode, palette: THEMES.find((theme) => theme.id === value.theme)![mode] };
}
