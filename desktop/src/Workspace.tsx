import { PanelResize } from "./PanelResize.js";
import { Label } from "./components/ui/label.js";
import { WorkspaceRows, WorkspaceOptions, KanbanColumns, WorkspaceNotice } from "./WorkspaceCollections.js";
import { workspaceView } from "./workspace-view.js";
import { Badge } from "./components/ui/badge.js";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "./components/ui/tabs.js";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "./components/ui/collapsible.js";
import { memo, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useStore } from "@nanostores/react";
import { Button } from "./components/ui/button.js";
import { Input } from "./components/ui/input.js";
import { NativeSelect } from "./components/ui/native-select.js";
import { Chat } from "./Chat.js";
import { isWorkspacePage, presentation, sidebarCollapsed, sidebarRight } from "./presentation.js";
import { PromptInput, ModelSelector, Confirmation } from "./components/ai-elements/composer.js";
import { Chat as ChatViewport } from "./components/ai-elements/conversation.js";
import { Inspector, Sidebar } from "./Shell.js";
import { ComposerShortcuts, ComposerWorkspace, StatusMetadata, navigatePane } from "./ConversationChrome.js";
import { ComposerContext } from "./ComposerContext.js";
import { ImportedHistory } from "./ImportedHistory.js";
import { WorkspaceReadRoute } from "./workspace-route.js";
import { SessionConfiguration } from "./SessionConfiguration.js";
import { FilesInspector, ReviewInspector } from "./InspectorPanels.js";
import { customization } from "./appearance.js";
import { layoutStyle, PRESETS } from "./layout.js";
import { LayoutTerminal } from "./LayoutTerminal.js";
import { notify } from "./ToastNotifications.js";
import { hasSettingsDraft } from "./preferences.js";
import { PixelBackground } from "./PixelBackground.js";

let started = false;
/** Stable DOM island: the existing bounded controller owns controls/panes, React owns the chat. */
export const Workspace = memo(function Workspace({ visible = true, secondary = true, historyRouteKey = "standalone" }: { visible?: boolean; secondary?: boolean; historyRouteKey?: string }) {
  const pane = useStore(presentation.pane);
  const right = useStore(sidebarRight);
  const collapsed = useStore(sidebarCollapsed);
  const appearance = useStore(customization);
  const selectedLayout = appearance.interfaceMode === "simple" ? PRESETS[1]!.layout : appearance.layout;
  // Explicit pane navigation stays available even when a template omits the inspector.
  const layout = selectedLayout && pane && pane !== "tools" && !isWorkspacePage(pane) && !selectedLayout.panes.includes("inspector")
    ? { ...selectedLayout, columns: Math.max(2, selectedLayout.columns) as 2 | 3, panes: [...selectedLayout.panes, "inspector" as const] } : selectedLayout;
  const arranged = !!layout && !isWorkspacePage(pane);
  const conversation = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const chat = conversation.current;
    const body = chat?.closest<HTMLElement>(".workspace-body");
    if (!chat || !body || typeof ResizeObserver === "undefined") return;
    // Classic scrollbars consume content width; overlay scrollbars consume none.
    const align = () => body.style.setProperty("--chat-gutter", `${chat.offsetWidth - chat.clientWidth}px`);
    align();
    const observer = new ResizeObserver(align);
    observer.observe(chat);
    return () => observer.disconnect();
  }, []);
  const [sidebarTarget, setSidebarTarget] = useState<HTMLDivElement | null>(null);
  useEffect(() => {
    if (started) return;
    started = true;
    window.dragonsWorkspace = workspaceView;
    window.dragonsPresentation = { ...presentation, notify, hasSettingsDraft };
    void import("../renderer.js").catch(() => {
      presentation.status({ busy: false, stopped: true });
      workspaceView.notice("error", "destructive", "Desktop controls could not start. Restart the application.");
    });
  }, []);
  return <WorkspaceReadRoute value={visible ? historyRouteKey : null}><Tabs value={pane ?? ""} onValueChange={navigatePane} orientation="vertical" asChild><div className={`workspace pixel-surface${isWorkspacePage(pane) ? " workspace-page" : ""}${arranged ? " arranged-workspace" : ""}`} data-layout-sessions={layout?.panes.includes("sessions")} data-layout-preset={layout?.preset} style={arranged ? layoutStyle(layout!) : undefined}>
