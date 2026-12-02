import { useEffect, useState } from "react";
import { useStore } from "@nanostores/react";
import { presentation } from "./presentation.js";
import { Attachment, AttachmentAction, AttachmentTitle } from "./components/ui/attachment.js";

type Reference = { start: number; end: number; kind: string; path: string };
/** Draft decoration only; the trusted runtime resolves and revalidates every reference on send. */
function references(text: string): Reference[] {
  const entries: Reference[] = [];
  let ticks = 0;
  for (let i = 0; i < Math.min(text.length, 16000) && entries.length < 8; i++) {
    if (text[i] === "`") {
      let count = 1; while (text[i + count] === "`") count++;
      if (!ticks) ticks = count; else if (ticks === count) ticks = 0;
      i += count - 1; continue;
    }
    if (ticks || text[i] !== "@" || (i > 0 && !/\s/.test(text[i - 1]!))) continue;
    const match = /^@(file|folder|image|url)\(([^()\p{C}]{1,2048})\)(?=\s|$)/u.exec(text.slice(i));
    if (!match) continue;
    entries.push({ start: i, end: i + match[0].length, kind: match[1]!, path: match[2]! }); i += match[0].length - 1;
  }
  return entries;
}
export function ComposerContext() {
  const session = useStore(presentation.currentSession);
  const lifecycle = useStore(presentation.sessionLifecycle);
  const activity = useStore(presentation.activity);
  const [draft, setDraft] = useState("");
  const [skills, setSkills] = useState<{ id: string; scope: string }[]>([]);
  const [skillRevision, setSkillRevision] = useState(0);
  useEffect(() => {
    const changed = () => setSkillRevision((value) => value + 1);
    window.addEventListener("dragons:skills-changed", changed);
    return () => window.removeEventListener("dragons:skills-changed", changed);
  }, []);
  useEffect(() => {
    const prompt = document.getElementById("prompt") as HTMLTextAreaElement | null;
    const update = () => setDraft(prompt?.value.slice(0, 16000) ?? "");
    update(); prompt?.addEventListener("input", update);
    return () => prompt?.removeEventListener("input", update);
  }, [session, lifecycle, activity.busy]);
  useEffect(() => {
    setSkills([]);
    if (!session || activity.busy || activity.stopped) return;
    let live = true;
    void window.dragons.request({ type: "session_transcript", sessionId: session }).then((reply) => {
      if (!live || !reply.ok) return;
      const value = reply.value as { skills?: unknown };
      if (!Array.isArray(value?.skills) || value.skills.length > 32) return;
      const selected = value.skills.filter((skill): skill is { id: string; scope: string } => !!skill && typeof skill.id === "string"
        && /^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$/.test(skill.id) && (skill.scope === "USER" || skill.scope === "PROJECT"));
      if (selected.length === value.skills.length) setSkills(selected);
    }).catch(() => {});
    return () => { live = false; };
  }, [session, lifecycle, activity.busy, activity.stopped, skillRevision]);
  if (!session || activity.stopped) return null;
  const refs = references(draft);
  if (!refs.length && !skills.length) return null;
  return <div className="composer-context" aria-label="Selected context">
    {skills.map((skill) => <span key={`${skill.scope}:${skill.id}`} title="Selected skill from the saved session">{skill.scope} skill · {skill.id}</span>)}
    {refs.map((ref) => <Attachment key={`${lifecycle}:${ref.start}`} title={`${ref.path} · rechecked on send`}><AttachmentTitle>{ref.kind} · {ref.path.slice(0, 100)}</AttachmentTitle>
      <AttachmentAction type="button" aria-label={`Remove ${ref.kind} reference ${ref.path}`} disabled={activity.busy} onClick={() => {
        const state = presentation.activity.get();
        const prompt = document.getElementById("prompt") as HTMLTextAreaElement | null;
        if (state.busy || state.stopped || presentation.sessionLifecycle.get() !== lifecycle || presentation.currentSession.get() !== session || !prompt || prompt.disabled || prompt.value !== draft) return;
        prompt.value = draft.slice(0, ref.start) + draft.slice(ref.end);
        prompt.dispatchEvent(new Event("input", { bubbles: true })); prompt.focus();
      }}>×</AttachmentAction></Attachment>)}
    {!!refs.length && <small>Draft references · rechecked on send</small>}
  </div>;
}
