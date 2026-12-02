import { Badge } from "./components/ui/badge.js";
import { CodeBlockContent } from "./components/ui/code-block.js";
import { Card, CardTitle, CardDescription } from "./components/ui/card.js";
import { EmptyState } from "./components/ui/empty.js";
import { LoadingStatus } from "./components/ui/spinner.js";
import { FeedbackMessage } from "./components/ui/alert.js";
import { useCallback, useEffect, useRef, useState } from "react";
import { useStore } from "@nanostores/react";
import {
  SkillHubContractError, validateSkillHubRequest, validateSkillHubResult,
  type SkillHubErrorCode, type SkillHubInstalledState, type SkillHubInventoryEntry,
  type SkillHubRequest, type SkillHubResult, type SkillHubTarget,
} from "../../src/extension-management-contracts.js";
import { Button } from "./components/ui/button.js";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle } from "./components/ui/dialog.js";
import { presentation } from "./presentation.js";
import "./skills-hub.css";

type Preview = Extract<SkillHubResult, { action: "preview" }>;
type Mutation = Extract<SkillHubRequest, { confirmed: true }>;
const listRequest = { action: "list", source: "bundled", scope: "USER" } as const;
const messages: Record<SkillHubErrorCode, string> = {
  INVALID_MESSAGE: "The host returned invalid Skills Hub data.",
  UNSUPPORTED_SOURCE: "This source is not supported.", UNSUPPORTED_SCOPE: "Hub installation supports USER scope only.",
  NOT_FOUND: "This bundled version is no longer available.", CONFLICT: "The inspected revision changed. Preview again before confirming.",
  BUSY: "Wait for the active operation, then retry.", NO_SESSION: "Attach a saved session to use the Hub.",
  STALE_SESSION: "The attached session changed. Reopen the Hub.", CLOSED: "The host is closing. Reconnect before retrying.",
  MODIFIED_INSTALLATION: "Local changes are protected. Review them in Installed; Hub will not overwrite them.",
  CORRUPT_INSTALLATION: "The installation cannot be safely changed. Its files have been preserved.",
  SOURCE_CHANGED: "The source no longer matches its verified pin. No change was authorized.",
  UNAVAILABLE: "Skills Hub is unavailable. Retry to read the current state.",
  CONFIRMATION_REQUIRED: "Review the exact version and explicitly confirm the change.",
  CANCELLED: "The operation was cancelled before commit.",
};
function failure(code: unknown): Error {
  const known = typeof code === "string" && Object.hasOwn(messages, code) ? code as SkillHubErrorCode : "UNAVAILABLE";
  return new Error(`${messages[known]} (${known})`);
}
async function request(sessionId: string, input: SkillHubRequest): Promise<SkillHubResult> {
  const checked = validateSkillHubRequest(input);
  if (!window.dragons) throw failure("UNAVAILABLE");
  let reply;
  try { reply = await window.dragons.request({ type: "skills_hub", sessionId, content: JSON.stringify(checked) }); }
  catch { throw failure("UNAVAILABLE"); }
  if (!reply || !reply.ok) throw failure(reply?.error?.code);
  let result: SkillHubResult;
  try { result = validateSkillHubResult(reply.value, checked); }
  catch { throw failure("INVALID_MESSAGE"); }
  if (!result.ok) throw failure(result.error.code);
  return result;
}
function stateLabel(installed: SkillHubInstalledState): string {
  switch (installed.state) {
    case "not_installed": return "Not installed (verified absence)";
    case "installed_unchanged": return `Installed unchanged · ${installed.revision.version}`;
    case "locally_modified": return `Locally modified · ${installed.reason} — protected from Hub changes`;
    case "unavailable": return `Installation unavailable · ${installed.reason} — not absence`;
  }
}
function Pin({ target }: { target: SkillHubTarget }) {
  return <dl className="hub-pin"><dt>Source</dt><dd>{target.source}</dd><dt>ID</dt><dd>{target.id}</dd>
    <dt>Version</dt><dd>{target.version}</dd><dt>SHA-256</dt><dd>{target.sha256}</dd></dl>;
}
function mutation(preview: Preview, action: Mutation["action"]): Mutation | null {
  const installed = preview.installed;
  try {
    if (action === "install" && installed.state === "not_installed") return validateSkillHubRequest({ action, scope: "USER", target: preview.target, expectedInstalled: null, confirmed: true }) as Mutation;
    if (installed.state === "installed_unchanged") return validateSkillHubRequest({ action, scope: "USER", target: preview.target, expectedInstalled: installed.revision, confirmed: true }) as Mutation;
  } catch { /* The shared validator also refuses same-version/downgrade and nonmatching removal. */ }
  return null;
}

