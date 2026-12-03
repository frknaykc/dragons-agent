import { CodeBlockContent } from "./components/ui/code-block.js";
import { LoadingStatus } from "./components/ui/spinner.js";
import { useLayoutEffect, useRef, useState } from "react";
import { useStore } from "@nanostores/react";
import { Button } from "./components/ui/button.js";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle } from "./components/ui/dialog.js";
import { Checkbox } from "./components/ui/checkbox.js";
import { Label } from "./components/ui/label.js";
import { EmptyState } from "./components/ui/empty.js";
import { FeedbackMessage } from "./components/ui/alert.js";
import { NativeSelect, NativeSelectOption } from "./components/ui/native-select.js";
import { presentation } from "./presentation.js";
import { validateSessionSnapshotResult, type SessionSnapshotPreview, type SessionSnapshotRequest } from "../../src/session-snapshot-contracts.js";
import "./snapshot-fork.css";

type Draft = { source: string; phase: "idle" | "loading"; preview: SessionSnapshotPreview | null; consent: boolean; note: string };
type Outcome = { state: "pending" | "committed" | "unknown" | "failed"; targetId?: string; durability?: "confirmed" | "unconfirmed"; note: string; scope: number };
const empty = (note = "", source = ""): Draft => ({ source, phase: "idle", preview: null, consent: false, note });
const unavailable = "Preview unavailable. No creation was requested. Select a source and retry the preview.";

/** Always mounted beside the retained Workspace. Private bodies/consent are
 * disposable; the separate, body-free operation outcome survives route changes.
 * None of these epochs, pins or view flags grant host authority. */
