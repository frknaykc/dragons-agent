import { Label } from "./components/ui/label.js";
import { Item } from "./components/ui/item.js";
import { ContextMenu, ContextMenuTrigger, ContextMenuContent, ContextMenuGroup, ContextMenuItem, ContextMenuSub, ContextMenuSubTrigger, ContextMenuSubContent, ContextMenuSeparator } from "./components/ui/context-menu.js";
import { FeedbackMessage } from "./components/ui/alert.js";
import { Badge } from "./components/ui/badge.js";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "./components/ui/collapsible.js";
import { EmptyState } from "./components/ui/empty.js";
import { LoadingStatus } from "./components/ui/spinner.js";
import { useCallback, useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { useStore } from "@nanostores/react";
import { Button } from "./components/ui/button.js";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle } from "./components/ui/dialog.js";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "./components/ui/dropdown-menu.js";
import { Input } from "./components/ui/input.js";
import { InputGroup, InputGroupInput } from "./components/ui/input-group.js";
import { NativeSelect, NativeSelectOption } from "./components/ui/native-select.js";
import { customization } from "./appearance.js";
import { BookOpen, Code, Folder, Import, MessageSquare, MoreHorizontal, Pin, RefreshCw, Search, Star } from "lucide-react";
import { presentation, sidebarExpanded, type SavedSession, type SessionOrganization } from "./presentation.js";
import { SessionMetadataDialog } from "./SessionDetails.js";
import "./sidebar-sessions.css";

export type { SessionOrganization } from "./presentation.js";
type Entry = SavedSession & { organization?: SessionOrganization };
type Project = NonNullable<SessionOrganization["project"]>;
const icons = { chat: MessageSquare, code: Code, book: BookOpen, star: Star, folder: Folder };
const colors = { default: "currentColor", red: "var(--color-label-red)", orange: "var(--color-label-orange)", green: "var(--color-label-green)", blue: "var(--color-label-blue)", violet: "var(--color-label-violet)" };
const projectKey = (project: Project) => JSON.stringify([project.name, project.folder]);
type Editor = { kind: "rename" | "delete" | "project"; id: string };
const attachedRemoval = (id: string) => `Deletion blocked for session ${id}. Switch to another session before deleting the attached session.`;

