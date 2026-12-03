import { Label } from "./components/ui/label.js";
import { FeedbackMessage } from "./components/ui/alert.js";
import { Input } from "./components/ui/input.js";
import { Popover, PopoverContent, PopoverTrigger } from "./components/ui/popover.js";
import { Badge } from "./components/ui/badge.js";
import { EmptyState } from "./components/ui/empty.js";
import { useEffect, useRef, useState } from "react";
import { useStore } from "@nanostores/react";
import { ChevronDown, File, FolderOpen, Hand, Image, Link, Plus, Settings2, Slash, Wrench } from "lucide-react";
import { Button } from "./components/ui/button.js";
import { NativeSelect, NativeSelectOption } from "./components/ui/native-select.js";
import railIcon from "../rail-icon.png?inline";
import { presentation, sessionConfiguration, sidebarExpanded } from "./presentation.js";
import { UsageMetadata } from "./ConversationActivity.js";
import { VoiceControl } from "./VoiceControl.js";
import { customization } from "./appearance.js";
import { Suggestion } from "./components/ai-elements/composer.js";

import { ComposerAttachmentDialog, type AttachmentKind } from "./ComposerAttachmentDialog.js";
import { SelectedTextImport } from "./SelectedTextImport.js";

export function navigatePane(name: string) {
  if (window.dispatchEvent(new CustomEvent("dragons:navigate-pane", { detail: name, cancelable: true }))) presentation.showPane(name);
  sidebarExpanded.set(false);
}

function prepareDraft(text: string): boolean {
  const prompt = document.getElementById("prompt") as HTMLTextAreaElement | null;
  if (!prompt || prompt.disabled || prompt.readOnly || prompt.value !== "") return false;
  prompt.value = text;
  prompt.dispatchEvent(new Event("input", { bubbles: true }));
  prompt.focus();
  return true;
}

export function EmptyConversation() {
  const appearance = useStore(customization);
  return <EmptyState className="chat-empty">
    {appearance.introSplash && <h2 className="conversation-wordmark">
      <img src={railIcon} width={48} height={48} alt="" /><span>Dragons Agent</span>
    </h2>}

  </EmptyState>;
}

export function SessionHeading() {
  const id = useStore(presentation.currentSession);
  const sessions = useStore(presentation.sessions);
  return <span className="active-session-title" title={id ?? "No active session"}>{id ? sessions.find((entry) => entry.id === id)?.title || `Session ${id.slice(0, 8)}` : "New conversation"}</span>;
}

export function ComposerWorkspace() {
  const activity = useStore(presentation.activity);
  return <div className="composer-workspace-bar"><Button variant="outline" type="button" className="composer-workspace" aria-label="Browse launch workspace" disabled={activity.stopped} onClick={() => navigatePane("files")}><FolderOpen size="var(--icon-md)" aria-hidden="true" />Launch workspace</Button>
    <SessionHeading /><Button variant="ghost" size="icon" type="button" className="icon-button" aria-label="Session configuration" title="Session configuration" disabled={activity.busy || activity.stopped} onClick={() => sessionConfiguration.set("model")}><Settings2 size="var(--icon-md)" aria-hidden="true" /></Button></div>;
}

export function StatusMetadata() {
  const model = useStore(presentation.sessionModel);
  const activity = useStore(presentation.activity);
  return <><span className="status-model" title={model ?? undefined}>{model ?? "No active model"}</span>
    <UsageMetadata /><Badge variant="secondary" className="run-indicator" data-running={activity.busy && !activity.stopped}><span aria-hidden="true" />{activity.stopped ? "Disconnected" : activity.busy ? "Working" : "Idle"}</Badge></>;
}

function sessionSettings(focus: "model" | "reasoning") {
  sessionConfiguration.set(focus);
}

