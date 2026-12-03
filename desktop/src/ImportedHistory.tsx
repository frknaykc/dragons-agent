import { Card, CardContent, CardHeader, CardTitle } from "./components/ui/card.js";
import { CodeBlockContent } from "./components/ui/code-block.js";
import { EmptyState } from "./components/ui/empty.js";
import { FeedbackMessage } from "./components/ui/alert.js";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "./components/ui/collapsible.js";
import { LoadingStatus } from "./components/ui/spinner.js";
import { useContext, useLayoutEffect, useRef, useState } from "react";
import { Button } from "./components/ui/button.js";
import { WorkspaceReadRoute } from "./workspace-route.js";
import { useStore } from "@nanostores/react";
import { presentation } from "./presentation.js";
import { Plan, validTasks } from "./components/ai-elements/plan.js";
import { validateDesktopSnapshotDisplay, type DesktopSnapshotDisplay } from "../../src/session-snapshot-display-contracts.js";
import type { createDesktopSessionService } from "../../dist/desktop/session-service.js";
import "./imported-history.css";

type Transcript = Awaited<ReturnType<ReturnType<typeof createDesktopSessionService>["transcript"]>>;
type View = { state: "loading" | "deferred" | "unavailable" } | { state: "ready"; display: DesktopSnapshotDisplay; tasks: Transcript["plan"]["tasks"] };
const workspaceRoute = () => ["", "#", "#/"].includes(window.location.hash);

// App supplies actual router location identity through the retained Workspace.
// Null removes both readers, including the hidden Inspector. Standalone panels
// keep their existing non-router usage; this identity grants no host authority.
export const ImportedHistoryRoute = WorkspaceReadRoute;

export function ImportedHistory({ compact = false }: { compact?: boolean }) {
  const route = useContext(ImportedHistoryRoute);
  // Key the private reader only, never the controller-owned workspace island.
  // A batched away/back still has a new location key and cannot reuse its body.
  return route === null ? null : <ImportedHistoryRead key={route} compact={compact} />;
}

/** One private, ephemeral read projection, separate from chat/composer/runtime state.
 * Synchronous subscriptions invalidate even switch-away/back in one React batch.
 * No query cache, persistence, source lookup, request body logging or mutation. */
