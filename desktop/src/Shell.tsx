import { Badge } from "./components/ui/badge.js";
import { ToggleGroup, ToggleGroupItem } from "./components/ui/toggle-group.js";
import { EmptyState } from "./components/ui/empty.js";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "./components/ui/collapsible.js";
import { Popover, PopoverContent, PopoverTrigger } from "./components/ui/popover.js";
import { navigatePane as openPane } from "./ConversationChrome.js";
import { useStore } from "@nanostores/react";
import { useEffect, useRef, type ReactNode } from "react";
import { Plus, Server, SquarePlus, Upload, UserRound, Users, X } from "lucide-react";
import { Button } from "./components/ui/button.js";
import { isWorkspacePage, presentation, profileDialogOpen, sidebarExpanded } from "./presentation.js";
import { ShellPanels } from "./ShellPanels.js";
import { RightSidebarTabs, WorkspaceIdentity, isRightSidebarPane } from "./RightSidebar.js";
import { SidebarSessions } from "./SidebarSessions.js";
import { ProfileDialog } from "./ProfileDialog.js";
import { ToolsNavigation } from "./ToolsGallery.js";
import "./workspace-navigation.css";

function ProfileStrip({ onWorkspace }: { onWorkspace: () => void }) {
  const profiles = useStore(presentation.profiles);
  const activity = useStore(presentation.activity);
  // Built-in identity only: missing metadata must not claim a connected/active profile.
  const names = ["default", ...(profiles?.names.filter((name) => name !== "default") ?? [])];
  return <div className="profile-header profile-strip" aria-label="Profiles">
      <ToggleGroup type="single" className="profile-chips" aria-label="Switch profile" value={profiles?.current ?? ""} onValueChange={value => {
        const name = value || profiles?.current;
        if (!name || !profiles?.names.includes(name) || activity.busy || activity.stopped) return;
        if (name === profiles.current) { onWorkspace(); openPane("profiles"); return; }
        document.querySelector<HTMLButtonElement>(`#profiles-list [data-profile-name="${name}"]`)?.click();
      }}>
        {names.map((name) => <ToggleGroupItem variant="outline" key={name} value={name} className={`profile-chip profile-color-${Array.from(name).reduce((sum, c) => sum + c.charCodeAt(0), 0) % 6}`}
          aria-label={`Switch to profile ${name}`} title={`${name}${!profiles?.names.includes(name) ? " · profile connection not loaded" : name === profiles.current ? " · active" : " · reopen workspace"}`}
          disabled={!profiles?.names.includes(name) || activity.busy || activity.stopped}>{name.slice(0, 1).toUpperCase()}</ToggleGroupItem>)}
      </ToggleGroup>
    <div className="profile-actions" aria-label="Profile actions">
      <Button variant="ghost" size="icon-xs" className="icon-button" aria-label="Import profiles" title="Import profiles — not available in Desktop yet" disabled><Upload size="var(--icon-sm)" aria-hidden="true" /></Button>
      <Button variant="ghost" size="icon-xs" className="icon-button" aria-label="New profile" title="New profile" disabled={activity.busy || activity.stopped} onClick={() => { onWorkspace(); profileDialogOpen.set(true); }}><Plus size="var(--icon-sm)" aria-hidden="true" /></Button>
      <Button variant="ghost" size="icon-xs" className="icon-button" aria-label="Manage profiles" title="Manage profiles" disabled={activity.busy || activity.stopped} onClick={() => { onWorkspace(); openPane("profiles"); }}><Users size="var(--icon-sm)" aria-hidden="true" /></Button>
    </div>
  </div>;
}

export function ProfileMenu({ onWorkspace = () => {} }: { onWorkspace?: () => void }) {
  const profiles = useStore(presentation.profiles);
  return <div className="rail-profile"><Popover>
    <PopoverTrigger asChild><Button variant="ghost" size="icon" aria-label={profiles ? `Active profile: ${profiles.current}` : "Default profile · connection not loaded"}
      title={profiles ? `Active profile: ${profiles.current}` : "Default profile · connection not loaded"}>
      <UserRound size="var(--icon-md)" aria-hidden="true" /><Badge variant="secondary" className="profile-initial" aria-hidden="true">{(profiles?.current ?? "default").slice(0, 1).toUpperCase()}</Badge>
    </Button></PopoverTrigger>
    <PopoverContent side="right" align="end" className="profile-popover" aria-label="Profile actions" onInteractOutside={event => { if (profileDialogOpen.get()) event.preventDefault(); }}><ProfileStrip onWorkspace={onWorkspace} />
      <Button variant="ghost" className="icon-button" aria-label="Manage gateway" title="Manage gateway — not available in Desktop yet" disabled><Server size="var(--icon-md)" aria-hidden="true" />Manage gateway</Button>
    </PopoverContent>
  </Popover></div>;
}

