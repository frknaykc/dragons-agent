import { useEffect, useRef, useState, type ReactNode } from "react";
import { useStore } from "@nanostores/react";
import { useLocation, useNavigate } from "react-router";
import { ArrowLeft, ArrowRight, PanelLeft } from "lucide-react";
import { Button } from "./components/ui/button.js";
import { presentation, sidebarCollapsed, sidebarExpanded } from "./presentation.js";
import { navigatePane } from "./ConversationChrome.js";
import { RightSidebarToggle } from "./RightSidebar.js";
import "./window-titlebar.css";

type View = { path: string; pane: string | null };
const sameView = (a: View, b: View) => a.path === b.path && a.pane === b.pane;

/** Bounded view history only: never browser history, session attachment or execution. */
export function WindowTitlebar({ secondary, workspace, children }: { secondary: boolean; workspace: boolean; children?: ReactNode }) {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const pane = useStore(presentation.pane);
  const collapsed = useStore(sidebarCollapsed);
  const expanded = useStore(sidebarExpanded);
  const history = useRef<{ entries: View[]; index: number }>({ entries: [], index: -1 });
  const [position, setPosition] = useState({ index: -1, length: 0 });
  useEffect(() => {
    if (pathname !== "/" && pathname !== "/preferences") return;
    const next = { path: pathname, pane: pathname === "/" ? pane : null };
    const state = history.current;
    const current = state.entries[state.index];
    if (current && sameView(current, next)) return;
    state.entries = [...state.entries.slice(0, state.index + 1), next].slice(-50);
    state.index = state.entries.length - 1;
    setPosition({ index: state.index, length: state.entries.length });
  }, [pathname, pane]);
  const move = (delta: number) => {
    const state = history.current;
    const next = state.entries[state.index + delta];
    if (!next) return;
    const target = next.path === "/" && next.pane ? document.getElementById(`tab-${next.pane}`) : null;
    // A disabled controller must not silently consume a history entry.
    if (target instanceof HTMLButtonElement && target.disabled) return;
    state.index += delta;
    setPosition({ index: state.index, length: state.entries.length });
    navigate(next.path);
    if (next.path === "/") {
      if (next.pane) navigatePane(next.pane);
      else presentation.showPane(null);
    }
    sidebarExpanded.set(false);
  };
  // Native controls are still owned by Electron; reserve their area on macOS only.
  const macOS = typeof navigator !== "undefined" && /Mac/.test(navigator.platform);
  return <header className={`window-titlebar${macOS ? " macos-titlebar" : ""}`} aria-label="Window navigation">
    <div className="titlebar-controls">
      <Button variant="ghost" size="icon" className="icon-button" aria-label="Go back" title="Go back" disabled={position.index <= 0} onClick={() => move(-1)}><ArrowLeft size="var(--icon-md)" aria-hidden="true" /></Button>
      <Button variant="ghost" size="icon" className="icon-button" aria-label="Go forward" title="Go forward" disabled={position.index + 1 >= position.length} onClick={() => move(1)}><ArrowRight size="var(--icon-md)" aria-hidden="true" /></Button>
      <Button variant="ghost" size="icon" className="icon-button sidebar-toggle" aria-label="Toggle sidebar" title="Toggle sidebar" disabled={!secondary} aria-controls="session-sidebar" aria-expanded={secondary && expanded} onClick={() => sidebarExpanded.set(!expanded)}><PanelLeft size="var(--icon-md)" aria-hidden="true" /></Button>
      <Button variant="ghost" size="icon" className="icon-button desktop-sidebar-toggle" aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"} title={collapsed ? "Expand sidebar" : "Collapse sidebar"} disabled={!secondary} aria-controls="session-sidebar" aria-expanded={secondary && !collapsed} onClick={() => sidebarCollapsed.set(!collapsed)}><PanelLeft size="var(--icon-md)" aria-hidden="true" /></Button>
    </div>
    <div className="titlebar-spacer" />
    <div className="titlebar-controls">{children}{workspace && <RightSidebarToggle />}</div>
  </header>;
}
