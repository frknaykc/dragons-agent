import { CodeBlockContent } from "./components/ui/code-block.js";
import { Avatar, AvatarFallback } from "./components/ui/avatar.js";
import { Badge } from "./components/ui/badge.js";
import { EmptyState } from "./components/ui/empty.js";
import { FieldSet } from "./components/ui/field.js";
import { Label } from "./components/ui/label.js";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "./components/ui/tabs.js";
import { FeedbackMessage } from "./components/ui/alert.js";
import { useEffect, useId, useRef, useState } from "react";
import { Bot, Code, Search, PenLine, Sparkles } from "lucide-react";
import { Button } from "./components/ui/button.js";
import { Input } from "./components/ui/input.js";
import { NativeSelect, NativeSelectOption } from "./components/ui/native-select.js";
import { Textarea } from "./components/ui/textarea.js";
import type { DesktopBot as StoredBot, DesktopBotInput as StoredInput } from "../../dist/desktop/bot-service.js";
import "./bot-editor.css";

const avatars = { bot: { label: "Bot", Icon: Bot }, code: { label: "Code", Icon: Code }, research: { label: "Research", Icon: Search }, write: { label: "Writer", Icon: PenLine }, spark: { label: "Spark", Icon: Sparkles } } as const;
export type BotAvatarName = keyof typeof avatars;
export type BotInput = StoredInput & { avatar?: BotAvatarName };
export type BotDefinition = StoredBot & { avatar?: BotAvatarName };
export function validAvatar(value: unknown): value is BotAvatarName { return typeof value === "string" && Object.hasOwn(avatars, value); }
export function BotAvatar({ bot }: { bot: Pick<BotDefinition, "name" | "avatar"> }) {
  const avatar = bot.avatar ? avatars[bot.avatar] : null;
  const Icon = avatar?.Icon;
  return <Avatar aria-label={avatar ? `${avatar.label} avatar` : "Initial avatar"}>
    <AvatarFallback>{Icon ? <Icon size="var(--icon-lg)" aria-hidden="true" /> : bot.name.slice(0, 1).toUpperCase()}</AvatarFallback>
  </Avatar>;
}
export type BotProvider = { id: string; label: string; defaultModel: string };
type Fields = { draft: BotInput; onChange: (value: BotInput) => void; providers: BotProvider[]; skillText: string; onSkills: (value: string) => void; skillsValid: boolean };
const templates = {
  "Blank Bot": { category: "Custom", instructions: "" },
  "Coding Agent": { category: "Coding", instructions: "Inspect the project conventions before editing. Make focused changes, preserve existing work, and verify affected behavior with tests." },
  "Research Assistant": { category: "Research", instructions: "Research the requested topic. Distinguish evidence from inference, cite sources, and state unresolved questions." },
  "Security Reviewer": { category: "Coding", instructions: "Review the authorized workspace for security defects. Trace input and authority boundaries; report reproducible evidence and proposed fixes. Do not change files without an explicit request." },
  "Content Writer": { category: "Personal", instructions: "Write for the requested audience and purpose. Preserve factual accuracy and use plain, specific language." },
} as const;
const bounded = (value: string, limit: number) => value.length <= limit && !/[\u0000-\u0008\u000b-\u001f\u007f]/.test(value);
export const validIdentity = (draft: BotInput) => !!draft.name.trim() && bounded(draft.name, 80) && !/[\r\n]/.test(draft.name) && bounded(draft.description, 500) && (draft.avatar === undefined || validAvatar(draft.avatar));
export const validIntelligence = (draft: BotInput, providers: BotProvider[]) => providers.some((provider) => provider.id === draft.provider) && !!draft.model.trim() && bounded(draft.model, 256) && !/[\r\n]/.test(draft.model) && bounded(draft.instructions, 8000);
export function IdentityFields({ draft, onChange }: Pick<Fields, "draft" | "onChange">) {
  return <>
    <Label>Name<Input required maxLength={80} value={draft.name} onChange={(event) => onChange({ ...draft, name: event.target.value })} /></Label>
    <div className="bot-avatar-choice"><BotAvatar bot={draft} /><Label>Avatar<NativeSelect value={draft.avatar ?? ""} onChange={(event) => {
      const { avatar: _avatar, ...rest } = draft;
      onChange(event.target.value ? { ...rest, avatar: event.target.value as BotAvatarName } : rest);
    }}><NativeSelectOption value="">Name initial</NativeSelectOption>{Object.entries(avatars).map(([id, { label }]) => <NativeSelectOption key={id} value={id}>{label}</NativeSelectOption>)}</NativeSelect></Label></div>
    <Label>Description<Textarea rows={3} maxLength={500} value={draft.description} onChange={(event) => onChange({ ...draft, description: event.target.value })} /></Label>
    <p className="bot-field-hint">Local icons only. No image upload or external avatar requests.</p>
  </>;
}
function ModelFields({ draft, onChange, providers }: Pick<Fields, "draft" | "onChange" | "providers">) {
  return <>
    <Label>Provider<NativeSelect required value={draft.provider} onChange={(event) => {
      const provider = providers.find((item) => item.id === event.target.value);
      onChange({ ...draft, provider: event.target.value, model: provider?.defaultModel ?? "" });
    }}><NativeSelectOption value="">Select provider</NativeSelectOption>{draft.provider && !providers.some((provider) => provider.id === draft.provider) && <NativeSelectOption value={draft.provider}>{draft.provider} (unavailable)</NativeSelectOption>}{providers.map((provider) => <NativeSelectOption key={provider.id} value={provider.id}>{provider.label}</NativeSelectOption>)}</NativeSelect></Label>
    <Label>Model<Input required maxLength={256} value={draft.model} onChange={(event) => onChange({ ...draft, model: event.target.value })} /></Label>
    <ThinkingLevel />
  </>;
}
function ThinkingLevel() {
  return <><Label>Thinking level<NativeSelect disabled value="unavailable"><NativeSelectOption value="unavailable">Not configurable per bot</NativeSelectOption></NativeSelect></Label><p className="bot-field-hint">Reasoning is managed by the current profile/provider. Use Thinking in the conversation composer after starting a chat; this bot does not store a thinking-level override.</p></>;
}
function InstructionsFields({ draft, onChange }: Pick<Fields, "draft" | "onChange">) {
  return <><Label>Instructions<Textarea rows={8} maxLength={8000} value={draft.instructions} onChange={(event) => onChange({ ...draft, instructions: event.target.value })} /></Label><InstructionsNotice /></>;
}
function InstructionsNotice() {
  return <FeedbackMessage role="note">System instructions are not supported per bot. Saved instructions become a visible first-message user draft, not a system prompt. Start Chat does not send it.</FeedbackMessage>;
}
function CapabilitiesNotice() {
  return <FeedbackMessage role="note"><h4>Tools &amp; permissions</h4><p>Workspace tools remain behind the runtime approval boundary. Bot instructions never grant WRITE or EXECUTE permission. Tool selection is made in the conversation composer, not stored in this definition.</p><p>Skills are context, not permission grants. References must exist and pass host validation when starting a chat.</p></FeedbackMessage>;
}
function SkillsFields({ skillText, onSkills, skillsValid }: Pick<Fields, "skillText" | "onSkills" | "skillsValid">) {
  return <><Label>Skills (one USER:id or PROJECT:id per line)<Textarea rows={5} maxLength={1024} value={skillText} onChange={(event) => onSkills(event.target.value)} /></Label>{!skillsValid && <FeedbackMessage variant="destructive">Use up to 8 unique USER:id or PROJECT:id references with lowercase skill IDs.</FeedbackMessage>}<CapabilitiesNotice /></>;
}
type EditorActions = { disabled: boolean; canSave: boolean; onSave: () => void; onCancel: () => void };
export function BotWizard(props: Fields & EditorActions) {
  const [step, setStep] = useState(0);
  const [template, setTemplate] = useState<keyof typeof templates>("Blank Bot");
  const steps = ["Identity", "Intelligence", "Capabilities"];
  const id = useId();
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => { heading.current?.focus(); }, [step]);
  const canAdvance = step === 0 ? validIdentity(props.draft) : validIntelligence(props.draft, props.providers);
  return <form className="bot-editor" aria-labelledby={`${id}-heading`} onSubmit={(event) => { event.preventDefault(); if (props.disabled) return; if (step < 2) { if (canAdvance) setStep(step + 1); } else if (props.canSave) props.onSave(); }}>
    <ol className="bot-wizard-steps" aria-label="Create bot progress">{steps.map((name, index) => <li key={name} aria-current={step === index ? "step" : undefined}><Badge variant={step === index ? "default" : "secondary"}>{index + 1}</Badge>{name}</li>)}</ol>
    <h3 id={`${id}-heading`} tabIndex={-1} ref={heading}>{steps[step]}</h3>
    <FieldSet disabled={props.disabled}>
      {step === 0 && <><Label>Template<NativeSelect value={template} onChange={(event) => {
        const name = event.target.value as keyof typeof templates;
        setTemplate(name); props.onChange({ ...props.draft, ...templates[name], name: name === "Blank Bot" ? "" : name });
      }}>{Object.keys(templates).map((name) => <NativeSelectOption key={name}>{name}</NativeSelectOption>)}</NativeSelect></Label><IdentityFields {...props} /></>}
      {step === 1 && <><ModelFields {...props} /><InstructionsFields {...props} /></>}
      {step === 2 && <SkillsFields {...props} />}
    </FieldSet>
    <div className="management-actions"><Button variant="outline" type="button" disabled={props.disabled} onClick={props.onCancel}>Cancel</Button>{step > 0 && <Button variant="outline" type="button" disabled={props.disabled} onClick={() => setStep(step - 1)}>Back</Button>}{step < 2 ? <Button variant="outline" type="submit" disabled={props.disabled || !canAdvance}>Next</Button> : <Button variant="outline" type="submit" disabled={props.disabled || !props.canSave}>Save Bot</Button>}</div>
  </form>;
}
const tabs = ["Overview", "Instructions", "Skills & Tools", "Memory", "Settings"] as const;
export function BotDetail(props: Omit<Fields, "draft"> & EditorActions & {
  bot: BotDefinition; draft: BotInput | null; tab: string; onTab: (tab: string) => void;
  onEdit: () => void; onDelete: () => void; onNavigate: (pane: string) => void;
}) {
  const value = props.draft ?? props.bot;
  const fields = { ...props, draft: value };
  return <Tabs className="bot-detail" value={props.tab} onValueChange={props.onTab}>
    <header><BotAvatar bot={value} /><div><h3>{value.name}</h3><Badge variant="secondary">{props.draft ? "Unsaved changes" : "Saved definition"}</Badge></div><Button variant="outline" disabled={props.disabled || !!props.draft} onClick={() => window.dispatchEvent(new CustomEvent("dragons:bot-start", { detail: { id: props.bot.id } }))}>Start Chat</Button></header>
    <TabsList aria-label="Bot details" className="bot-detail-tabs">{tabs.map(name => <TabsTrigger key={name} value={name}>{name}</TabsTrigger>)}</TabsList>
    <form className="bot-editor" onSubmit={(event) => { event.preventDefault(); if (props.draft && props.canSave && !props.disabled) props.onSave(); }}>
      <TabsContent value={props.tab}>
        <FieldSet disabled={props.disabled}>
          {props.tab === "Overview" && (props.draft ? <IdentityFields {...fields} /> : <><p>{value.description || "No description."}</p><dl className="bot-overview"><dt>Category</dt><dd>{value.category}</dd><dt>Model</dt><dd>{value.provider} · {value.model}</dd><dt>Skills</dt><dd>{value.skills.length} saved references</dd></dl><small>Updated {new Date(props.bot.updatedAt).toLocaleString()}</small><p>Changes apply to new chats only; existing conversations are kept.</p></>)}
          {props.tab === "Instructions" && (props.draft ? <InstructionsFields {...fields} /> : <><InstructionsNotice />{value.instructions ? <CodeBlockContent wrap>{value.instructions}</CodeBlockContent> : <EmptyState size="compact" description="No additional instructions." />}</>)}
          {props.tab === "Skills & Tools" && (props.draft ? <SkillsFields {...fields} /> : <><ul>{value.skills.map((skill) => <li key={`${skill.scope}:${skill.id}`}>{skill.scope}:{skill.id}</li>)}</ul>{!value.skills.length && <EmptyState description="No skills selected." />}<CapabilitiesNotice /><Button variant="outline" type="button" onClick={() => props.onNavigate("skills")}>Manage skills</Button></>)}
          {props.tab === "Memory" && <><h4>Profile & workspace memory</h4><p>Memory follows the current profile and workspace; it is not a private per-bot store. No bot-specific memory settings are persisted.</p><Button variant="outline" type="button" disabled={!!props.draft} onClick={() => props.onNavigate("memory")}>Manage memory</Button>{props.draft && <p>Save or cancel your changes before opening memory.</p>}</>}
          {props.tab === "Settings" && (props.draft ? <><Label>Category<NativeSelect value={value.category} onChange={(event) => props.onChange({ ...value, category: event.target.value as BotInput["category"] })}>{["Coding", "Research", "Personal", "Custom"].map((name) => <NativeSelectOption key={name}>{name}</NativeSelectOption>)}</NativeSelect></Label><ModelFields {...fields} /><p>Editing this bot does not alter existing conversations.</p></> : <><p>{value.category} · {value.provider} · {value.model}</p><ThinkingLevel /><p>Delete removes only the definition, not conversations.</p><Button variant="outline" type="button" onClick={props.onDelete}>Delete Bot</Button></>)}
        </FieldSet>
      </TabsContent>
      <div className="management-actions">{props.draft ? <><Button variant="outline" type="submit" disabled={props.disabled || !props.canSave}>Save Bot</Button><Button variant="outline" type="button" disabled={props.disabled} onClick={props.onCancel}>Cancel</Button>{!props.canSave && <FeedbackMessage variant="warning">Check identity, model and skill fields before saving.</FeedbackMessage>}</> : <Button variant="outline" type="button" disabled={props.disabled} onClick={props.onEdit}>Edit</Button>}</div>
    </form>
  </Tabs>;
}
