import { CodeBlockContent } from "./components/ui/code-block.js";
import { ConfirmAction } from "./components/ui/alert-dialog.js";
import { Card } from "./components/ui/card.js";
import { FieldLabel } from "./components/ui/field.js";
import { EmptyState } from "./components/ui/empty.js";
import { LoadingStatus } from "./components/ui/spinner.js";
import { FeedbackMessage } from "./components/ui/alert.js";
import { Button } from "./components/ui/button.js";
import { Input } from "./components/ui/input.js";
import { NativeSelect, NativeSelectOption } from "./components/ui/native-select.js";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "./components/ui/tabs.js";
import { Textarea } from "./components/ui/textarea.js";
import { guardEditorDraft } from "./editor-draft.js";
import { useCallback, useEffect, useRef, useState } from "react";
import { useStore } from "@nanostores/react";
import type { DesktopKnowledgeCommand, KnowledgeCard, KnowledgeDocument, KnowledgeKind, KnowledgeListing, KnowledgeScope } from "../../dist/desktop/knowledge-service.js";
import type { DesktopCommand } from "../../dist/desktop/bridge.js";
import { presentation } from "./presentation.js";
import { SkillsHubPanel } from "./SkillsHubPanel.js";
import { SkillsLearningPanel } from "./SkillsLearningPanel.js";
import type { SkillLearningTarget } from "../../src/skill-learning-contracts.js";
import { redactStoredText } from "../../src/runtime-redaction.js";
import "./knowledge.css";

const record = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);
const bounded = (value: unknown, limit: number): value is string => typeof value === "string" && value.length <= limit;
const timestamp = (value: unknown): boolean => value === undefined || (bounded(value, 32) && Number.isFinite(Date.parse(value)));
function isCard(value: unknown, kind: KnowledgeKind): value is KnowledgeCard {
  return record(value) && value.kind === kind && (value.scope === "USER" || value.scope === "PROJECT")
    && bounded(value.id, 128) && /^[a-zA-Z0-9][a-zA-Z0-9_-]*$/.test(value.id)
    && bounded(value.title, 400) && bounded(value.preview, 1024)
    && (value.searchText === undefined || bounded(value.searchText, 4000))
    && (value.source === undefined || bounded(value.source, 512)) && timestamp(value.createdAt) && timestamp(value.expiresAt);
}
function listing(value: unknown, kind: KnowledgeKind): KnowledgeListing {
  if (!record(value) || !Array.isArray(value.items) || value.items.length > 100 || typeof value.truncated !== "boolean"
    || !value.items.every((item) => isCard(item, kind))
    || new Set(value.items.map((item) => `${item.scope}:${item.id}`)).size !== value.items.length) throw new Error("Invalid knowledge listing.");
  return value as KnowledgeListing;
}
function document(value: unknown, kind: KnowledgeKind): KnowledgeDocument {
  if (!record(value) || !bounded(value.content, 32_768) || !bounded(value.revision, 64)
    || !/^[a-f0-9]{64}$/.test(value.revision) || typeof value.redacted !== "boolean" || !timestamp(value.modifiedAt)
    || !isCard(value, kind)) throw new Error("Invalid knowledge document.");
  return value as KnowledgeDocument;
}
async function request(command: DesktopKnowledgeCommand | Extract<DesktopCommand, { type: "session_skill" }>): Promise<unknown> {
  if (!window.dragons) throw new Error("Open Dragons Desktop to use local knowledge.");
  const reply = await window.dragons.request(command);
  if (!reply.ok) throw new Error(`Request failed (${reply.error.code}). Refresh before retrying; the item may have changed or be unavailable.`);
  return reply.value;
}