/** Organization is persisted by the scoped host. This component never switches workspaces. */
export function SidebarSessions({ onReviewFolder, newSession }: { onReviewFolder?: (folder: string) => void; newSession?: ReactNode }) {
  const appearance = useStore(customization);
  const sessions: readonly Entry[] = useStore(presentation.sessions);
  const state = useStore(presentation.sessionsState);
  const activity = useStore(presentation.activity);
  const current = useStore(presentation.currentSession);
  const [query, setQuery] = useState("");
  const [notice, setNotice] = useState("");
  const [editor, setEditor] = useState<Editor | null>(null);
  const [menu, setMenu] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const pending = useRef(false);
  const generation = useRef(0);
  const focusTarget = useRef<HTMLButtonElement | null>(null);
  useEffect(() => {
    const stop = presentation.sessionLifecycle.listen(() => {
      generation.current++; pending.current = false; focusTarget.current = null;
      setSaving(false); setMenu(null); setEditor(null); setNotice("");
    });
    return () => { generation.current++; stop(); };
  }, []);
  const disabled = activity.busy || activity.stopped || saving;
  const available = (id: string) => !presentation.activity.get().busy && !presentation.activity.get().stopped
    && presentation.sessions.get().some((entry) => entry.id === id);
  const refresh = () => document.getElementById("sessions-refresh")?.click();
  const dialogGeneration = generation.current;
  const restoreFocus = useCallback(() => {
    if (generation.current === dialogGeneration) focusTarget.current?.focus();
  }, [dialogGeneration]);
  const close = useCallback(() => { if (generation.current === dialogGeneration) setEditor(null); }, [dialogGeneration]);
  const edit = (kind: Editor["kind"], id: string) => {
    if (!available(id) || pending.current) return;
    if (document.activeElement instanceof HTMLButtonElement) focusTarget.current = document.activeElement;
    setNotice(""); setEditor({ kind, id });
  };
  async function change(id: string, organization?: SessionOrganization) {
    if (dialogGeneration !== generation.current || !available(id) || pending.current) return false;
    if (!organization && presentation.currentSession.get() === id) {
      setNotice(attachedRemoval(id)); return false;
    }
    const revision = generation.current;
    const unconfirmed = `Could not confirm deletion of session ${id}. Refresh saved sessions to check the result.`;
    setMenu(null);
    pending.current = true; setSaving(true); setNotice("");
    try {
      const reply = await window.dragons.request(organization
        ? { type: "session_organize", sessionId: id, content: JSON.stringify(organization) }
        : { type: "session_remove", sessionId: id });
      if (revision !== generation.current || presentation.activity.get().stopped) return false;
      if (!organization) {
        if (!reply.ok || reply.value !== true) {
          const refused = !reply.ok && ["BUSY", "INVALID_MESSAGE", "STALE_SESSION", "NOT_OWNED", "NO_SESSION"].includes(reply.error.code);
          setNotice(refused ? `Deletion blocked for session ${id}.` : unconfirmed); return false;
        }
        setNotice(`Deleted session ${id}.`);
      } else if (!reply.ok) throw new Error();
      refresh(); return true;
    } catch {
      if (revision === generation.current) setNotice(organization ? "Could not save this change. The session may be busy or the folder unavailable." : unconfirmed);
      return false;
    } finally {
      if (revision === generation.current) { pending.current = false; setSaving(false); }
    }
  }
  function resume(entry: Entry) {
    if (!available(entry.id) || pending.current) return;
    if ((document.getElementById("prompt") as HTMLTextAreaElement | null)?.value.trim()) {
      setNotice("Send or clear your draft before changing sessions."); return;
    }
    const input = document.getElementById("resume-id") as HTMLInputElement | null;
    if (!input) return;
    input.value = entry.id; document.getElementById("resume")?.click();
    presentation.showPane(null); sidebarExpanded.set(false); setNotice("");
  }
  const projects = new Map<string, { project: Project; sessions: Entry[] }>();
  for (const entry of sessions) {
    const project = entry.organization?.project;
    if (!project) continue;
    const key = projectKey(project);
    if (!projects.has(key)) projects.set(key, { project, sessions: [] });
    projects.get(key)!.sessions.push(entry);
  }
  const matches = (entry: Entry) => `${entry.title ?? ""} ${entry.id} ${entry.tags?.join(" ") ?? ""} ${entry.organization?.project?.name ?? ""}`.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase());
  const visible = sessions.filter(matches);
  const pinned = visible.filter((entry) => entry.organization?.pinned);
  const ungrouped = visible.filter((entry) => !entry.organization?.project && !entry.organization?.pinned);
  function row(entry: Entry) {
    const organization = entry.organization ?? {};
    const Icon = icons[organization.icon ?? "chat"] ?? MessageSquare;
    function actions(context: boolean) {
      const Group = context ? ContextMenuGroup : DropdownMenuGroup;
      const MenuItem = context ? ContextMenuItem : DropdownMenuItem;
      const Sub = context ? ContextMenuSub : DropdownMenuSub;
      const SubTrigger = context ? ContextMenuSubTrigger : DropdownMenuSubTrigger;
      const SubContent = context ? ContextMenuSubContent : DropdownMenuSubContent;
      const Separator = context ? ContextMenuSeparator : DropdownMenuSeparator;
      return <Group>
          <MenuItem onSelect={() => { void change(entry.id, { pinned: !organization.pinned }); }}>{organization.pinned ? "Unpin session" : "Pin session"}</MenuItem>
          <MenuItem onSelect={() => edit("rename", entry.id)}>Rename</MenuItem>
          <Sub><SubTrigger>Color</SubTrigger><SubContent className="session-context-menu"><Group>
            {(Object.keys(colors) as Array<keyof typeof colors>).map((color) => <MenuItem key={color} onSelect={() => { void change(entry.id, { color }); }}><span className="session-color-dot" style={{ backgroundColor: colors[color] }} />{color}</MenuItem>)}
          </Group></SubContent></Sub>
          <Sub><SubTrigger>Icon</SubTrigger><SubContent className="session-context-menu"><Group>
            {(Object.keys(icons) as Array<keyof typeof icons>).map((icon) => { const ItemIcon = icons[icon]; return <MenuItem key={icon} onSelect={() => { void change(entry.id, { icon }); }}><ItemIcon size="var(--icon-sm)" aria-hidden="true" />{icon}</MenuItem>; })}
          </Group></SubContent></Sub>
          <MenuItem onSelect={() => edit("project", entry.id)}>Add Project</MenuItem>
          {organization.project && <MenuItem onSelect={() => { void change(entry.id, { project: null }); }}>Remove from project</MenuItem>}
          <MenuItem onSelect={() => {
            if (!available(entry.id)) return;
            if ((document.getElementById("prompt") as HTMLTextAreaElement | null)?.value.trim()) { setNotice("Send or clear your draft before branching a session."); return; }
            window.dispatchEvent(new CustomEvent("dragons:session-branch", { detail: { sessionId: entry.id } }));
          }}>Branch session</MenuItem>
          <Separator /><MenuItem variant="destructive" className="session-delete-action" onSelect={() => edit("delete", entry.id)}>Delete session</MenuItem>
        </Group>;
    }
    return <ContextMenu key={entry.id}><ContextMenuTrigger asChild disabled={disabled}><Item asChild><li className={`session-row organized-session${current === entry.id ? " selected" : ""}`}>
      <Button variant="ghost" className="session-open" aria-current={current === entry.id ? "true" : undefined} aria-label={`Resume session ${entry.id}`}
        disabled={disabled} onClick={() => resume(entry)} title={entry.title || entry.id}>
        <Icon size="var(--icon-sm)" aria-hidden="true" style={{ color: colors[organization.color ?? "default"] } as CSSProperties} />
        <span className="session-open-copy"><strong>{entry.title || entry.id.slice(0, 8)}</strong>
          {appearance.sessionDensity !== "compact" && <small>{entry.provider}{entry.model ? ` · ${entry.model}` : ""}</small>}
          {appearance.sessionDensity === "detailed" && <time dateTime={entry.updatedAt}>{entry.updatedAt.slice(0, 16).replace("T", " ")} UTC</time>}
        </span>
      </Button>
      <DropdownMenu open={!disabled && menu === entry.id} onOpenChange={(open) => setMenu(open ? entry.id : null)}><DropdownMenuTrigger asChild><Button variant="ghost" size="icon" className="icon-button session-more" disabled={disabled} onFocus={(event) => { focusTarget.current = event.currentTarget; }}
        aria-label={`Session actions ${entry.id}`} title="Session actions"><MoreHorizontal size="var(--icon-md)" aria-hidden="true" /></Button></DropdownMenuTrigger>
        <DropdownMenuContent sideOffset={0} className="session-context-menu" aria-label="Session actions" align="end" onCloseAutoFocus={(event) => { if (editor) event.preventDefault(); }}>{actions(false)}</DropdownMenuContent>
      </DropdownMenu>
    </li></Item></ContextMenuTrigger>
      {!disabled && <ContextMenuContent className="session-context-menu" aria-label="Session actions" onCloseAutoFocus={event => { if (editor) event.preventDefault(); }}>{actions(true)}</ContextMenuContent>}
    </ContextMenu>;
  }
  return <div className="sidebar-session-organization">
    <div className="session-actions-row">{newSession}<Button variant="ghost" size="icon" className="session-import" aria-label="Import session snapshot" title="Import session snapshot" disabled={disabled} onClick={() => window.dispatchEvent(new Event("dragons:snapshot-import"))}><Import size="var(--icon-md)" aria-hidden="true" /></Button></div>
    <InputGroup asChild><Label className="sidebar-search"><Search size="var(--icon-sm)" aria-hidden="true" /><InputGroupInput type="search" aria-label="Search sessions" placeholder="Search sessions" maxLength={200} value={query} onChange={(event) => setQuery(event.target.value)} /></Label></InputGroup>
    {notice && <FeedbackMessage className="sidebar-note">{notice}</FeedbackMessage>}
    <div className="sidebar-scroll">
      <section className="sidebar-section" aria-label="Pinned sessions"><div className="section-heading"><h2><Pin size="var(--icon-sm)" aria-hidden="true" />Pinned sessions</h2><Badge variant="secondary">{pinned.length}</Badge></div>
        {pinned.length ? <ul>{pinned.map(row)}</ul> : <EmptyState size="compact" description="No pinned sessions." />}
      </section>
      <section className="sidebar-section" aria-label="Projects"><div className="section-heading"><h2><Folder size="var(--icon-sm)" aria-hidden="true" />Projects</h2>
        <Button variant="ghost" size="icon" className="icon-button" aria-label="Add Project" title="Create a project and assign a session" disabled={disabled || !sessions.length} onClick={() => edit("project", sessions.find((entry) => entry.id === current)?.id ?? sessions[0]!.id)}>+</Button></div>
        {[...projects].map(([key, group]) => {
          const entries = group.sessions.filter(matches);
          if (!entries.length) return null;
          return <Collapsible className="session-project" key={key} defaultOpen><CollapsibleTrigger type="button"><Folder size="var(--icon-sm)" aria-hidden="true" /><span>{group.project.name}</span><Badge variant="secondary">{entries.length}</Badge></CollapsibleTrigger><CollapsibleContent>
            <DropdownMenu><DropdownMenuTrigger asChild><Button variant="ghost" size="icon" className="icon-button project-more" aria-label={`Project actions ${group.project.name}`} disabled={activity.stopped}><MoreHorizontal size="var(--icon-sm)" aria-hidden="true" /></Button></DropdownMenuTrigger>
              <DropdownMenuContent sideOffset={0} className="session-context-menu" align="end"><DropdownMenuGroup><DropdownMenuItem onSelect={() => {
                if (presentation.activity.get().stopped) return;
                if (onReviewFolder) onReviewFolder(group.project.folder);
                else window.dispatchEvent(new CustomEvent("dragons:review-folder", { detail: { path: group.project.folder } }));
              }}>Review Folder</DropdownMenuItem></DropdownMenuGroup></DropdownMenuContent>
            </DropdownMenu><ul>{entries.filter((entry) => !entry.organization?.pinned).map(row)}</ul>
          </CollapsibleContent></Collapsible>;
        })}
        {!projects.size && <EmptyState size="compact" description="Assign a session to create a project." />}
      </section>
      <section className="sidebar-section" aria-label="Sessions"><div className="section-heading"><h2>Sessions</h2><Button variant="ghost" size="icon" className="icon-button" aria-label="Refresh saved sessions" disabled={activity.stopped} onClick={refresh}><RefreshCw size="var(--icon-sm)" aria-hidden="true" /></Button></div>
        {state === "loading" ? <LoadingStatus className="sidebar-empty">Loading sessions…</LoadingStatus> : state === "unavailable" ? <FeedbackMessage className="sidebar-empty" variant="warning">Saved sessions unavailable.</FeedbackMessage>
          : ungrouped.length ? <ul>{ungrouped.map(row)}</ul> : <EmptyState size="compact" description={query ? "No matching ungrouped sessions." : "No ungrouped sessions."} />}
      </section>
    </div>
    {editor?.kind === "rename" && <SessionMetadataDialog sessionId={editor.id} onClose={close} returnFocus={restoreFocus} />}
    {editor && editor.kind !== "rename" && <OrganizationDialog key={`${editor.kind}:${editor.id}`} editor={editor} sessions={sessions} projects={[...projects.values()].map((group) => group.project)}
      disabled={disabled} notice={notice} onClose={close} returnFocus={restoreFocus} save={change} />}
  </div>;
}

