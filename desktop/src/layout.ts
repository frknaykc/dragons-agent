import type { CSSProperties } from "react";
import type { DesktopLayout } from "../../src/desktop-appearance.js";

export type LayoutPane = DesktopLayout["panes"][number];
export const PANE_LABELS: Record<LayoutPane, string> = { sessions: "Sessions", agent: "Conversation", inspector: "Workspace inspector", terminal: "Terminal output" };
export const PRESETS: { name: string; layout: DesktopLayout }[] = [
  { name: "Default", layout: { preset: "default", columns: 3, panes: ["sessions", "agent", "inspector"] } },
  { name: "Basic", layout: { preset: "basic", columns: 2, panes: ["sessions", "agent"] } },
  { name: "Focus", layout: { preset: "focus", columns: 1, panes: ["agent"] } },
  { name: "Terminal deck", layout: { preset: "terminal-deck", columns: 2, panes: ["sessions", "agent", "terminal"] } },
  { name: "Quad", layout: { preset: "quad", columns: 2, panes: ["sessions", "agent", "terminal", "inspector"] } },
];
export function moveLayoutPane(layout: DesktopLayout, from: LayoutPane, to: LayoutPane): DesktopLayout {
  const panes = [...layout.panes];
  const source = panes.indexOf(from); const target = panes.indexOf(to);
  if (source < 0 || target < 0 || source === target) return layout;
  panes.splice(source, 1); panes.splice(target, 0, from);
  return { ...layout, preset: "custom", panes };
}
/** Fixed allowlisted pane names only; CSS placement never reparents controller nodes. */
export function layoutStyle(layout: DesktopLayout): CSSProperties {
  const columns = Math.min(layout.columns, layout.panes.length);
  const rows = Math.ceil(layout.panes.length / columns);
  const widths = Array.from({ length: columns }, (_, index) => layout.panes[index] === "sessions" ? "minmax(180px, .55fr)" : layout.panes[index] === "agent" ? "minmax(280px, 1.7fr)" : "minmax(220px, 1fr)");
  const style: Record<string, string> = { "--layout-columns": widths.join(" "), "--layout-rows": `${Array.from({ length: rows }, () => "minmax(0, 1fr) auto").join(" ")} auto` };
  for (const [index, pane] of layout.panes.entries()) {
    const row = Math.floor(index / columns) * 2 + 1;
    const column = index % columns + 1;
    const lastAlone = index === layout.panes.length - 1 && index % columns === 0;
    style[`--layout-${pane}-column`] = lastAlone ? "1 / -1" : String(column);
    style[`--layout-${pane}-row`] = `${row} / span 2`;
    if (pane === "agent") {
      style["--layout-chat-row"] = String(row);
      style["--layout-composer-row"] = String(row + 1);
    }
  }
  return style as CSSProperties;
}
