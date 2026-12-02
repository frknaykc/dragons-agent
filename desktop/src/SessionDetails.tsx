import { Label } from "./components/ui/label.js";
import { navigatePane } from "./ConversationChrome.js";
import { EmptyState } from "./components/ui/empty.js";
import { LoadingStatus } from "./components/ui/spinner.js";
import { FeedbackMessage } from "./components/ui/alert.js";
import { useEffect, useRef, useState } from "react";
import { useStore } from "@nanostores/react";
import { Button } from "./components/ui/button.js";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle } from "./components/ui/dialog.js";
import { Input } from "./components/ui/input.js";
import { presentation } from "./presentation.js";
import { notify } from "./ToastNotifications.js";
import { ImportedHistory } from "./ImportedHistory.js";
import { Plan, validTasks } from "./components/ai-elements/plan.js";
import type { createDesktopSessionService } from "../../dist/desktop/session-service.js";

type Snapshot = Awaited<ReturnType<ReturnType<typeof createDesktopSessionService>["transcript"]>>;
export function SessionDetails({ context = false }: { context?: boolean }) {
  const id = useStore(presentation.currentSession);
  const lifecycle = useStore(presentation.sessionLifecycle);
  const activity = useStore(presentation.activity);
  // Keep only this panel's metadata; imported text belongs to its lifecycle-bound reader.
  const [snapshot, setSnapshot] = useState<Pick<Snapshot, "skills" | "plan"> | null>(null);
  const [notice, setNotice] = useState("");
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    const refresh = () => setRevision((value) => value + 1);
    window.addEventListener("dragons:skills-changed", refresh);
    return () => window.removeEventListener("dragons:skills-changed", refresh);
  }, []);
  useEffect(() => {
    setSnapshot(null); setNotice("");
    if (!id || activity.stopped || activity.busy) return;
    let live = true;
    void window.dragons.request({ type: "session_transcript", sessionId: id }).then((reply) => {
      if (!live || presentation.sessionLifecycle.get() !== lifecycle) return;
      const view = reply.ok ? reply.value as Snapshot : null;
      if (view && Array.isArray(view.skills) && view.skills.length <= 32 && validTasks(view.plan?.tasks)) setSnapshot({ skills: view.skills, plan: view.plan });
      else setNotice("Session details unavailable.");
    }).catch(() => live && setNotice("Session details unavailable."));
    return () => { live = false; };
  }, [id, lifecycle, activity.busy, activity.stopped, revision]);
  return <section className="session-detail-panel" aria-label={context ? "Session context" : "Session plan"}>
    <h2>{context ? "Context" : "Plan tasks"}</h2>
    {context && <ImportedHistory />}
    {!id ? <EmptyState size="compact" description="Create or resume a session first." /> : activity.stopped ? <FeedbackMessage variant="warning">Session details unavailable while disconnected.</FeedbackMessage> : activity.busy ? <FeedbackMessage>Session details refresh after the run settles.</FeedbackMessage> : !snapshot ? (notice ? <FeedbackMessage variant="warning">{notice}</FeedbackMessage> : <LoadingStatus>Loading session details…</LoadingStatus>) : context ? <>
      <h3>Selected skills</h3>{snapshot.skills.length ? <ul>{snapshot.skills.map((skill) => <li key={`${skill.scope}:${skill.id}`}>{skill.scope} · {skill.id}</li>)}</ul> : <EmptyState size="compact" description="No skills selected for this session." />}
      <p>File and image references appear in the composer before sending. Memory retrieval is runtime-selected per run; a memory list is not evidence that a note was included.</p>
      <Button variant="outline" onClick={() => navigatePane("memory")}>Inspect available memory</Button>
    </> : <Plan key={lifecycle} tasks={snapshot.plan.tasks} />}
  </section>;
}

export function SessionMetadataDialog({ sessionId: id, onClose, returnFocus }: { sessionId: string; onClose: () => void; returnFocus?: () => void }) {
  const sessions = useStore(presentation.sessions);
  const activity = useStore(presentation.activity);
  const current = sessions.find((entry) => entry.id === id);
  const [title, setTitle] = useState(current?.title ?? "");
  const [tags, setTags] = useState(current?.tags?.join(", ") ?? "");
  const [notice, setNotice] = useState("");
  const pending = useRef(false);
  const revision = useRef(0);
  useEffect(() => {
    const sessionChanged = presentation.currentSession.listen(() => { revision.current++; onClose(); });
    const activityChanged = presentation.activity.listen((value) => { if (value.stopped) { revision.current++; onClose(); } });
    return () => { revision.current++; sessionChanged(); activityChanged(); };
  }, [onClose]);
  const [saving, setSaving] = useState(false);
  const disabled = !current || activity.busy || activity.stopped || saving;
  return <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}><DialogContent overlayClassName="dialog-overlay profile-overlay" className="profile-dialog session-metadata-dialog" onCloseAutoFocus={(event) => { if (returnFocus) { event.preventDefault(); returnFocus(); } }}>
    <DialogTitle>Rename / tags</DialogTitle>
    <DialogDescription>Update the selected saved session without changing its conversation.</DialogDescription>
    <form onSubmit={async (event) => {
      event.preventDefault(); if (disabled || pending.current || !presentation.sessions.get().some((entry) => entry.id === id) || presentation.activity.get().busy || presentation.activity.get().stopped) return;
      const sessionId = id; const generation = revision.current; pending.current = true; setSaving(true);
      try {
        const reply = await window.dragons.request({ type: "session_metadata", sessionId, title, tags: JSON.stringify(tags.split(",").map((tag) => tag.trim()).filter(Boolean)) });
        if (revision.current !== generation || presentation.activity.get().stopped) return;
        if (!reply.ok) throw new Error();
        notify("Session details saved."); document.getElementById("sessions-refresh")?.click(); onClose();
      } catch { if (revision.current === generation) setNotice("Could not save. Use up to 8 tags, each 1–24 letters, digits, underscores or hyphens."); }
      finally { pending.current = false; setSaving(false); }
    }}><Label>Session title<Input maxLength={100} value={title} onChange={(event) => setTitle(event.target.value)} /></Label><Label>Tags, comma-separated<Input maxLength={210} value={tags} onChange={(event) => setTags(event.target.value)} /></Label><Button variant="outline" disabled={disabled}>Save details</Button></form>
    {notice && <FeedbackMessage variant="destructive">{notice}</FeedbackMessage>}
    <DialogClose asChild><Button variant="outline" type="button">Cancel</Button></DialogClose>
    </DialogContent></Dialog>;
}