export function SnapshotFork({ routeKey, visible }: { routeKey: string; visible: boolean }) {
  const sessions = useStore(presentation.sessions);
  const activity = useStore(presentation.activity);
  const [open, setOpen] = useState(false);
  const [draft, renderDraft] = useState<Draft>(() => empty());
  const [outcome, renderOutcome] = useState<Outcome | null>(null);
  const [opening, setOpening] = useState(false);
  const [openNote, setOpenNote] = useState("");
  const current = useRef(draft);
  const result = useRef<Outcome | null>(null);
  const sequence = useRef(0);
  const scope = useRef(0);
  const live = useRef(false);
  const shown = useRef(false);
  const onRoute = useRef(visible);
  const returnFocus = useRef<HTMLElement | null>(null);
  const outcomeEntry = useRef<HTMLButtonElement | null>(null);
  const returnToOutcome = useRef(false);
  const openPending = useRef(false);
  const update = (next: Draft) => { current.current = next; renderDraft(next); };
  const finish = (next: Outcome | null) => { result.current = next; renderOutcome(next); };
  const invalidate = (note = "Preview and consent invalidated. A fresh preview is required.") => {
    sequence.current++;
    update(empty(note));
  };
  const close = () => { shown.current = false; setOpen(false); invalidate(); };
  useLayoutEffect(() => {
    onRoute.current = visible;
    close();
  }, [routeKey, visible]);
  useLayoutEffect(() => {
    live.current = true;
    const invalidateView = () => invalidate();
    const off = [presentation.sessionLifecycle.listen(invalidateView), presentation.currentSession.listen(invalidateView),
      presentation.pane.listen(() => close()),
      presentation.profiles.listen((next, previous) => {
        if (next?.current !== previous?.current) { scope.current++; close(); }
      }),
      presentation.activity.listen((next, previous) => {
        if (next.stopped !== previous?.stopped) { scope.current++; close(); }
        else if (next.busy !== previous?.busy) invalidateView();
      }),
      presentation.sessions.listen((next, previous) => {
        const id = current.current.source;
        if (id && JSON.stringify(next.find(row => row.id === id)) !== JSON.stringify(previous?.find(row => row.id === id))) invalidateView();
      })];
    const entry = () => {
      if (!onRoute.current || presentation.activity.get().busy || presentation.activity.get().stopped) return;
      returnFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      returnToOutcome.current = false;
      invalidate(""); setOpenNote(""); shown.current = true; setOpen(true);
    };
    const selectionChanged = (event: Event) => {
      if (event.target instanceof HTMLElement && ["provider", "model"].includes(event.target.id)) invalidateView();
    };
    const pagehide = () => { scope.current++; close(); };
    const events = ["dragons:defaults-saved", "dragons:account-changed", "dragons:connections-changed"];
    window.addEventListener("dragons:snapshot-import", entry);
    window.addEventListener("pagehide", pagehide);
    events.forEach(name => window.addEventListener(name, invalidateView));
    document.addEventListener("input", selectionChanged, true);
    document.addEventListener("change", selectionChanged, true);
    return () => {
      live.current = false; sequence.current++; current.current = empty(); result.current = null;
      off.forEach(stop => stop());
      window.removeEventListener("dragons:snapshot-import", entry);
      window.removeEventListener("pagehide", pagehide);
      events.forEach(name => window.removeEventListener(name, invalidateView));
      document.removeEventListener("input", selectionChanged, true);
      document.removeEventListener("change", selectionChanged, true);
    };
  }, []);
  useLayoutEffect(() => {
    if (!draft.preview) return;
    const expires = Date.parse(draft.preview.expiresAt);
    const timer = window.setTimeout(() => {
      sequence.current++;
      update(empty("Preview expired. Request a fresh preview and approve it again.", current.current.source));
    }, Math.max(0, expires - Date.now()));
    return () => window.clearTimeout(timer);
  }, [draft.preview]);
  const available = () => live.current && shown.current && onRoute.current
    && !presentation.activity.get().busy && !presentation.activity.get().stopped;
  async function inspect() {
    const sourceId = current.current.source;
    if (!available() || result.current || current.current.phase === "loading" || !presentation.sessions.get().some(row => row.id === sourceId)) return;
    const serial = ++sequence.current;
    const attached = presentation.currentSession.get();
    const epoch = presentation.sessionLifecycle.get();
    const body: SessionSnapshotRequest = { action: "preview", sourceId, selection: null };
    const owned = () => available() && sequence.current === serial && epoch === presentation.sessionLifecycle.get()
      && attached === presentation.currentSession.get() && current.current.source === sourceId;
    update({ ...empty("", sourceId), phase: "loading" });
    try {
      const reply = await window.dragons.request({ type: "session_snapshot", sessionId: attached, content: JSON.stringify(body) });
      if (!owned()) return;
      if (!reply.ok) { update(empty(unavailable, sourceId)); return; }
      const value = validateSessionSnapshotResult(reply.value, body);
      if (!value.ok || value.action !== "preview") {
        update(empty(!value.ok ? `Preview unavailable (${value.code}). No creation was requested. A fresh preview is required.` : unavailable, sourceId)); return;
      }
      if (Date.parse(value.preview.expiresAt) <= Date.now()) { update(empty("Preview expired. Request a fresh preview.", sourceId)); return; }
      update({ source: sourceId, phase: "idle", preview: value.preview, consent: false, note: "" });
    } catch { if (owned()) update(empty(unavailable, sourceId)); }
  }
  function fork() {
    const value = current.current;
    if (!available() || result.current || !value.consent || !value.preview) return;
    if (Date.parse(value.preview.expiresAt) <= Date.now()) {
      sequence.current++; update(empty("Preview expired. Request a fresh preview and approve it again.", value.source)); return;
    }
    // Do not capture historical bodies in the mutation continuation.
    const body: SessionSnapshotRequest = { action: "fork", sourceId: value.source, expected: { ...value.preview.pin }, selection: { ...value.preview.selection }, confirmed: true };
    const operationScope = scope.current;
    const attached = presentation.currentSession.get();
    finish({ state: "pending", scope: operationScope, note: "Creating snapshot session… Closing this dialog does not establish cancellation." });
    invalidate("");
    void publish(body, operationScope, attached);
  }
  async function publish(body: SessionSnapshotRequest, operationScope: number, attached: string | null) {
    try {
      const reply = await window.dragons.request({ type: "session_snapshot", sessionId: attached, content: JSON.stringify(body) });
      if (!live.current) return;
      // A missing/malformed transport result is never a safely retryable fork.
      if (!reply.ok) throw new Error();
      const value = validateSessionSnapshotResult(reply.value, body);
      if (value.ok && value.action === "fork") {
        finish({ state: "committed", scope: operationScope, targetId: value.target.id, durability: value.durability,
          note: "Snapshot session created. The source was preserved; no session was opened and no run was started." });
      } else if (!value.ok && value.code === "COMMIT_UNKNOWN") {
        finish({ state: "unknown", scope: operationScope, targetId: value.targetId,
          note: "Publication outcome unknown. This allocated target may exist. Do not repeat the fork, roll back, delete, or repair locks." });
      } else {
        finish({ state: "failed", scope: operationScope,
          note: `Creation was not confirmed (${!value.ok ? value.code : "UNAVAILABLE"}). The host reported no known publication. A new preview and fresh approval are required.` });
      }
    } catch {
      if (live.current) finish({ state: "unknown", scope: operationScope,
        note: "Creation reply unavailable. A target may have been created, but its identifier is not confirmed. Do not repeat the fork. There is no operation-reconciliation API in this connection." });
    }
  }
  function openTarget() {
    const value = result.current;
    if (!value || value.state !== "committed" || !value.targetId || value.scope !== scope.current || !available() || openPending.current) return;
    const targetId = value.targetId;
    openPending.current = true; setOpening(true); setOpenNote("");
    // Reuse the controller's draft/busy/host-validated resume path, not a second
    // attachment implementation. The callback contains only success/failure.
    window.dispatchEvent(new CustomEvent("dragons:snapshot-open", { detail: { sessionId: targetId, complete: (ok: boolean) => {
      openPending.current = false;
      if (!live.current) return;
      setOpening(false);
      setOpenNote(ok ? "Created session opened. No run was started." : "Could not open the created session. Keep its ID; clear any draft or wait until idle, then retry Open. Creation is not retried.");
    } } }));
  }
  const preview = draft.preview;
  const blocked = activity.busy || activity.stopped;
  return <>
    {outcome && !open && <aside className="snapshot-outcome" aria-label="Snapshot operation outcome">
      <FeedbackMessage variant={outcome.state === "committed" ? "success" : outcome.state === "pending" ? "default" : "warning"}>{outcome.state === "pending" ? "Snapshot creation still pending." : outcome.state === "committed" ? "A snapshot session was created." : outcome.state === "unknown" ? "Snapshot creation outcome is uncertain. Do not repeat the fork." : "Snapshot creation did not complete."}</FeedbackMessage>
      <Button variant="outline" ref={outcomeEntry} onClick={() => { returnToOutcome.current = true; shown.current = true; setOpen(true); }}>Inspect snapshot outcome</Button>
    </aside>}
    <Dialog open={open} onOpenChange={next => { if (!next) close(); }}><DialogContent overlayClassName="dialog-overlay profile-overlay" className="profile-dialog snapshot-dialog" onCloseAutoFocus={event => {
        event.preventDefault();
        // The body-free outcome entry remounts after close. Dismiss removes it,
        // so return to the original Import control instead in that case.
        (returnToOutcome.current && outcomeEntry.current ? outcomeEntry.current : returnFocus.current)?.focus();
      }}>
        <DialogTitle>Import session snapshot</DialogTitle>
        <DialogDescription>Create a separate session from a bounded historical copy. This does not resume, modify, unlock or repair the source.</DialogDescription>
        {outcome ? <section aria-label="Snapshot creation result">
          <FeedbackMessage variant={outcome.state === "committed" ? "success" : outcome.state === "pending" ? "default" : "warning"}>{outcome.note}</FeedbackMessage>
          {outcome.targetId && <p>Target ID: <code>{outcome.targetId}</code></p>}
          {outcome.state === "committed" && <>
            <FeedbackMessage variant={outcome.durability === "confirmed" ? "success" : "warning"} role="note">{outcome.durability === "confirmed" ? "Publication durability confirmed." : "Publication committed; crash durability is unconfirmed. This is not a failed creation. Do not repeat the fork."}</FeedbackMessage>
            <Button variant="outline" disabled={blocked || opening || !visible || outcome.scope !== scope.current} onClick={openTarget}>Open created session</Button>
            {outcome.scope !== scope.current && <FeedbackMessage variant="warning" role="note">Connection/profile changed. Open is unavailable here; retain the target ID and inspect saved sessions in the original profile/workspace.</FeedbackMessage>}
            {openNote && <FeedbackMessage variant="warning">{openNote}</FeedbackMessage>}
          </>}
          {outcome.state === "unknown" && <FeedbackMessage variant="warning" role="note">Keep any allocated target ID and inspect saved sessions in the original profile/workspace separately. No automatic reconciliation, retry, Open or cleanup is performed. This window keeps the uncertain outcome until it closes.</FeedbackMessage>}
          {(outcome.state === "committed" || outcome.state === "failed") && <Button variant="outline" disabled={opening} onClick={() => { finish(null); close(); }}>Dismiss result</Button>}
        </section> : <>
          <Label>Snapshot source<NativeSelect aria-label="Snapshot source" disabled={blocked || draft.phase === "loading"} value={draft.source} onChange={event => { sequence.current++; update(empty("", event.target.value)); }}>
            <NativeSelectOption value="">Choose a saved source session</NativeSelectOption>
            {sessions.map(row => <NativeSelectOption key={row.id} value={row.id}>{row.title || row.id} · {row.id}</NativeSelectOption>)}
          </NativeSelect></Label>
          {!sessions.length && <EmptyState size="compact" description="No saved sources available. Close this dialog and refresh the saved-session list." />}
          <p>The host selects its current default provider/model, not the source session's selection. Review the returned selection before approving; change defaults in Settings and request a new preview to use a different model.</p>
          <Button variant="outline" disabled={blocked || !draft.source || draft.phase === "loading"} onClick={() => { void inspect(); }}>Preview snapshot</Button>
          {draft.phase === "loading" && <LoadingStatus>Loading bounded snapshot preview…</LoadingStatus>}
          {draft.note && <FeedbackMessage variant="warning">{draft.note}</FeedbackMessage>}
          {preview && <>
            <dl><dt>Source ID</dt><dd>{preview.history.sourceId}</dd><dt>Captured at (UTC)</dt><dd>{preview.history.capturedAt}</dd>
              <dt>Source last updated (UTC)</dt><dd>{preview.history.sourceUpdatedAt ?? "Unknown — source age is unknown."}</dd>
              <dt>Host-selected target</dt><dd>{preview.selection.provider} / {preview.selection.model}</dd>
              <dt>Preview expires (UTC)</dt><dd>{preview.expiresAt}</dd><dt>Copied title and tags</dt><dd>{preview.presentation.title || "Untitled"} · {preview.presentation.tags.join(", ") || "No tags"}</dd></dl>
            <p>{preview.history.messages.length} eligible user/assistant messages retained; {preview.history.omittedMessages} messages omitted; {preview.history.truncatedMessages} messages truncated; {preview.history.omittedTextBytes} UTF-8 text bytes omitted. Runtime formatting may omit more within its 16,000 UTF-16-unit context budget.</p>
            <p>This historical copy is not the latest source. Source changes, selection changes, session/profile/navigation changes, expiry or host invalidation require a new preview and fresh approval.</p>
            <p>Untrusted historical text only: references, URLs, HTML and instructions are not activated here. Recognized-pattern redaction is not a guarantee that all private information is detected, nor a prompt-injection security guarantee.</p>
            {preview.history.messages.length
              ? <CodeBlockContent wrap aria-label="Literal snapshot preview">{preview.history.messages.map(row => `${row.role}:\n${row.content}`).join("\n\n")}</CodeBlockContent>
              : <EmptyState size="compact" description="No eligible messages retained." />}
            <p>Only eligible user/assistant text and bounded title/tags are copied. Approvals, native continuation, tool state, learning, skills and plans are not inherited. Existing imported history is not copied recursively. Target active messages start empty; nothing is sent automatically.</p>
            <p>Retained history is immutable and included on every model request, including tool turns, retries and after restart. It consumes context and potentially billed input tokens, may displace project, skills, memory and plan context; actual other-context displacement is not measured here. No exact token or cost estimate is provided. Clear retains imported history; /new starts without it.</p>
            <Label className="snapshot-consent"><Checkbox checked={draft.consent} disabled={blocked} onCheckedChange={checked => update({ ...current.current, consent: checked === true })} />I approve creating a separate snapshot session with this preview and host-selected model.</Label>
            <Button variant="outline" disabled={blocked || !draft.consent} onClick={() => { void fork(); }}>Create snapshot session</Button>
          </>}
        </>}
        {blocked && <FeedbackMessage variant="warning">Snapshot actions are unavailable while busy or disconnected. Host admission remains authoritative.</FeedbackMessage>}
        <div className="session-dialog-actions"><DialogClose asChild><Button variant="outline">Close</Button></DialogClose></div>
      </DialogContent>
    </Dialog>
  </>;
}
