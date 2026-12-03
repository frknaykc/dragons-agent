import { Badge } from "./components/ui/badge.js";
import { Tabs, TabsList, TabsTrigger } from "./components/ui/tabs.js";
import { useStore } from "@nanostores/react";
import { useEffect, useRef } from "react";
import { Files, GitBranch, GitCompareArrows, PanelRight } from "lucide-react";
import { Button } from "./components/ui/button.js";
import { presentation } from "./presentation.js";
import { navigatePane } from "./ConversationChrome.js";
import "./right-sidebar.css";

export const isRightSidebarPane = (pane: string | null) => pane === "files" || pane === "git" || pane === "branch";
const tabs = [["files", "Files", Files], ["git", "Review", GitCompareArrows], ["branch", "Branch", GitBranch]] as const;

export function WorkspaceIdentity() {
  const activity = useStore(presentation.activity);
  const session = useStore(presentation.currentSession);
  return <div className="inspector-workspace-identity"><span>Launch workspace</span><Badge variant="secondary" className="inspector-session-state" data-attached={!!session && !activity.stopped}><i aria-hidden="true" />{activity.stopped ? "Disconnected" : session ? "Session attached" : "No session"}</Badge></div>;
}

export function RightSidebarToggle() {
  const pane = useStore(presentation.pane);
  const activity = useStore(presentation.activity);
  const last = useRef("files");
  const open = isRightSidebarPane(pane);
  useEffect(() => { if (open && pane) last.current = pane; }, [open, pane]);
  return <Button variant="ghost" size="icon" type="button" id="right-sidebar-toggle" className="icon-button" title={open ? "Close right sidebar" : "Open right sidebar"}
    aria-label={open ? "Close right sidebar" : "Open right sidebar"} aria-controls="workspace-inspector" aria-expanded={open}
    disabled={activity.stopped} onClick={() => open ? presentation.showPane(null) : navigatePane(last.current)}>
    <PanelRight size="var(--icon-md)" aria-hidden="true" />
  </Button>;
}

export function RightSidebarTabs({ onNavigate }: { onNavigate: (name: string) => void }) {
  const pane = useStore(presentation.pane);
  const activity = useStore(presentation.activity);
  return <Tabs value={pane ?? ""} onValueChange={onNavigate}>
    <TabsList className="right-sidebar-tabs" aria-label="Right sidebar">{tabs.map(([name, label, Icon]) =>
      <TabsTrigger key={name} value={name} id={`right-tab-${name}`} aria-controls={`${name}-pane`} disabled={activity.stopped}>
        <Icon size="var(--icon-sm)" aria-hidden="true" />{label}
      </TabsTrigger>)}</TabsList>
  </Tabs>;
}
