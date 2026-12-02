import { navigatePane } from "./ConversationChrome.js";
import { useEffect, useState } from "react";
import { useStore } from "@nanostores/react";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "./components/ui/command.js";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DialogTrigger,
} from "./components/ui/dialog.js";
import { Button } from "./components/ui/button.js";
import { EmptyState } from "./components/ui/empty.js";
import { SnapshotFork } from "./SnapshotFork.js";

import { NavLink, useLocation, useNavigate } from "react-router";
import { MotionConfig } from "motion/react";
import { Command as CommandIcon, X } from "lucide-react";

import { Workspace } from "./Workspace.js";
import { compactLayout, hudMode, presentation, sidebarCollapsed, sidebarExpanded, sidebarRight } from "./presentation.js";

import { Settings } from "./Settings.js";
import { invalidateDesktopSettings, loadDesktopSettings } from "./preferences.js";
import { ToastNotifications } from "./ToastNotifications.js";
import { WindowTitlebar } from "./WindowTitlebar.js";
import { NavigationRail } from "./NavigationRail.js";
import { AppearanceEffects, DesktopPet } from "./AppearanceEffects.js";
import { ProviderConnectionEffects } from "./provider-connections.js";

const panes = ["Board", "Tools", "Files", "Git", "Sessions", "Profiles", "Tasks", "MCP", "Providers", "Skills", "Automation", "Memory", "Statistics"];


function CommandMenu() {
  const [open, setOpen] = useState(false);
  const navigate = useNavigate();
  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault(); setOpen((value) => !value);
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, []);
  const choose = (path: string, pane?: string) => {
    setOpen(false); navigate(path);
    if (path === "/" && !pane) presentation.showPane(null);
    if (pane === "tools") presentation.showPane("extensions");
    else if (pane === "statistics") presentation.showPane(pane);
    else if (pane) requestAnimationFrame(() => navigatePane(pane));
  };
  return <Dialog open={open} onOpenChange={setOpen}>
    <DialogTrigger asChild><Button variant="ghost" size="icon" className="command-trigger icon-button" aria-label="Commands" title="Commands · ⌘K / Ctrl+K"><CommandIcon size="var(--icon-md)" aria-hidden="true" /></Button></DialogTrigger>
    <DialogContent className="command-dialog">
      <div className="dialog-heading"><DialogTitle>Go to</DialogTitle><DialogClose variant="ghost" size="icon" aria-label="Close commands"><X size="var(--icon-md)" /></DialogClose></div>
      <DialogDescription className="muted">Navigate this window. Commands here do not run tools.</DialogDescription>
      <Command label="Desktop navigation"><CommandInput placeholder="Find a pane…" autoFocus />
        <CommandList><CommandEmpty><EmptyState size="compact" description="No matching pane." /></CommandEmpty>
          <CommandItem onSelect={() => choose("/")}>Conversation</CommandItem>
          <CommandItem onSelect={() => choose("/preferences")}>Desktop preferences</CommandItem>
          <CommandGroup heading="Workspace panes">{panes.map((pane) => <CommandItem key={pane} onSelect={() => choose("/", pane.toLowerCase())}>{pane}</CommandItem>)}</CommandGroup>
        </CommandList>
      </Command>
    </DialogContent>
  </Dialog>;
}

export function App() {
  const location = useLocation();
  const navigate = useNavigate();
  const pane = useStore(presentation.pane);
  const compact = useStore(compactLayout);
  const expanded = useStore(sidebarExpanded);
  const right = useStore(sidebarRight);
  const hud = useStore(hudMode);
  const collapsed = useStore(sidebarCollapsed);
  useEffect(() => {
    void loadDesktopSettings();
    const unsubscribe = presentation.activity.listen((state) => { if (state.stopped) invalidateDesktopSettings(); });
    return () => { unsubscribe(); invalidateDesktopSettings(); };
  }, []);
  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && !event.altKey && !event.shiftKey && event.key.toLowerCase() === "n") {
        event.preventDefault();
        const draft = document.getElementById("prompt") as HTMLTextAreaElement | null;
        const button = document.getElementById("create") as HTMLButtonElement | null;
        // Never discard a draft or interrupt an active run with a global shortcut.
        if (location.pathname === "/" && !draft?.value.trim() && button && !button.disabled) button.click();
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [location.pathname]);
  const isWorkspace = location.pathname === "/";
  const secondary = isWorkspace && !["extensions", "library", "skills", "mcp", "memory", "layout", "terminal", "profiles", "statistics"].includes(pane ?? "");
  return <MotionConfig reducedMotion="user">
    <AppearanceEffects />
    <ProviderConnectionEffects />
    <div className={`desktop-app${compact ? " compact" : ""}${expanded ? " sidebar-expanded" : ""}${right ? " sidebar-right" : ""}${hud ? " hud-mode" : ""}${collapsed ? " sidebar-collapsed" : ""}`}>
      <WindowTitlebar secondary={secondary} workspace={isWorkspace}><CommandMenu /></WindowTitlebar>
      <Button asChild variant="outline" className="skip-link"><NavLink to="/" onClick={() => {
        presentation.showPane(null);
        requestAnimationFrame(() => document.getElementById("prompt")?.focus());
      }}>Skip to coding request</NavLink></Button>
      <NavigationRail preferences={!isWorkspace} onWorkspace={() => navigate("/")} />
      {/* Never unmount the controller's DOM island on hash navigation. */}
      <div id="desktop-workspace" className={`workspace-route${secondary ? "" : " no-secondary-sidebar"}`} aria-label="Workspace" hidden={!isWorkspace}><Workspace visible={isWorkspace} secondary={secondary} historyRouteKey={location.key} /></div>
      {!isWorkspace && <div className="preferences-route">
        {location.pathname === "/preferences" ? <Settings /> : <section className="preferences"><h1 id="missing-page">Page not found</h1>
          <EmptyState aria-labelledby="missing-page"><Button asChild variant="link"><NavLink to="/">Return to workspace</NavLink></Button></EmptyState></section>}
      </div>}
      <SnapshotFork routeKey={location.key} visible={isWorkspace} />
      <ToastNotifications />
      <DesktopPet />
    </div>
  </MotionConfig>;
}