/** Mount only in a React-owned slot. No controller-owned lists or slash-command preparation. */
async function readReviewedSkill(target: Pick<SkillLearningTarget, "scope" | "id" | "digest">): Promise<KnowledgeDocument> {
  const doc = document(await request({ type: "knowledge_read", kind: "skill", scope: target.scope, id: target.id }), "skill");
  if (doc.scope !== target.scope || doc.id !== target.id || doc.revision !== target.digest) throw new Error("Skill revision changed. Refresh and inspect it again.");
  return doc;
}
type PanelProps = { active?: boolean; onDraftChange?: (dirty: boolean) => void };
export function MemoryPanel({ active = true, onDraftChange }: PanelProps) { return <KnowledgePanel kind="memory" active={active} onDraftChange={onDraftChange} />; }
export function SkillsPanel({ active = true, onDraftChange }: PanelProps) {
  const [tab, setTab] = useState("installed");
  const epoch = useStore(presentation.sessionLifecycle);
  const session = useStore(presentation.currentSession);
  const profile = useStore(presentation.profiles)?.current;
  const [handoff, setHandoff] = useState<{ doc: KnowledgeDocument; epoch: number; session: string | null; profile?: string } | null>(null);
  const clearHandoff = useCallback(() => setHandoff(null), []);
  const [editing, setEditing] = useState(false);
  const draftChanged = useCallback((dirty: boolean) => { setEditing(dirty); onDraftChange?.(dirty); }, [onDraftChange]);
  if (!active) return null;
  return <Tabs value={tab} onValueChange={(next) => { if (!editing) setTab(next); }}>
    <TabsList className="skills-tabs" aria-label="Skills views">
      <TabsTrigger value="installed">Installed</TabsTrigger>
      <TabsTrigger value="hub" disabled={editing}>Hub</TabsTrigger>
      <TabsTrigger value="learning" disabled={editing}>Learning</TabsTrigger>
    </TabsList>
    <TabsContent value="installed"><KnowledgePanel key={epoch} kind="skill" active initial={handoff?.epoch === epoch && handoff.session === session && handoff.profile === profile ? handoff.doc : null} consume={clearHandoff} onDraftChange={draftChanged} /></TabsContent>
    <TabsContent value="hub"><SkillsHubPanel /></TabsContent>
    <TabsContent value="learning"><SkillsLearningPanel readSkill={readReviewedSkill} onEdit={(doc) => { setHandoff({ doc, session, profile, epoch }); setTab("installed"); }} /></TabsContent>
  </Tabs>;
}
type EditorHandoff = { initial?: KnowledgeDocument | null; consume?: () => void };
function KnowledgePanel({ kind, active, initial, consume, onDraftChange }: PanelProps & EditorHandoff & { kind: KnowledgeKind; active: boolean }) {
  const activity = useStore(presentation.activity);
  const profile = useStore(presentation.profiles);
  const session = useStore(presentation.currentSession);
  if (!active) return null;
  if (activity.stopped) return <FeedbackMessage variant="warning">Knowledge unavailable while disconnected.</FeedbackMessage>;
  return <KnowledgeManager key={`${kind}:${profile?.current ?? ""}:${session ?? ""}`} kind={kind} initial={initial} consume={consume} busy={activity.busy} onDraftChange={onDraftChange} />;
}
function KnowledgeManager({ kind, busy, initial, consume, onDraftChange }: PanelProps & EditorHandoff & { kind: KnowledgeKind; busy: boolean }) {
  useEffect(() => { if (initial) consume?.(); }, [initial, consume]);
  const session = useStore(presentation.currentSession);
  const label = kind === "memory" ? "Memory" : "Skills";
  const [data, setData] = useState<KnowledgeListing | null>(null);
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<KnowledgeDocument | null>(initial ?? null);
  const [mode, setMode] = useState<"view" | "edit" | "create" | "preview">(initial && !initial.redacted ? "edit" : "view");
  const [scope, setScope] = useState<KnowledgeScope>("USER");
  const [id, setId] = useState("");
  const [content, setContent] = useState(initial?.content ?? "");
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [pending, setPending] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const binding = useRef({ epoch: presentation.sessionLifecycle.get(), session, profile: presentation.profiles.get()?.current });
  const current = useCallback(() => !presentation.activity.get().stopped
    && presentation.currentSession.get() === binding.current.session && presentation.profiles.get()?.current === binding.current.profile
    && (kind !== "skill" || presentation.sessionLifecycle.get() === binding.current.epoch), [kind]);
  const alive = useRef(true);
  const inflight = useRef(false);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const action = useCallback(async (operation: () => Promise<void>) => {
    if (inflight.current || busy || presentation.activity.get().busy || !alive.current || !current()) return;
    inflight.current = true; setPending(true); setError(""); setNotice("");
    try { await operation(); }
    catch (cause) { if (alive.current) setError(cause instanceof Error ? cause.message : "Knowledge request failed."); }
    finally { inflight.current = false; if (alive.current) setPending(false); }
  }, [busy, current]);
  const load = useCallback(async () => {
    const value = listing(await request({ type: "knowledge_list", kind }), kind);
    if (alive.current) setData(value);
  }, [kind]);
  useEffect(() => { if (!busy) void action(load); }, [action, busy, load]);
  const disabled = busy || pending;
  const editing = mode !== "view";
  useEffect(() => {
    onDraftChange?.(editing);
    const release = guardEditorDraft(editing);
    return () => { release(); onDraftChange?.(false); };
  }, [editing, onDraftChange]);
  const filtered = data?.items.filter((item) => `${item.title} ${item.preview} ${item.searchText ?? ""} ${item.id} ${item.source ?? ""}`.toLocaleLowerCase().includes(query.toLocaleLowerCase())) ?? [];
  const open = (item: KnowledgeCard): void => { void action(async () => {
    const value = document(await request({ type: "knowledge_read", kind, scope: item.scope, id: item.id }), kind);
    if (value.id !== item.id || value.scope !== item.scope) throw new Error("Knowledge selection changed.");
    if (alive.current) { setSelected(value); setContent(value.content); setMode("view"); setConfirmRemove(false); }
  }); };
  const startDraft = (source?: KnowledgeDocument): void => {
    setSelected(null); setMode("create"); setContent(source?.content ?? ""); setId(""); setScope(source?.scope ?? "USER");
    setConfirmRemove(false); setError(""); setNotice("");
  };
  const copyAsDraft = (): void => {
    if (!selected || selected.redacted || kind !== "skill") return;
    void action(async () => {
      const source = await readReviewedSkill({ scope: selected.scope, id: selected.id, digest: selected.revision });
      if (source.redacted) throw new Error("Redacted documents cannot be copied.");
      if (alive.current && current() && !presentation.activity.get().busy) startDraft(source);
    });
  };
  const cancel = (): void => { setMode("view"); setContent(selected?.content ?? ""); setId(""); setError(""); };
  const save = (): void => { void action(async () => {
    if (mode !== "edit" && mode !== (kind === "skill" ? "preview" : "create")) return;
    const command: DesktopKnowledgeCommand = mode !== "edit"
      ? { type: "knowledge_create", kind, scope, id: kind === "memory" ? "" : id, content }
      : { type: "knowledge_edit", kind, scope: selected!.scope, id: selected!.id, content, revision: selected!.revision };
    // A rejected create returns to the editable draft; retry requires a fresh preview.
    if (mode === "preview") setMode("create");
    const value = document(await request(command), kind);
    if (value.scope !== command.scope || (command.id !== "" && value.id !== command.id)) throw new Error("Knowledge selection changed.");
    if (!alive.current || !current()) return;
    setSelected(value); setContent(value.content); setMode("view"); setNotice("Saved.");
    await load();
  }); };
  const remove = (): void => { if (!selected) return; void action(async () => {
    const result = await request({ type: "knowledge_remove", kind, scope: selected.scope, id: selected.id, revision: selected.revision });
    if (!record(result) || result.removed !== true) throw new Error("Removal was not confirmed.");
    if (!alive.current) return;
    setSelected(null); setContent(""); setConfirmRemove(false); setNotice("Removed."); await load();
  }); };
  const selectSkill = (selection: "activate" | "deactivate"): void => {
    if (kind !== "skill" || !selected || !session || presentation.currentSession.get() !== session || presentation.activity.get().stopped || presentation.activity.get().busy) return;
    void action(async () => {
      if (selection === "activate") {
        const inspected = await readReviewedSkill({ scope: selected.scope, id: selected.id, digest: selected.revision });
        if (inspected.redacted) throw new Error("Redacted documents cannot be selected.");
        if (!alive.current || !current() || presentation.activity.get().busy) return;
      }
      const result = await request({ type: "session_skill", sessionId: session, id: selected.id, scope: selected.scope, action: selection });
      if (result !== true) throw new Error("Skill selection was not confirmed.");
      if (!alive.current || presentation.currentSession.get() !== session) return;
      setNotice(selection === "activate" ? "Skill selected for this session." : "Skill removed from this session.");
      window.dispatchEvent(new Event("dragons:skills-changed"));
    });
  };
  const newSkill = kind === "skill" && mode === "create";
  const skillBytes = kind === "skill" ? new TextEncoder().encode(content).length : 0;
  const valid = !!content.trim() && content.length <= (kind === "memory" ? 4000 : 16_384) && skillBytes <= 16_384
    && (kind !== "skill" || mode !== "create" || /^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$/.test(id));
  return <section className="knowledge-panel" aria-label={`${label} management`} aria-busy={pending}>
    <header className="knowledge-toolbar"><div><h2>{label}</h2><p>Local advisory context. Changes do not grant tool permissions or activate skills.</p></div>
      <Button variant="outline" type="button" disabled={disabled || editing} onClick={() => void action(async () => { await load(); if (alive.current) { setSelected(null); setContent(""); setConfirmRemove(false); } })}>Refresh {label.toLowerCase()}</Button>
      <Button variant="outline" type="button" disabled={disabled || editing} onClick={() => startDraft()}>New {kind}</Button>
    </header>
    {busy && <FeedbackMessage variant="warning">Wait for the active operation before managing knowledge.</FeedbackMessage>}
    {pending && <LoadingStatus>Loading…</LoadingStatus>}
    {error && <FeedbackMessage variant="destructive">{error}</FeedbackMessage>}
    {notice && <FeedbackMessage variant="success">{notice}</FeedbackMessage>}
    <FieldLabel className="knowledge-search">Search {label.toLowerCase()}<Input type="search" value={query} maxLength={256} onChange={(event) => setQuery(event.target.value)} /></FieldLabel>
    {data?.truncated && <p>Showing the first 100 items. Search applies to these loaded items only.</p>}
    <div className="knowledge-layout"><div className="knowledge-groups">{(["USER", "PROJECT"] as const).map((group) => <section key={group} aria-label={`${group} ${label.toLowerCase()}`}>
      <h3>{group} <span>{filtered.filter((item) => item.scope === group).length}</span></h3>
      {data && !filtered.some((item) => item.scope === group) && <EmptyState size="compact" description={query ? "No matching items." : "No items in this scope."} />}
      <div className="knowledge-cards">{filtered.filter((item) => item.scope === group).map((item) => <Card size="sm" key={item.id}><Button variant="outline" className="knowledge-card" type="button"
        disabled={disabled || editing} aria-current={selected?.id === item.id && selected?.scope === item.scope ? "true" : undefined} onClick={() => open(item)}>
        <strong>{item.title}</strong><span>{item.preview}</span><small>{item.id}</small>
        {item.source && <small>{item.source}</small>}{item.createdAt && <time dateTime={item.createdAt}>Created {item.createdAt}</time>}
      </Button></Card>)}</div>
    </section>)}</div>
    {(selected || editing) && <section className="knowledge-detail" aria-label={`${label} details`}>
      <h3>{newSkill || mode === "preview" ? "New skill draft" : mode === "create" ? `New ${kind}` : selected?.title}</h3>
      {selected && <dl><dt>Scope</dt><dd>{selected.scope}</dd><dt>ID</dt><dd>{selected.id}</dd>
        {selected.source && <><dt>Source</dt><dd>{selected.source}</dd></>}
        {selected.createdAt && <><dt>Created</dt><dd><time dateTime={selected.createdAt}>{selected.createdAt}</time></dd></>}
        {selected.modifiedAt && <><dt>File modified</dt><dd><time dateTime={selected.modifiedAt}>{selected.modifiedAt}</time></dd></>}
        {selected.expiresAt && <><dt>Expires</dt><dd>{selected.expiresAt}</dd></>}
      </dl>}
      {selected?.redacted && <p>Credential-like content is redacted. Editing is disabled to prevent overwriting hidden content.</p>}
      {mode === "preview" ? <section aria-label="New skill preview">
        <p><strong>{scope} / {id}</strong> · {skillBytes} bytes</p>
        <CodeBlockContent wrap className="knowledge-content">{content}</CodeBlockContent>
        <FeedbackMessage role="note">Not saved. Saving validates and creates this SKILL.md without selecting it for a session.</FeedbackMessage>
        <div className="knowledge-actions"><Button variant="outline" type="button" disabled={disabled} onClick={() => setMode("create")}>Back to draft</Button>
          <Button variant="outline" type="button" disabled={disabled} onClick={save}>Save new skill</Button><Button variant="outline" type="button" disabled={disabled} onClick={cancel}>Discard draft</Button></div>
      </section> : editing ? <form onSubmit={(event) => {
        event.preventDefault(); if (disabled || presentation.activity.get().busy || !valid || !current()) return;
        if (!newSkill) { save(); return; }
        if (redactStoredText(content) !== content) { setError("Remove credential-like or unsupported text before previewing."); return; }
        setError(""); setMode("preview");
      }}>
        {mode === "create" && <><FieldLabel>Scope<NativeSelect value={scope} disabled={disabled} onChange={(event) => setScope(event.target.value as KnowledgeScope)}><NativeSelectOption>USER</NativeSelectOption><NativeSelectOption>PROJECT</NativeSelectOption></NativeSelect></FieldLabel>
          {kind === "skill" && <FieldLabel>Skill ID<Input value={id} maxLength={64} disabled={disabled} onChange={(event) => setId(event.target.value)} placeholder="review-checklist" /></FieldLabel>}</>}
        {kind === "skill" && <p>Use a complete SKILL.md document: YAML frontmatter with name and description, followed by Markdown. Skills with additional files are protected from edits and removal.</p>}
        {newSkill && <p>Write or adapt the document yourself. Preview the destination and text before saving a new skill; existing skills are not replaced.</p>}
        <FieldLabel>{kind === "memory" ? "Memory content" : "Skill document"}<Textarea value={content} maxLength={kind === "memory" ? 4000 : 16_384} disabled={disabled} onChange={(event) => setContent(event.target.value)} rows={12} /></FieldLabel>
        {kind === "skill" && skillBytes > 16_384 && <FeedbackMessage variant="destructive">Skill documents must fit within 16 KiB of UTF-8 text.</FeedbackMessage>}
        <div className="knowledge-actions"><Button variant="outline" type="submit" disabled={disabled || !valid}>{newSkill ? "Preview draft" : `Save ${kind}`}</Button><Button variant="outline" type="button" disabled={disabled} onClick={cancel}>Cancel editing</Button></div>
      </form> : <><CodeBlockContent wrap className="knowledge-content">{selected?.content}</CodeBlockContent><div className="knowledge-actions">
        {kind === "skill" && <><Button variant="outline" type="button" disabled={disabled || selected?.redacted} onClick={copyAsDraft}>Save as new skill draft</Button>
          <Button variant="outline" type="button" disabled={disabled || !session || selected?.redacted} onClick={() => selectSkill("activate")}>Use in this session</Button>
          <Button variant="outline" type="button" disabled={disabled || !session} onClick={() => selectSkill("deactivate")}>Remove from session</Button></>}
        <Button variant="outline" type="button" disabled={disabled || selected?.redacted} onClick={() => { setMode("edit"); setConfirmRemove(false); }}>Edit {kind}</Button>
        <Button variant="outline" type="button" disabled={disabled} onClick={() => setConfirmRemove(true)}>Remove {kind}</Button></div></>}
      <ConfirmAction open={confirmRemove} onOpenChange={setConfirmRemove} title="Confirm removal"
        description={`Permanently remove this ${selected?.scope} ${kind}? This cannot be undone here.`}
        action="Confirm remove" cancel={`Keep ${kind}`} disabled={disabled} onConfirm={remove} />
    </section>}</div>
  </section>;
}
