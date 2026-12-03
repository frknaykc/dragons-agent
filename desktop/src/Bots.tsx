import { ToggleGroup, ToggleGroupItem } from "./components/ui/toggle-group.js";
import { ConfirmAction } from "./components/ui/alert-dialog.js";
import { Card } from "./components/ui/card.js";
import { FieldLabel } from "./components/ui/field.js";
import { FeedbackMessage } from "./components/ui/alert.js";
import { EmptyState } from "./components/ui/empty.js";
import { LoadingStatus } from "./components/ui/spinner.js";
import { Button } from "./components/ui/button.js";
import { InputGroup, InputGroupInput } from "./components/ui/input-group.js";
import { NativeSelect, NativeSelectOption } from "./components/ui/native-select.js";
import { guardEditorDraft } from "./editor-draft.js";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useStore } from "@nanostores/react";
import { Bot, Plus, Search } from "lucide-react";
import { BotAvatar, BotDetail, BotWizard, validAvatar, validIdentity, validIntelligence, type BotDefinition as DesktopBot, type BotInput as DesktopBotInput } from "./bot-editor.js";
import { presentation, sidebarExpanded } from "./presentation.js";
import "./management.css";

const empty: DesktopBotInput = { name: "", description: "", category: "Custom", provider: "", model: "", instructions: "", skills: [] };