function OrganizationDialog({ editor, sessions, projects, disabled, notice, onClose, returnFocus, save }: {
  editor: Editor; sessions: readonly Entry[]; projects: Project[]; disabled: boolean; notice: string;
  onClose: () => void; returnFocus: () => void; save: (id: string, organization?: SessionOrganization) => Promise<boolean>;
}) {
  const [id, setId] = useState(editor.id);
  const [existing, setExisting] = useState("");
  const [name, setName] = useState("");
  const [folder, setFolder] = useState("");
  const deleting = editor.kind === "delete";
  const entry = sessions.find((session) => session.id === id);
  const attached = useStore(presentation.currentSession) === id;
  const project = existing ? projects.find((candidate) => projectKey(candidate) === existing) : { name: name.trim(), folder };
  return <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}><DialogContent overlayClassName="dialog-overlay profile-overlay" className="profile-dialog session-organization-dialog" onCloseAutoFocus={(event) => { event.preventDefault(); returnFocus(); }}>
      <DialogTitle>{deleting ? "Delete session?" : "Add Project"}</DialogTitle>
      <DialogDescription>{deleting ? "This permanently deletes the saved conversation. Workspace files are not deleted." : "Group saved sessions in this workspace. The folder is relative to the authorized workspace; leave it empty for the workspace root."}</DialogDescription>
      <form onSubmit={async (event) => {
        event.preventDefault(); if (disabled || !entry || (deleting && attached) || (!deleting && !project?.name)) return;
        if (await save(id, deleting ? undefined : { project: project! })) onClose();
      }}>
        {deleting ? <>{entry?.title && <p>{entry.title}</p>}<p>Session ID: <code>{id}</code></p>
          {attached ? <FeedbackMessage variant="warning">{attachedRemoval(id)}</FeedbackMessage> : !entry && <FeedbackMessage variant="warning">Deletion blocked for session {id}. The session is no longer listed.</FeedbackMessage>}</> : <>
          <Label>Session<NativeSelect value={id} onChange={(event) => setId(event.target.value)}>{sessions.map((session) => <NativeSelectOption key={session.id} value={session.id}>{session.title || session.id.slice(0, 8)}</NativeSelectOption>)}</NativeSelect></Label>
          <Label>Project<NativeSelect value={existing} onChange={(event) => setExisting(event.target.value)}><NativeSelectOption value="">Create a project</NativeSelectOption>{projects.map((candidate) => <NativeSelectOption key={projectKey(candidate)} value={projectKey(candidate)}>{candidate.name} — {candidate.folder || "/"}</NativeSelectOption>)}</NativeSelect></Label>
          {!existing && <><Label>Project name<Input maxLength={64} required value={name} onChange={(event) => setName(event.target.value)} /></Label><Label>Workspace folder<Input maxLength={512} placeholder="e.g. src" value={folder} onChange={(event) => setFolder(event.target.value)} /></Label></>}
        </>}
        {notice && <FeedbackMessage variant="warning">{notice}</FeedbackMessage>}
        <div className="session-dialog-actions"><DialogClose asChild><Button variant="outline" type="button">Cancel</Button></DialogClose><Button variant="outline" disabled={disabled || !entry || (deleting ? attached : !project?.name)}>{deleting ? "Delete permanently" : existing ? "Assign project" : "Create and assign"}</Button></div>
      </form>
    </DialogContent>
  </Dialog>;
}