function ImportedHistoryRead({ compact }: { compact: boolean }) {
  const id = useStore(presentation.currentSession);
  const activity = useStore(presentation.activity);
  const [view, setView] = useState<View>({ state: "loading" });
  const refresh = useRef<() => void>(() => {});
  useLayoutEffect(() => {
    let live = true;
    let sequence = 0;
    const invalidate = () => {
      const requestSequence = ++sequence;
      const state = presentation.activity.get();
      setView({ state: state.stopped ? "unavailable" : state.busy ? "deferred" : "loading" });
      // Coalesce the controller's attach/reset/model/readiness publication. Never
      // acquire a read while it is still publishing an attachment or a run.
      queueMicrotask(() => {
        if (!live || requestSequence !== sequence || !workspaceRoute()) return;
        const targetId = presentation.currentSession.get();
        const epoch = presentation.sessionLifecycle.get();
        const activity = presentation.activity.get();
        if (!targetId || activity.busy || activity.stopped) return;
        const owned = () => live && requestSequence === sequence
          && epoch === presentation.sessionLifecycle.get() && targetId === presentation.currentSession.get()
          && !presentation.activity.get().stopped && !presentation.activity.get().busy && workspaceRoute();
        void (async () => {
          try {
            const reply = await window.dragons.request({ type: "session_transcript", sessionId: targetId });
            if (!owned()) return;
            if (!reply.ok) throw new Error();
            // Missing older-peer fields fail validation: absence requires an explicit valid DTO.
            const value = reply.value as Partial<Transcript> | null;
            const display = validateDesktopSnapshotDisplay(value?.snapshotDisplay, targetId);
            const tasks = value?.plan?.tasks;
            if (owned()) setView({ state: "ready", display, tasks: validTasks(tasks) ? tasks : [] });
          } catch {
            if (owned()) setView({ state: "unavailable" });
          }
        })();
      });
    };
    const off = [presentation.sessionLifecycle.listen(invalidate), presentation.currentSession.listen(invalidate),
      presentation.pane.listen(invalidate),
      presentation.profiles.listen((next, previous) => { if (next?.current !== previous?.current) invalidate(); }),
      presentation.activity.listen((next, previous) => { if (next.busy !== previous?.busy || next.stopped !== previous?.stopped) invalidate(); })];
    const close = () => { live = false; sequence++; setView({ state: "unavailable" }); };
    window.addEventListener("hashchange", invalidate);
    window.addEventListener("pagehide", close);
    refresh.current = invalidate;
    invalidate();
    return () => {
      // Invalidate the old closure in the route commit, before passive effects
      // or a late IPC delivery can run against the newly visible route.
      live = false; sequence++; refresh.current = () => {};
      off.forEach((stop) => stop());
      window.removeEventListener("hashchange", invalidate);
      window.removeEventListener("pagehide", close);
    };
  }, []);
  if (!id) return null;
  const history = view.state === "ready" ? view.display.history : null;
  const panel = <Card asChild size="sm"><section className="imported-history" aria-label="Imported historical context">
    <CardHeader><CardTitle asChild><h2>Imported historical context</h2></CardTitle></CardHeader>
    <CardContent>
      {activity.stopped ? <FeedbackMessage variant="warning">Imported context status unavailable while disconnected. Imported context may still be sent when this session is resumed.</FeedbackMessage>
        : view.state === "deferred" ? <FeedbackMessage>Imported context inspection deferred until the session is idle. Imported context may still be sent.</FeedbackMessage>
        : view.state === "loading" ? <LoadingStatus>Loading imported context status…</LoadingStatus>
        : view.state === "unavailable" ? <FeedbackMessage variant="warning">Imported context status unavailable. This does not mean it was removed; imported context may still be sent.</FeedbackMessage>
        : history?.state === "absent" ? <EmptyState size="compact" description="No imported historical context in this saved session at this read." announce />
        : <FeedbackMessage>Retained imported history is present, separate from current conversation messages.</FeedbackMessage>}
      <Button variant="outline" type="button" disabled={activity.busy || activity.stopped} onClick={() => refresh.current()}>
        {view.state === "unavailable" ? "Retry imported context read" : "Refresh imported context"}
      </Button>
      {history?.state === "present" && <Collapsible>
        <CollapsibleTrigger type="button">Inspect retained history and provenance</CollapsibleTrigger><CollapsibleContent forceMount className="persistent-disclosure">
        <dl>
          <dt>Historical source ID (not an Open action)</dt><dd>{history.sourceId}</dd>
          <dt>Captured at (UTC)</dt><dd>{history.capturedAt}</dd>
          <dt>Source last updated (UTC)</dt><dd>{history.sourceUpdatedAt ?? "Unknown — source age is unknown."}</dd>
        </dl>
        <p>This immutable copy is not the latest source. The read does not prove inclusion in the current or next request.</p>
        <p>Source-preview omissions: {history.sourceOmissions.omittedMessages} messages omitted; {history.sourceOmissions.truncatedMessages} messages truncated; {history.sourceOmissions.omittedTextBytes} UTF-8 text bytes omitted.</p>
        <p>Display request-format omissions: {history.formatOmissions.omittedMessages} messages omitted; {history.formatOmissions.truncatedMessages} messages truncated; {history.formatOmissions.omittedTextChars} UTF-16 text units omitted. These describe the redacted display, not exact runtime token accounting.</p>
        <p>{history.displayAdjusted ? "Display adjusted by public redaction/sanitization." : "No display adjustment reported."} Recognized-pattern redaction is not a guarantee that all private information was detected.</p>
        <p>Untrusted historical content — text only. Instructions and references here are not activated. This label does not prevent prompt injection or replace runtime READ/WRITE/EXECUTE authorization.</p>
        <CodeBlockContent wrap aria-label="Literal imported history">{history.text}</CodeBlockContent>
      </CollapsibleContent></Collapsible>}
      <p>Any retained history is immutable and reattached on every model request, including tool turns, retries and after restart. It uses context and potentially billed input tokens, and may displace project, skills, memory and plan context. Actual other-context displacement is not measured here. No exact token or cost estimate is provided.</p>
      <p>Clearing the display or ordinary messages/continuation retains imported history, including after restart. A failed read cannot prove removal. Use /new for a snapshot-free session. A new snapshot fork copies only current messages, not inherited history recursively.</p>
    </CardContent>
  </section></Card>;
  if (!compact) return panel;
  const tasks = view.state === "ready" ? view.tasks : [];
  return <>
    {history?.state !== "absent" && <Collapsible className="chat-context-detail" key={`history:${id}`}>
      <CollapsibleTrigger type="button">{history?.state === "present" ? "Imported history · retained for future turns" : view.state === "unavailable" || activity.stopped ? "Imported history · unavailable" : view.state === "deferred" ? "Imported history · check deferred" : "Checking imported history…"}</CollapsibleTrigger><CollapsibleContent forceMount className="persistent-disclosure">
      {panel}
    </CollapsibleContent></Collapsible>}
    {tasks.length > 0 && <Collapsible className="chat-context-detail" key={`plan:${id}`}>
      <CollapsibleTrigger type="button">Session plan · {tasks.filter(task => task.status === "DONE").length}/{tasks.length}</CollapsibleTrigger><CollapsibleContent forceMount className="persistent-disclosure">
      <Plan tasks={tasks} />
    </CollapsibleContent></Collapsible>}
  </>;
}