export function Sidebar({ children, onManagementTarget }: { children: ReactNode; onManagementTarget?: (node: HTMLDivElement | null) => void }) {
  const current = useStore(presentation.currentSession);
  const pane = useStore(presentation.pane);

  useEffect(() => {
    // Observe attachment; never overwrite the controller-owned New session handler.
    if (current) { presentation.showPane(null); sidebarExpanded.set(false); }
  }, [current]);
  const management = pane === "bots" || pane === "automation";
  return <aside id="session-sidebar" className="workspace-sidebar" aria-label={pane === "bots" ? "Bot navigation" : pane === "automation" ? "Schedule navigation" : "Session navigation"}>
    <div className="session-navigation-content" hidden={management}>

    <SidebarSessions newSession={<Button variant="secondary" id="create" className="new-session"><SquarePlus size="var(--icon-md)" aria-hidden="true" />New session</Button>} />
    <Collapsible className="sidebar-destinations"><CollapsibleTrigger type="button">Workspace tools</CollapsibleTrigger><CollapsibleContent forceMount className="persistent-disclosure">{children}</CollapsibleContent></Collapsible>
    </div>
    <div className="management-sidebar-slot" ref={onManagementTarget} hidden={!management} />

  </aside>;
}

export function Inspector({ children, sidebarTarget, docked = false }: { children: ReactNode; sidebarTarget?: HTMLElement | null; docked?: boolean }) {
  const pane = useStore(presentation.pane);
  const close = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (pane && pane !== "statistics" && document.activeElement?.getAttribute("role") !== "tab" && !document.activeElement?.closest(".navigation-rail, .window-titlebar")) close.current?.focus();
  }, [pane]);
  const page = isWorkspacePage(pane);
  const title = pane === "extensions" ? "Tools" : pane === "automation" ? "Schedules" : pane;
  const contentSidebar = isRightSidebarPane(pane);
  return <><ProfileDialog /><aside id="workspace-inspector" className={`inspector${page ? " workspace-page-content" : ""}${contentSidebar ? " content-sidebar" : ""}`} aria-label="Workspace panes" hidden={!docked && (!pane || pane === "tools")}>
    <div className="inspector-heading" hidden={pane === "library" || pane === "statistics"}>{["extensions", "plugins", "skills", "mcp"].includes(pane ?? "") ? <ToolsNavigation onNavigate={openPane} /> : <span>{contentSidebar ? "Workspace" : `Workspace / ${title}`}</span>}<Button variant="ghost" size="icon" ref={close} className="icon-button" aria-label="Close workspace pane" title="Back to conversation"
      onClick={() => { presentation.showPane(null); document.getElementById("prompt")?.focus(); }}><X size="var(--icon-md)" aria-hidden="true" /></Button></div>
    <ShellPanels onNavigate={openPane} sidebarTarget={sidebarTarget} />
    {docked && (!pane || pane === "tools") && <EmptyState className="layout-inspector-empty" title="Workspace inspector" description="Choose a workspace view. Files and review remain read-only."><Button variant="outline" type="button" onClick={() => openPane("files")}>Open Files</Button><Button variant="outline" type="button" onClick={() => openPane("git")}>Open Review</Button></EmptyState>}
    {isRightSidebarPane(pane) && <><WorkspaceIdentity /><RightSidebarTabs onNavigate={openPane} /></>}
    <div hidden={!pane || pane === "tools" || pane === "terminal" || pane === "library" || pane === "extensions" || pane === "layout" || pane === "new-profile" || pane === "bots" || pane === "memory" || pane === "skills" || pane === "context" || pane === "automation" || pane === "statistics"}>{children}</div>
  </aside></>;
}