export function ComposerShortcuts() {
  const activity = useStore(presentation.activity);
  const session = useStore(presentation.currentSession);
  const model = useStore(presentation.sessionModel);
  const [mode, setMode] = useState("execute");
  const [tools, setTools] = useState("all");
  const [open, setOpen] = useState<"add" | "policy" | null>(null);
  const handoff = useRef(false);
  const [attachment, setAttachment] = useState<AttachmentKind | null>(null);
  const [importSelection, setImportSelection] = useState(false);
  const [notice, setNotice] = useState("");
  useEffect(() => {
    if (activity.busy || activity.stopped) setOpen(null);
  }, [activity.busy, activity.stopped]);
  return <div className="composer-shortcuts">
    <Popover open={open === "add"} onOpenChange={next => { if (next) handoff.current = false; setOpen(next ? "add" : null); }}>
      <PopoverTrigger asChild><Button variant="ghost" size="icon" className="composer-add" aria-label="Add context and options" title="Add context and options"><Plus aria-hidden="true" /></Button></PopoverTrigger>
      <PopoverContent side="top" align="start" aria-label="Add context and options" className="composer-options"
        onCloseAutoFocus={event => { if (handoff.current) event.preventDefault(); }}
        onClickCapture={event => { if ((event.target as Element).closest("button:not(:disabled)")) handoff.current = true; }}
        onClick={event => { if ((event.target as Element).closest("button:not(:disabled)")) setOpen(null); }}>
    {([["image", "Image", Image], ["folder", "Folder", FolderOpen], ["file", "File", File], ["url", "URL", Link]] as const).map(([kind, label, Icon]) => <Button variant="outline" key={kind} type="button" disabled={activity.busy || activity.stopped} onClick={() => setAttachment(kind)}><Icon size="var(--icon-md)" aria-hidden="true" /><span>{label}</span></Button>)}

    <Button variant="outline" type="button" disabled={!session || activity.busy || activity.stopped} title={session ? "Review a local .dragonsrequest document" : "Create or resume a session first"} onClick={() => setImportSelection(true)}>Import selected text</Button>
    <Suggestion report={setNotice} />
    <Button variant="outline" type="button" aria-label="View available tools" title="Tools and extensions · read-only views" onClick={() => { presentation.showPane("extensions"); sidebarExpanded.set(false); }}><Wrench size="var(--icon-sm)" /><span>Tools</span></Button>
    <Button variant="outline" type="button" onClick={() => navigatePane("skills")}>Skills</Button>
    <Button variant="outline" type="button" disabled={activity.busy || activity.stopped} onClick={() => { presentation.showPane("bots"); sidebarExpanded.set(false); }}>Bots</Button>
    <Button variant="outline" type="button" onClick={() => sessionSettings("reasoning")} title="Reasoning for the attached session">Thinking</Button>
      </PopoverContent>
    </Popover>
    <Input type="hidden" id="run-mode" value={mode} /><Input type="hidden" id="run-tools" value={tools} />
    <Popover open={open === "policy"} onOpenChange={next => setOpen(next ? "policy" : null)}>
      <PopoverTrigger asChild><Button className="composer-policy" variant="ghost" title="Write and execute operations still require runtime approval"><Hand size="var(--icon-sm)" aria-hidden="true" /><span>{mode === "plan" || tools !== "all" ? "Restricted tools" : "Ask for approval"}</span></Button></PopoverTrigger>
      <PopoverContent side="top" align="start" aria-label="Tool policy" className="composer-options">
        <Label className="composer-select">Mode<NativeSelect size="sm" disabled={activity.busy || activity.stopped} value={mode} onChange={event => setMode(event.target.value)} title="Plan exposes read-only tools; Execute still requires approval for writes and execution"><NativeSelectOption value="execute">Execute</NativeSelectOption><NativeSelectOption value="plan">Plan · read-only</NativeSelectOption></NativeSelect></Label>
        <Label className="composer-select">Tools<NativeSelect size="sm" disabled={activity.busy || activity.stopped} value={tools} onChange={event => setTools(event.target.value)}><NativeSelectOption value="all">All · approval gated</NativeSelectOption><NativeSelectOption value="read">Read only</NativeSelectOption><NativeSelectOption value="none">No tools</NativeSelectOption></NativeSelect></Label>
      </PopoverContent>
    </Popover>
    <Button variant="ghost" size="icon" type="button" className="icon-button" aria-label="Slash commands" title="Slash commands" disabled={activity.busy || activity.stopped} onClick={() => setNotice(prepareDraft("/") ? "" : "Clear your draft to browse slash commands.")}><Slash size="var(--icon-md)" /></Button>
    <Button variant="ghost" type="button" className="composer-model" aria-label="Model" title="Provider/model for a new session" disabled={activity.busy || activity.stopped} onClick={() => sessionSettings("model")}><span>{model ?? "Choose model"}</span><ChevronDown size="var(--icon-sm)" aria-hidden="true" /></Button>
    <VoiceControl />
    {attachment && <ComposerAttachmentDialog kind={attachment} onClose={() => setAttachment(null)} />}
    {importSelection && <SelectedTextImport onClose={() => setImportSelection(false)} />}
    {notice && <FeedbackMessage className="composer-notice">{notice}</FeedbackMessage>}
  </div>;
}