type Props = { onNavigate: (pane: string) => void; onDraftChange?: (dirty: boolean) => void; sidebarTarget?: HTMLElement | null; active?: boolean };
const record = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);
const text = (value: unknown, maximum: number): value is string => typeof value === "string" && value.length <= maximum && !/[\u0000-\u0008\u000b-\u001f\u007f]/.test(value);
const skillId = /^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$/;
function parseSkills(value: string): DesktopBotInput["skills"] | null {
  const lines = value.split("\n").filter((line) => line !== "");
  if (lines.length > 8 || new Set(lines).size !== lines.length) return null;
  const skills: DesktopBotInput["skills"] = [];
  for (const line of lines) {
    const [scope, id, extra] = line.split(":");
    if ((scope !== "USER" && scope !== "PROJECT") || !id || !skillId.test(id) || extra !== undefined) return null;
    skills.push({ scope, id });
  }
  return skills;
}
function botValue(value: unknown): DesktopBot {
  if (!record(value) || !text(value.id, 36) || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value.id)
    || (Object.hasOwn(value, "avatar") && !validAvatar(value.avatar))
    || !text(value.name, 80) || !value.name.trim() || !text(value.description, 500) || !text(value.instructions, 8000)
    || !text(value.provider, 63) || !/^[a-zA-Z0-9][a-zA-Z0-9_-]*$/.test(value.provider) || !text(value.model, 256) || !value.model.trim()
    || !["Coding", "Research", "Personal", "Custom"].includes(String(value.category))
    || !text(value.createdAt, 32) || !Number.isFinite(Date.parse(value.createdAt)) || !text(value.updatedAt, 32) || !Number.isFinite(Date.parse(value.updatedAt))
    || !Array.isArray(value.skills) || value.skills.length > 8
    || !value.skills.every((skill) => record(skill) && (skill.scope === "USER" || skill.scope === "PROJECT") && text(skill.id, 64) && skillId.test(skill.id))
    || new Set(value.skills.map((skill) => `${skill.scope}:${skill.id}`)).size !== value.skills.length) throw new Error("Invalid bot definition.");
  return value as DesktopBot;
}
export function BotsPanel(props: Props) {
  const activity = useStore(presentation.activity);
  const profile = useStore(presentation.profiles);
  if (activity.stopped) return <FeedbackMessage variant="warning">Bots unavailable while disconnected.</FeedbackMessage>;
  if (!window.dragons) return <EmptyState size="compact" announce description="Open Dragons Desktop to manage local bots." />;
  return <BotsManager key={profile?.current ?? ""} {...props} />;
}
function BotsManager({ onNavigate, onDraftChange, sidebarTarget, active = true }: Props) {
  const activity = useStore(presentation.activity);
  const [bots, setBots] = useState<DesktopBot[]>([]);
  const [providers, setProviders] = useState<{ id: string; label: string; defaultModel: string }[]>([]);
  const [selected, setSelected] = useState<DesktopBot | null>(null);
  const [draft, setDraft] = useState<DesktopBotInput | null>(null);
  const [skillText, setSkillText] = useState("");
  const skills = parseSkills(skillText);
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState("All");
  const [tab, setTab] = useState("Overview");
  const [notice, setNotice] = useState<{ text: string; variant: "default" | "success" | "warning" | "destructive" } | null>(null);
  const [busy, setBusy] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const mounted = useRef(false);
  const pending = useRef(false);
  const generation = useRef(0);
  async function load(epoch = generation.current) {
    const reply = await window.dragons.request({ type: "bot_list" });
    if (!mounted.current || generation.current !== epoch) return;
    if (!reply.ok) throw new Error("Bot list unavailable.");
    if (!Array.isArray(reply.value) || reply.value.length > 32) throw new Error("Invalid bot list.");
    const values = reply.value.map(botValue);
    if (new Set(values.map((bot) => bot.id)).size !== values.length) throw new Error("Duplicate bot IDs.");
    setBots(values); setLoaded(true);
  }
  async function loadProviders(epoch = generation.current) {
    const reply = await window.dragons.request({ type: "providers" });
    if (!mounted.current || generation.current !== epoch) return;
    if (!reply.ok || !Array.isArray(reply.value) || reply.value.length > 100
      || !reply.value.every((item) => record(item) && text(item.id, 63) && /^[a-zA-Z0-9][a-zA-Z0-9_-]*$/.test(item.id)
        && text(item.label, 128) && text(item.defaultModel, 256))
      || new Set(reply.value.map((item) => item.id)).size !== reply.value.length) throw new Error("Providers unavailable.");
    setProviders(reply.value as typeof providers);
  }
  useEffect(() => {
    mounted.current = true;
    const epoch = ++generation.current;
    void load(epoch).catch(() => mounted.current && generation.current === epoch && setNotice({ text: "Bots could not be loaded.", variant: "destructive" }));
    void loadProviders(epoch).catch(() => undefined);
    return () => { mounted.current = false; generation.current++; };
  }, []);
  useEffect(() => {
    const dirty = draft !== null;
    onDraftChange?.(dirty);
    const release = guardEditorDraft(dirty);
    return () => { release(); onDraftChange?.(false); };
  }, [draft !== null, onDraftChange]);
  const disabled = busy || activity.busy || activity.stopped;
  async function refresh() {
    if (disabled || draft || pending.current) return;
    pending.current = true; setBusy(true); setNotice(null);
    try {
      await load(); await loadProviders();
      if (mounted.current) { setSelected(null); setConfirmDelete(false); }
    } catch { if (mounted.current) setNotice({ text: "Bots could not be refreshed. Try again when the active operation finishes.", variant: "destructive" }); }
    finally { pending.current = false; if (mounted.current) setBusy(false); }
  }
  async function save() {
    if (!draft || !skills || !validIdentity(draft) || !validIntelligence(draft, providers) || disabled || pending.current) return;
    pending.current = true; setBusy(true); setNotice(null);
    try {
      const reply = await window.dragons.request({ type: "bot_save", content: JSON.stringify({ ...draft, skills }), ...(selected ? { id: selected.id } : {}) });
      if (!mounted.current) return;
      if (!reply.ok) throw new Error(reply.error.message);
      const value = botValue(reply.value);
      if (selected && value.id !== selected.id) throw new Error("Bot selection changed.");
      setSelected(value); setDraft(null); setTab("Overview");
      try { await load(); if (mounted.current) setNotice({ text: "Bot saved.", variant: "success" }); }
      catch { if (mounted.current) setNotice({ text: "Bot saved, but the list could not be refreshed.", variant: "warning" }); }
    } catch { if (mounted.current) setNotice({ text: "Bot could not be saved. Check the fields and provider.", variant: "destructive" }); }
    finally { pending.current = false; if (mounted.current) setBusy(false); }
  }
  async function remove() {
    if (!selected || draft || disabled || pending.current) return;
    pending.current = true; setBusy(true);
    try {
      const reply = await window.dragons.request({ type: "bot_remove", id: selected.id });
      if (!mounted.current) return;
      if (!reply.ok) throw new Error(reply.error.message);
      if (reply.value !== true) throw new Error("Removal was not confirmed.");
      setSelected(null); setDraft(null); setConfirmDelete(false);
      try { await load(); if (mounted.current) setNotice({ text: "Bot removed. Existing conversations were kept.", variant: "success" }); }
      catch { if (mounted.current) setNotice({ text: "Bot removed, but the list could not be refreshed. Existing conversations were kept.", variant: "warning" }); }
    } catch { if (mounted.current) setNotice({ text: "Bot could not be removed.", variant: "destructive" }); }
    finally { pending.current = false; if (mounted.current) setBusy(false); }
  }
  function edit() {
    if (!selected || draft || disabled) return;
    const { id: _id, createdAt: _created, updatedAt: _updated, ...input } = selected;
    setDraft(input); setSkillText(input.skills.map((skill) => `${skill.scope}:${skill.id}`).join("\n")); setConfirmDelete(false);
  }
  const filtered = bots.filter((bot) => (category === "All" || bot.category === category)
    && `${bot.name} ${bot.description} ${bot.provider} ${bot.model}`.toLowerCase().includes(query.toLowerCase()));
  function createBot() {
    if (disabled || draft || !loaded || bots.length >= 32) return;
    setSelected(null); setSkillText(""); setConfirmDelete(false); setNotice(null);
    setDraft({ ...empty, provider: providers[0]?.id ?? "", model: providers[0]?.defaultModel ?? "" });
    sidebarExpanded.set(false);
  }
  return <section className="management-panel" aria-label="Bots">
    {sidebarTarget && createPortal(<div className="contextual-navigation" hidden={!active}>
      <Button variant="outline" className="new-session" disabled={disabled || !!draft || !loaded || bots.length >= 32} onClick={createBot}><Plus size="var(--icon-sm)" />New Bot</Button>
      <InputGroup asChild><FieldLabel className="session-search"><Search size="var(--icon-sm)" /><InputGroupInput aria-label="Search bots" maxLength={256} value={query} onChange={(event) => setQuery(event.target.value)} /></FieldLabel></InputGroup>
      <FieldLabel>Category<NativeSelect aria-label="Filter bots by category" value={category} onChange={(event) => setCategory(event.target.value)}>{["All", "Coding", "Research", "Personal", "Custom"].map((name) => <NativeSelectOption key={name}>{name}</NativeSelectOption>)}</NativeSelect></FieldLabel>
      <div className="sidebar-scroll"><div className="section-heading"><h2>Saved bots</h2><span>{filtered.length}</span></div>
        {!loaded && !notice && <LoadingStatus className="sidebar-empty">Loading bots…</LoadingStatus>}
        {loaded && !filtered.length && <EmptyState size="compact" description={bots.length ? "No matching bots." : "No bots yet."} />}
        {filtered.map((bot) => <Button variant="ghost" className="management-nav-item" key={bot.id} aria-current={selected?.id === bot.id ? "page" : undefined} disabled={disabled || !!draft} onClick={() => { setSelected(bot); setTab("Overview"); setConfirmDelete(false); sidebarExpanded.set(false); }}><Bot size="var(--icon-sm)" /><span><strong>{bot.name}</strong><small>{bot.provider} · {bot.model}</small></span></Button>)}
      </div>
    </div>, sidebarTarget)}
    <header><h2>Bots</h2><Button variant="outline" disabled={disabled || !!draft} onClick={() => void refresh()}>Refresh bots</Button>{!sidebarTarget && <Button variant="outline" disabled={disabled || !!draft || !loaded || bots.length >= 32} onClick={createBot}><Plus size="var(--icon-sm)" />Create Bot</Button>}</header>
    {notice && <FeedbackMessage variant={notice.variant}>{notice.text}</FeedbackMessage>}
    {loaded && !providers.length && <FeedbackMessage variant="warning">Provider choices unavailable. Refresh bots before creating or changing a provider.</FeedbackMessage>}
    {draft && !selected ? <BotWizard draft={draft} onChange={setDraft} providers={providers} skillText={skillText} onSkills={setSkillText} skillsValid={!!skills} disabled={disabled} canSave={!!skills && validIdentity(draft) && validIntelligence(draft, providers)} onSave={() => void save()} onCancel={() => { setDraft(null); setTab("Overview"); }} /> : selected ? <>
      <Button variant="outline" disabled={disabled || !!draft} onClick={() => { setSelected(null); setConfirmDelete(false); }}>Back to bots</Button>
      <BotDetail bot={selected} draft={draft} onChange={setDraft} providers={providers} skillText={skillText} onSkills={setSkillText} skillsValid={!!skills} disabled={disabled} canSave={!!draft && !!skills && validIdentity(draft) && validIntelligence(draft, providers)} onSave={() => void save()} onCancel={() => { setDraft(null); setTab("Overview"); }} tab={tab} onTab={setTab} onEdit={edit} onDelete={() => setConfirmDelete(true)} onNavigate={onNavigate} />
      <ConfirmAction open={confirmDelete} onOpenChange={setConfirmDelete} title="Confirm bot deletion"
        description="Delete this definition? Existing conversations are retained." action="Confirm delete" cancel="Keep Bot"
        disabled={disabled || !!draft} onConfirm={() => void remove()} />
    </> : sidebarTarget ? <EmptyState icon={Bot} title="Your local bots" description="Select a bot in the sidebar to view or edit its model, instructions and skills, or use New Bot to create one." /> : <>
      <InputGroup asChild><FieldLabel><Search size="var(--icon-sm)" /><InputGroupInput aria-label="Search bots" maxLength={256} value={query} onChange={(event) => setQuery(event.target.value)} /></FieldLabel></InputGroup>
      <ToggleGroup type="single" aria-label="Bot categories" value={category} onValueChange={value => { if (value) setCategory(value); }}>
        {["All", "Coding", "Research", "Personal", "Custom"].map(name => <ToggleGroupItem key={name} value={name}>{name}</ToggleGroupItem>)}
      </ToggleGroup>
      {!loaded && !notice && <LoadingStatus skeleton>Loading bots…</LoadingStatus>}
      {loaded && !filtered.length && <EmptyState description={bots.length ? "No bots match these filters." : "No bots yet. Create a bot to save model, instructions and skill selections."} />}
      <div className="bot-grid">{filtered.map((bot) => <Card size="sm" key={bot.id}><Button variant="outline" className="bot-card" disabled={disabled} onClick={() => { setSelected(bot); setTab("Overview"); }}><BotAvatar bot={bot} /><strong>{bot.name}</strong><small>{bot.description}</small><small>{bot.provider} · {bot.model}</small><small><Bot size="var(--icon-xs)" />{bot.skills.length} skills · Saved definition</small></Button></Card>)}</div>
    </>}
  </section>;
}