<PixelBackground active={visible} />
<PanelResize kind="sidebar" reverse={right} enabled={visible && secondary && !collapsed && !arranged} side={<Sidebar onManagementTarget={setSidebarTarget}><TabsList className="pane-tabs" aria-label="Workspace pane tabs">
<TabsTrigger value="board" id="tab-board" aria-controls="kanban-board">Board</TabsTrigger>
<TabsTrigger value="files" id="tab-files" aria-controls="files-pane">Files</TabsTrigger>
<TabsTrigger value="git" id="tab-git" aria-controls="git-pane">Git</TabsTrigger>
<TabsTrigger value="branch" id="tab-branch" aria-controls="branch-pane">Branch</TabsTrigger>
<TabsTrigger value="sessions" id="tab-sessions" aria-controls="sessions-pane">Sessions</TabsTrigger>
<TabsTrigger value="profiles" id="tab-profiles" aria-controls="profiles-pane">Profiles</TabsTrigger>
<TabsTrigger value="tasks" id="tab-tasks" aria-controls="tasks-pane">Tasks</TabsTrigger>
<TabsTrigger value="mcp" id="tab-mcp" aria-controls="mcp-pane">MCP</TabsTrigger>
<TabsTrigger value="providers" id="tab-providers" aria-controls="providers-pane">Providers</TabsTrigger>
<TabsTrigger value="skills" id="tab-skills" aria-controls="skills-pane">Skills</TabsTrigger>
<TabsTrigger value="automation" id="tab-automation" aria-controls="automation-pane">Automation</TabsTrigger>
<TabsTrigger value="memory" id="tab-memory" aria-controls="memory-pane">Memory</TabsTrigger>
</TabsList><Button variant="ghost" type="button" onClick={() => navigatePane("tools")}>Tool activity in conversation</Button></Sidebar>}>
<div className="workspace-body">
<SessionConfiguration>
<section aria-label="Session setup" className="setup">
<Label>Provider<NativeSelect id="provider"><WorkspaceOptions field="provider" /></NativeSelect></Label>
<ModelSelector />