/** One trusted launch workspace per window. Host replacement disposes this renderer;
 * attachment/profile/pane changes invalidate the window-local request owner synchronously. */
export function SkillsHubPanel() {
  const session = useStore(presentation.currentSession);
  const profile = useStore(presentation.profiles);
  const activity = useStore(presentation.activity);
  if (activity.stopped) return <FeedbackMessage variant="warning">Skills Hub unavailable while disconnected.</FeedbackMessage>;
  if (!session) return <EmptyState size="compact" announce description="Attach a saved session to browse Skills Hub. Installed authoring remains available." />;
  return <HubManager key={`${profile?.current ?? ""}:${session}`} session={session} profile={profile?.current ?? null} />;
}
function HubManager({ session, profile }: { session: string; profile: string | null }) {
  const activity = useStore(presentation.activity);
  const [entries, setEntries] = useState<readonly SkillHubInventoryEntry[] | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [confirmation, setConfirmation] = useState<Mutation | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [retry, setRetry] = useState<SkillHubRequest>(listRequest);
  const alive = useRef(false);
  const generation = useRef(0);
  const inflight = useRef(false);
  const returnFocus = useRef<HTMLElement | null>(null);
  const refreshButton = useRef<HTMLButtonElement>(null);
  const deferredFocus = useRef<number | null>(null);
  useEffect(() => {
    alive.current = true;
    const invalidate = () => { generation.current++; setPreview(null); setConfirmation(null); setEntries(null); setError(""); setNotice(""); };
    const off = [presentation.currentSession.listen(invalidate), presentation.pane.listen(invalidate),
      presentation.profiles.listen((next, previous) => { if (next?.current !== previous?.current) invalidate(); }),
      presentation.activity.listen((next, previous) => { if (next.stopped !== previous?.stopped) invalidate(); })];
    return () => { alive.current = false; generation.current++; off.forEach((stop) => stop()); };
  }, []);
  const owned = useCallback((version: number) => alive.current && version === generation.current
    && presentation.currentSession.get() === session && (presentation.profiles.get()?.current ?? null) === profile
    && !presentation.activity.get().stopped, [session, profile]);
  useEffect(() => {
    if (pending || activity.busy || deferredFocus.current === null) return;
    if (owned(deferredFocus.current) && document.activeElement === document.body) refreshButton.current?.focus();
    deferredFocus.current = null;
  }, [pending, activity.busy, owned]);
  const run = useCallback(async (input: SkillHubRequest) => {
    if (inflight.current || presentation.activity.get().busy || !owned(generation.current)) return;
    const version = ++generation.current;
    let committed = false;
    inflight.current = true; setPending(true); setError(""); setConfirmation(null); setPreview(null);
    setRetry(input.action === "list" || input.action === "preview" ? input : listRequest);
    // A refresh failure must not erase an already committed mutation's outcome.
    if (input.action !== "list") setNotice("");
    try {
      const result = await request(session, input);
      if (!owned(version) || !result.ok) return;
      if (result.action === "list") setEntries(result.entries);
      else if (result.action === "preview") setPreview(result);
      else {
        committed = true;
        setNotice(`${result.action[0]!.toUpperCase()}${result.action.slice(1)} committed for ${result.target.id} ${result.target.version}. Session selection was not changed. Use Installed to explicitly select the current revision for future runs.`);
        setEntries(null);
        const refreshed = await request(session, listRequest);
        if (owned(version) && refreshed.ok && refreshed.action === "list") setEntries(refreshed.entries);
      }
    } catch (cause) {
      if (owned(version)) {
        setEntries(null);
        setError(cause instanceof SkillHubContractError ? failure(cause.code).message : cause instanceof Error ? cause.message : failure("UNAVAILABLE").message);
      }
    } finally {
      inflight.current = false; if (alive.current) setPending(false);
      // Subscribers read the host too. Notify only after our follow-up read has
      // released admission, even when it failed after an already committed write.
      if (committed && owned(version)) window.dispatchEvent(new Event("dragons:skills-changed"));
    }
  }, [owned, session]);
  useEffect(() => { if (!presentation.activity.get().busy) void run(listRequest); }, [run]);
  const disabled = pending || activity.busy || activity.stopped;
  const confirm = (input: Mutation, trigger: HTMLElement) => {
    if (disabled || !owned(generation.current)) return;
    returnFocus.current = trigger; setConfirmation(input);
  };
  return <section className="knowledge-panel hub-panel" aria-label="Skills Hub" aria-busy={pending}>
    <header className="knowledge-toolbar"><div><h2>Skills Hub</h2><p>Bundled reviewed examples · USER scope · Profile: {profile ?? "host-selected (metadata unavailable)"} · Launch workspace</p>
      <p>Local advisory documents only. Installation never activates a skill, runs code or grants tool permissions.</p></div>
      <Button variant="outline" ref={refreshButton} type="button" disabled={disabled} onClick={() => void run(listRequest)}>Refresh Hub</Button></header>
    {activity.busy && <FeedbackMessage variant="warning">Wait for the active operation before using the Hub.</FeedbackMessage>}
    {pending && <LoadingStatus>Loading Skills Hub…</LoadingStatus>}
    {notice && <FeedbackMessage variant="success">{notice}</FeedbackMessage>}
    {error && <FeedbackMessage variant="destructive">{error} <Button variant="outline" type="button" disabled={disabled} onClick={() => void run(retry)}>Retry</Button></FeedbackMessage>}
    {entries?.length === 0 && <EmptyState size="compact" description="No bundled skills are available. Refresh Hub to check again; create your own in Installed." />}
    <div className="knowledge-layout"><div className="knowledge-cards">{entries?.map((entry) => <Card size="sm" key={`${entry.target.id}:${entry.target.version}`} asChild><article className="hub-card">
      <CardTitle asChild><h3>{entry.target.id} <small>{entry.target.version}</small></h3></CardTitle><CardDescription asChild><p>{entry.target.source} · USER</p></CardDescription>
      <Badge variant={entry.installed.state === "installed_unchanged" ? "success" : entry.installed.state === "not_installed" ? "secondary" : "warning"}>{stateLabel(entry.installed)}</Badge><Badge variant="outline">Source: {entry.sourceState}</Badge>
      <Button variant="outline" type="button" disabled={disabled || entry.sourceState !== "available"} onClick={() => void run({ action: "preview", source: entry.target.source, scope: "USER", id: entry.target.id, version: entry.target.version })}>Preview {entry.target.id} {entry.target.version}</Button>
    </article></Card>)}</div>
    {preview && <Card size="sm" asChild><section className="knowledge-detail" aria-label="Verified skill preview"><h3>Host-verified source preview</h3><Pin target={preview.target} />
      <p>Scope: USER · {stateLabel(preview.installed)}</p>
      {preview.installed.state === "installed_unchanged" && <><h4>Current installed revision</h4><Pin target={preview.installed.revision} /></>}
      <CodeBlockContent wrap className="knowledge-content">{preview.content}</CodeBlockContent>
      <p>Full verified source document shown as plain text. Links and instructions are not executed.</p>
      <div className="knowledge-actions">{(["install", "update", "remove"] as const).map((action) => {
        const input = mutation(preview, action);
        return input && <Button variant="outline" type="button" key={action} disabled={disabled} onClick={(event) => confirm(input, event.currentTarget)}>{action === "install" ? "Install skill" : action === "update" ? "Update skill" : "Remove installed skill"}</Button>;
      })}</div>
      {preview.installed.state === "installed_unchanged" && <p>Removal requires previewing the exact installed version. Updates require a newer version. Modified/unavailable installations are never overwritten.</p>}
    </section></Card>}</div>
    <Dialog open={confirmation !== null} onOpenChange={(open) => { if (!open) setConfirmation(null); }}>
      <DialogContent className="hub-dialog knowledge-panel" onCloseAutoFocus={(event) => {
          event.preventDefault();
          if (inflight.current) deferredFocus.current = generation.current;
          else (returnFocus.current?.isConnected ? returnFocus.current : refreshButton.current)?.focus();
        }}>
          <DialogTitle>Confirm {confirmation?.action}</DialogTitle>
          <DialogDescription>Change this exact USER installation in profile {profile ?? "selected by the host"}? Session selection is separate; existing selections are not rewritten. This does not grant runtime permissions.</DialogDescription>
          {confirmation && <><h3>Target revision</h3><Pin target={confirmation.target} />
            {confirmation.expectedInstalled ? <><h3>Expected installed revision</h3><Pin target={confirmation.expectedInstalled} /></> : <p>Expected installed revision: absent</p>}
            {confirmation.action === "remove" && <FeedbackMessage variant="warning" role="note">This removes the installed skill. Saved references will not resolve until explicitly changed.</FeedbackMessage>}
            <div className="knowledge-actions"><DialogClose type="button">Cancel</DialogClose>
              <Button variant="outline" type="button" disabled={disabled} onClick={() => void run(confirmation)}>Confirm {confirmation.action}</Button></div></>}
        </DialogContent>
    </Dialog>
  </section>;
}
