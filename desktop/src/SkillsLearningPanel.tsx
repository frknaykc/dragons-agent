import { Badge } from "./components/ui/badge.js";
import { CodeBlockContent } from "./components/ui/code-block.js";
import { Card, CardDescription, CardTitle } from "./components/ui/card.js";
import { EmptyState } from "./components/ui/empty.js";
import { LoadingStatus } from "./components/ui/spinner.js";
import { FeedbackMessage } from "./components/ui/alert.js";
import { useCallback, useEffect, useRef, useState } from "react";
import { useStore } from "@nanostores/react";
import { Button } from "./components/ui/button.js";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle } from "./components/ui/dialog.js";
import type { KnowledgeDocument } from "../../dist/desktop/knowledge-service.js";
import { SKILL_LEARNING_ERROR_CODES, SkillLearningContractError, validateSkillLearningRequest, validateSkillLearningResult,
  type SkillLearningPin, type SkillLearningRequest, type SkillLearningResult, type SkillLearningSuggestion, type SkillLearningTarget } from "../../src/skill-learning-contracts.js";
import { presentation } from "./presentation.js";

type Success = Extract<SkillLearningResult, { ok: true }>;
type Mutation = Extract<SkillLearningRequest, { confirmed: true }>;
type Props = { readSkill: (target: SkillLearningTarget) => Promise<KnowledgeDocument>; onEdit: (doc: KnowledgeDocument) => void };
type Review = { suggestion: SkillLearningSuggestion; docs: KnowledgeDocument[]; expected: SkillLearningPin; generation: number };
const reasons = {
  no_observation: "No retained observation for this revision.", changed: "Only a different revision has retained observations.",
  stale: "The last retained inclusion is outside the recent activity window.", duplicate: "Two documents have identical digests.",
};
async function request(sessionId: string, input: SkillLearningRequest): Promise<Success> {
  const checked = validateSkillLearningRequest(input);
  const reply = await window.dragons.request({ type: "skills_learning", sessionId, content: JSON.stringify(checked) });
  if (!reply.ok) throw new SkillLearningContractError(SKILL_LEARNING_ERROR_CODES.find(code => code === reply.error.code) ?? "UNAVAILABLE");
  const result = validateSkillLearningResult(reply.value, checked);
  if (!result.ok) throw new SkillLearningContractError(result.code);
  return result;
}
function Target({ target }: { target: SkillLearningTarget }) {
  return <dl className="hub-pin"><dt>Skill</dt><dd>{target.id}</dd><dt>Scope</dt><dd>{target.scope}</dd>
    <dt>Workspace</dt><dd>{target.workspace ?? "All workspaces in this profile"}</dd><dt>SHA-256</dt><dd>{target.digest}</dd></dl>;
}
function Suggestion({ suggestion }: { suggestion: SkillLearningSuggestion }) {
  return <><h3>{suggestion.kind === "merge" ? "Duplicate review" : suggestion.kind === "archive" ? "Archive candidate" : "Maintenance review"}</h3>
    <p>{reasons[suggestion.reason]}</p><Target target={suggestion.target} />{suggestion.other && <Target target={suggestion.other} />}</>;
}
export function SkillsLearningPanel(props: Props) {
  const session = useStore(presentation.currentSession);
  const epoch = useStore(presentation.sessionLifecycle);
  const profile = useStore(presentation.profiles)?.current ?? null;
  const { stopped } = useStore(presentation.activity);
  if (stopped) return <FeedbackMessage variant="warning">Learning is unavailable while disconnected.</FeedbackMessage>;
  if (!session) return <EmptyState size="compact" announce description="Attach a saved session to review learning." />;
  return <Learning key={`${session}:${epoch}:${profile}`} {...props} session={session} profile={profile} />;
}
function Learning({ session, profile, readSkill, onEdit }: Props & { session: string; profile: string | null }) {
  const activity = useStore(presentation.activity);
  const [view, setView] = useState<Success | null>(null);
  const [confirmation, setConfirmation] = useState<Mutation | null>(null);
  const [review, setReview] = useState<Review | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const generation = useRef(0);
  const alive = useRef(false);
  const working = useRef(false);
  const fallbackFocus = useRef<HTMLButtonElement>(null);
  const cancelButton = useRef<HTMLButtonElement>(null);
  const trigger = useRef<HTMLElement | null>(null);
  const needsFocus = useRef(false);
  useEffect(() => {
    alive.current = true;
    const invalidate = () => { generation.current++; setView(null); setReview(null); setConfirmation(null); setError(""); setNotice(""); needsFocus.current = false; };
    const stops = [presentation.currentSession.listen(invalidate), presentation.sessionLifecycle.listen(invalidate), presentation.pane.listen(invalidate),
      presentation.profiles.listen((a, b) => { if (a?.current !== b?.current) invalidate(); }),
      presentation.activity.listen((a, b) => { if (a.stopped !== b?.stopped || a.busy !== b?.busy) invalidate(); })];
    return () => { alive.current = false; generation.current++; stops.forEach(stop => stop()); };
  }, []);
  const owned = useCallback((g: number) => alive.current && generation.current === g && presentation.currentSession.get() === session
    && (presentation.profiles.get()?.current ?? null) === profile && !presentation.activity.get().stopped, [session, profile]);
  // One host operation at a time. A secondary read must check ownership before issuing more IPC.
  const run = useCallback(async (op: (current: () => boolean) => Promise<void>) => {
    const g = generation.current;
    if (!owned(g) || working.current || presentation.activity.get().busy) return;
    working.current = true; setPending(true); setError(""); setNotice(""); setConfirmation(null); setReview(null);
    try { await op(() => owned(g)); }
    catch (cause) {
      if (owned(g)) {
        const code = cause instanceof SkillLearningContractError ? cause.code : "UNAVAILABLE";
        setView(null); setError(`Review unavailable (${code}). Refresh status before trying again.`);
      }
    } finally { working.current = false; if (alive.current) setPending(false); }
  }, [owned]);
  const load = useCallback((input: SkillLearningRequest) => run(async current => {
    const result = await request(session, input); if (!current()) return;
    setView(result);
    if (result.action === "dismiss" || result.action === "archive") {
      setNotice(result.action === "archive" ? "Skill archived." : "Suggestion dismissed. The skill was not changed.");
      const next = await request(session, { action: "suggestions" }); if (current()) setView(next);
    } else if (result.action === "reset") setNotice("Learning evidence reset. Recording is off.");
    else if (result.action === "disable") setNotice("Profile recording disabled. Retained evidence was not reset.");
  }), [run, session]);
  useEffect(() => { void load({ action: "status" }); }, [load]);
  const openReview = (suggestion: SkillLearningSuggestion) => run(async current => {
    const fresh = await request(session, { action: "suggestions" }); if (!current()) return;
    // Both objects are reconstructed by the shared validator (canonical key order).
    if (fresh.action !== "suggestions" || !fresh.entries.some(s => JSON.stringify(s) === JSON.stringify(suggestion))) throw new SkillLearningContractError("CONFLICT");
    setView(fresh);
    const docs: KnowledgeDocument[] = [];
    for (const target of [suggestion.target, suggestion.other]) {
      if (!target) continue;
      try { docs.push(await readSkill(target)); } catch { throw new SkillLearningContractError("CONFLICT"); }
      if (!current()) return;
    }
    if (suggestion.kind === "maintenance") onEdit(docs[0]!);
    else setReview({ suggestion, docs, expected: fresh.status.pin, generation: generation.current });
  });
  const archiveRequest: Mutation | null = review?.suggestion.kind === "archive" && review.suggestion.target.scope === "USER" && review.docs[0]?.redacted === false
    ? { action: "archive", expected: review.expected, suggestion: review.suggestion, confirmed: true } : null;
  const disabled = activity.busy || pending;
  const status = view?.status;
  const healthy = status?.state === "absent" || status?.state === "ready";
  const damaged = status?.state === "corrupt" || status?.state === "linked" || status?.state === "oversized";
  useEffect(() => { if (!disabled && needsFocus.current) { needsFocus.current = false; if (document.activeElement === document.body) fallbackFocus.current?.focus(); } }, [disabled]);
  const confirm = (input: Mutation, button: HTMLElement) => { trigger.current = button; setConfirmation(input); };
  return <section className="knowledge-panel hub-panel" aria-label="Skill learning" aria-busy={pending}>
    <header className="knowledge-toolbar"><div><h2>Skill learning</h2><p>Profile: {profile ?? "host-selected"} · Local review</p>
      <p>An observation means this revision was included in committed run context. It does not measure effectiveness. No observation is not proof a skill was unused.</p></div>
      <Button variant="outline" ref={fallbackFocus} type="button" disabled={disabled} onClick={() => void load({ action: "status" })}>Refresh status</Button></header>
    {pending && <LoadingStatus>Reading or updating learning metadata…</LoadingStatus>}{activity.busy && <FeedbackMessage variant="warning">Wait for the active operation.</FeedbackMessage>}
    {error && <FeedbackMessage variant="destructive">{error}</FeedbackMessage>}{notice && <FeedbackMessage variant="success">{notice}</FeedbackMessage>}
    {status && <><h3>Recording: <Badge variant={damaged ? "warning" : status.enabled ? "success" : "secondary"}>{damaged ? "blocked by damaged evidence" : status.enabled ? "on" : "off"}</Badge></h3>
      <FeedbackMessage variant={damaged ? "warning" : "default"} role="note">{status.state === "absent" ? "No learning store. Recording has not been set up." : status.state === "ready" ? "Learning store ready." : `Learning store: ${status.state}. Evidence cannot be inspected; this is not an empty history.`}</FeedbackMessage>
      <p>Retention: {status.retentionDays} days · Deduplication: {status.dedupeDays} days · Coverage is incomplete.</p>
      <FeedbackMessage variant={status.dropped || status.lastError ? "warning" : "default"} role="note">Known losses in this host lifetime: {status.dropped}{status.lastError && ` · Last error: ${status.lastError}`}</FeedbackMessage>
      <div className="knowledge-actions">{(healthy || damaged) && <Button variant="outline" type="button" disabled={disabled} onClick={e => confirm({ action: damaged || status.enabled ? "disable" : "enable", expected: status.pin, confirmed: true }, e.currentTarget)}>{damaged || status.enabled ? "Disable" : "Enable"} recording</Button>}
        {healthy && <>
        <Button variant="outline" type="button" disabled={disabled} onClick={() => void load({ action: "usage" })}>View usage</Button>
        <Button variant="outline" type="button" disabled={disabled} onClick={() => void load({ action: "suggestions" })}>View suggestions</Button></>}
        {status.state !== "absent" && status.state !== "unavailable" && <Button variant="outline" type="button" disabled={disabled} onClick={e => confirm({ action: "reset", expected: status.pin, confirmed: true }, e.currentTarget)}>Reset learning evidence</Button>}
      </div></>}
    {view?.action === "usage" && <section aria-label="Observed usage"><h3>Observed usage</h3>{view.entries.length === 0 && <EmptyState size="compact" description="No retained observations in this window." />}
      {view.entries.map(row => <Card size="sm" key={JSON.stringify(row.target)} asChild><article className="hub-card"><Target target={row.target} /><CardDescription asChild><p>{row.count} inclusions · {row.revisionState} revision</p></CardDescription>
        <dl className="hub-pin"><dt>First inclusion</dt><dd><time dateTime={row.firstIncludedAt}>{row.firstIncludedAt}</time></dd><dt>Last inclusion</dt><dd><time dateTime={row.lastIncludedAt}>{row.lastIncludedAt}</time></dd></dl></article></Card>)}</section>}
    {view?.action === "suggestions" && <section aria-label="Learning suggestions"><h3>Suggestions</h3>{view.entries.length === 0 && <EmptyState size="compact" description="No current suggestions." />}
      {view.entries.map(s => <Card size="sm" key={JSON.stringify(s)} asChild><article className="hub-card"><Suggestion suggestion={s} /><div className="knowledge-actions">
        <Button variant="outline" type="button" disabled={disabled} onClick={e => { trigger.current = e.currentTarget; void openReview(s); }}>{s.kind === "maintenance" ? "Review in editor" : s.kind === "merge" ? "Compare documents" : "Preview archive candidate"}</Button>
        <Button variant="outline" type="button" disabled={disabled} onClick={e => confirm({ action: "dismiss", expected: view.status.pin, suggestion: s, confirmed: true }, e.currentTarget)}>Dismiss suggestion</Button></div></article></Card>)}</section>}
    <Dialog open={!!confirmation || !!review} onOpenChange={open => { if (!open) { setReview(null); setConfirmation(null); } }}><DialogContent className="hub-dialog knowledge-panel" onCloseAutoFocus={e => { e.preventDefault(); if (working.current) needsFocus.current = true; else (trigger.current?.isConnected ? trigger.current : fallbackFocus.current)?.focus(); }}>
        <DialogTitle>{confirmation ? `Confirm ${confirmation.action}` : review?.suggestion.kind === "merge" ? "Compare documents" : "Archive candidate preview"}</DialogTitle>
        <DialogDescription>{confirmation ? ({ enable: "Record future committed context inclusions for this profile?", disable: "Stop recording? Retained observations are preserved.", reset: "Replace learning evidence and dismissals with an empty store and turn recording off? No skill documents are changed.", dismiss: "Hide this exact suggestion? Only review metadata changes; the skill stays unchanged.", archive: "Archive the USER skill revision shown below? It will no longer be an installed skill in this profile." })[confirmation.action]
          : review?.suggestion.kind === "merge" ? "Read both documents. No automatic merge or deletion is available." : archiveRequest ? "Review the full revision before choosing whether to archive it." : "Read-only review. Archiving is not available here; closing leaves the skill unchanged."}</DialogDescription>
        {confirmation?.action === "dismiss" && <Suggestion suggestion={confirmation.suggestion} />}
        {review?.docs.map(doc => <Card size="sm" key={doc.id} asChild><article className="hub-card"><CardTitle asChild><h3>{doc.scope} · {doc.id}</h3></CardTitle><CardDescription asChild><p>{doc.revision}</p></CardDescription>{doc.redacted && <FeedbackMessage variant="warning" role="note">Credential-like text was redacted.</FeedbackMessage>}<CodeBlockContent wrap className="knowledge-content">{doc.content}</CodeBlockContent></article></Card>)}
        <div className="knowledge-actions"><DialogClose type="button" ref={cancelButton}>{confirmation ? "Cancel" : "Close review"}</DialogClose>
          {archiveRequest && !confirmation && <Button variant="outline" type="button" disabled={disabled} onClick={() => { setConfirmation(archiveRequest); cancelButton.current?.focus(); }}>Archive this revision</Button>}
          {confirmation && <Button variant="outline" type="button" disabled={disabled} onClick={() => {
            if (confirmation.action !== "archive" || (review && owned(review.generation))) void load(confirmation);
          }}>Confirm {confirmation.action}</Button>}</div>
      </DialogContent></Dialog>
  </section>;
}