<Label>Session ID<Input id="resume-id" maxLength={128} placeholder="Saved session ID" /></Label>
<Button variant="outline" id="resume">Resume</Button>
<Button variant="outline" id="refresh">Refresh status</Button>
</section>
<p id="model-help" className="setup-help">Choose or enter a model for your next session.</p>
<WorkspaceNotice id="model-status" className="setup-help" />
<WorkspaceNotice id="session" initial="No session attached." initialKind="empty" />
<section className="reasoning-setup" aria-label="Attached session reasoning">
<Label>Session reasoning<NativeSelect id="reasoning" disabled aria-describedby="reasoning-status"><WorkspaceOptions field="reasoning" /></NativeSelect></Label>
<Button variant="outline" id="apply-reasoning" disabled>Apply reasoning</Button>
<WorkspaceNotice id="reasoning-status" initial="Create or resume a session to choose reasoning for its next run." />
</section>
<Collapsible className="update-settings"><CollapsibleTrigger type="button">Desktop updates</CollapsibleTrigger><CollapsibleContent forceMount className="persistent-disclosure"><section className="setup" aria-label="Desktop updates">
<WorkspaceNotice id="update-status" initial="Update status unavailable." />
<Button variant="outline" id="update-check" disabled>Check update</Button>
<Button variant="outline" id="update-prepare" disabled>Prepare candidate</Button>
<Button variant="outline" id="update-cancel" disabled>Cancel update operation</Button>
</section></CollapsibleContent></Collapsible>
</SessionConfiguration>
<main>
<PanelResize kind="inspector" reverse enabled={visible && !!pane && pane !== "tools" && !isWorkspacePage(pane) && !arranged} side={<Inspector sidebarTarget={sidebarTarget} docked={arranged && layout!.panes.includes("inspector")}><TabsContent value="board" forceMount asChild><section hidden={pane !== "board"} id="kanban-board" aria-labelledby="tab-board" aria-label="Workspace Kanban board">
<div className="kanban-heading"><h2>Workspace board</h2><Button variant="outline" type="button" id="kanban-refresh">Refresh board</Button></div>
<WorkspaceNotice id="kanban-status" initial="Refresh to load tasks across profiles." />
<div id="kanban-columns" className="kanban-columns" aria-label="Kanban task columns"><KanbanColumns /></div>
<p className="setup-help">View only. Use /kanban in the conversation to change tasks; refresh to see other profiles' changes.</p>
</section></TabsContent>
<FilesInspector /><ReviewInspector /><TabsContent value="branch" forceMount asChild><section hidden={pane !== "branch"} id="branch-pane" aria-labelledby="right-tab-branch" aria-label="Branch"><h2>Branch</h2>
<WorkspaceNotice id="git-branches-status" initial="Select Branch to inspect local branches." />
<Button variant="outline" type="button" id="git-branches-refresh">Refresh branches</Button><div id="git-branches-list" role="list" aria-label="Local branches"><WorkspaceRows name="git-branches-list" /></div>
<h3>Isolated worktrees</h3><WorkspaceNotice id="git-worktrees-status" initial="Select Refresh worktrees to inspect registered siblings." />
<Button variant="outline" type="button" id="git-worktrees-refresh">Refresh worktrees</Button><div id="git-worktrees-list" role="list" aria-label="Isolated worktrees"><WorkspaceRows name="git-worktrees-list" /></div>
<p className="setup-help">Read-only bounded diffs and registered isolated worktree names. Untracked diffs, staging, worktree creation or selection, and process controls are not available in this panel.</p>
</section></TabsContent><TabsContent value="sessions" forceMount asChild><section hidden={pane !== "sessions"} id="sessions-pane" aria-labelledby="tab-sessions" aria-label="Saved workspace sessions"><h2>Saved sessions</h2>
<WorkspaceNotice id="sessions-status" initial="Select Sessions to discover saved sessions in this local workspace." />
<Button variant="outline" type="button" id="sessions-refresh">Refresh sessions</Button><div id="sessions-list" role="list" aria-label="Saved sessions"><WorkspaceRows name="sessions-list" /></div>
<p className="setup-help">Local workspace and current profile only. Use the sidebar session menu to organize or delete saved conversations. The attached session cannot be deleted.</p>
</section></TabsContent><TabsContent value="profiles" forceMount asChild><section hidden={pane !== "profiles"} id="profiles-pane" aria-labelledby="tab-profiles" aria-label="Local Desktop profiles"><h2>Desktop profiles</h2>
<WorkspaceNotice id="profiles-status" initial="Select Profiles to list local profiles." />
<Button variant="outline" type="button" id="profiles-refresh">Refresh profiles</Button><div id="profiles-list" role="list" aria-label="Local profile names"><WorkspaceRows name="profiles-list" /></div>
<p className="setup-help">Select an existing profile to reopen this workspace with that profile. Save or clear drafts first. No credential or directory data is shown. Create profiles with /profile create &lt;name&gt; in the conversation.</p>
</section></TabsContent><TabsContent value="tasks" forceMount asChild><section hidden={pane !== "tasks"} id="tasks-pane" aria-labelledby="tab-tasks" aria-label="Session background tasks"><h2>Background tasks</h2>
<WorkspaceNotice id="tasks-status" initial="Create or resume a session to see its background tasks." />
<Button variant="outline" type="button" id="tasks-refresh">Refresh tasks</Button><div id="tasks-list" role="list" aria-label="Background task status"><WorkspaceRows name="tasks-list" /></div>
<p className="setup-help">This session only; task IDs, states and creation times. Prompt bodies, reports, errors and OS processes are not displayed. Use the conversation to manage tasks.</p>
</section></TabsContent><TabsContent value="mcp" forceMount asChild><section hidden={pane !== "mcp"} id="mcp-pane" aria-labelledby="tab-mcp" aria-label="MCP server status"><h2>MCP servers</h2>
<WorkspaceNotice id="mcp-status" initial="Select MCP to see configured server status." />
<Button variant="outline" type="button" id="mcp-refresh">Refresh MCP</Button><div id="mcp-list" role="list" aria-label="MCP servers"><WorkspaceRows name="mcp-list" /></div>
<p className="setup-help">Status only. No endpoint URLs, credentials or error details; configure and connect servers on the trusted host.</p>
</section></TabsContent><TabsContent value="providers" forceMount asChild><section hidden={pane !== "providers"} id="providers-pane" aria-labelledby="tab-providers" aria-label="Available providers"><h2>Providers</h2>
<WorkspaceNotice id="providers-status" initial="Select Providers to inspect available provider metadata." />
<div id="providers-list" role="list" aria-label="Available providers"><WorkspaceRows name="providers-list" /></div>
<p className="setup-help">Selecting a provider fills the new-session setup only. Access is not verified; configure credentials on the trusted host. Existing sessions are unchanged.</p>
</section></TabsContent><TabsContent value="skills" forceMount asChild><section hidden={pane !== "skills"} id="skills-pane" aria-labelledby="tab-skills" aria-label="Local skills"><h2>Skills</h2>
<WorkspaceNotice id="skills-status" initial="Select Skills to discover local skills." />
<Button variant="outline" type="button" id="skills-refresh">Refresh skills</Button><div id="skills-list" role="list" aria-label="Local skills"><WorkspaceRows name="skills-list" /></div>
<p className="setup-help">Current profile and workspace only. IDs and scope, not instructions, paths or credentials. Use the conversation to inspect or change a skill.</p>
</section></TabsContent><TabsContent value="automation" forceMount asChild><section hidden={pane !== "automation"} id="automation-pane" aria-labelledby="tab-automation" aria-label="Local automations"><h2>Automation</h2>
<WorkspaceNotice id="automation-status" initial="Select Automation to discover local scheduled tasks." />
<Button variant="outline" type="button" id="automation-refresh">Refresh automation</Button><div id="automation-list" role="list" aria-label="Scheduled tasks"><WorkspaceRows name="automation-list" /></div>
<p className="setup-help">Current profile and workspace only. IDs, states, schedule types and next run times; no prompts or reports. Use /cron in the conversation to manage tasks.</p>
</section></TabsContent><TabsContent value="memory" forceMount asChild><section hidden={pane !== "memory"} id="memory-pane" aria-labelledby="tab-memory" aria-label="Local memory"><h2>Memory</h2>
<WorkspaceNotice id="memory-status" initial="Select Memory to discover local notes." />
<Button variant="outline" type="button" id="memory-refresh">Refresh memory</Button><div id="memory-list" role="list" aria-label="Local memory entries"><WorkspaceRows name="memory-list" /></div>
<p className="setup-help">Current profile and workspace only. IDs, scopes and creation times; no note bodies or paths. Use the conversation to inspect or manage memory.</p>
</section></TabsContent></Inspector>}>
<ChatViewport viewport={conversation}>{visible && !isWorkspacePage(pane) && pane !== "context" && <ImportedHistory compact />}<Chat /></ChatViewport>
<div className="composer-dock">
<ComposerContext />
<Confirmation />
<PromptInput workspace={<ComposerWorkspace />} shortcuts={<ComposerShortcuts />} />
<WorkspaceNotice id="prefix-notice" /><WorkspaceNotice id="error" />
</div></PanelResize>
</main></div></PanelResize>
{arranged && layout!.panes.includes("terminal") && <LayoutTerminal />}
<footer className="status-bar"><Badge id="status" role="status" variant="secondary">Starting</Badge><StatusMetadata /></footer>
  </div></Tabs></WorkspaceReadRoute>;
});
