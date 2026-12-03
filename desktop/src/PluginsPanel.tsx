import { Badge } from "./components/ui/badge.js";
import { Card, CardTitle, CardDescription } from "./components/ui/card.js";
import { EmptyState } from "./components/ui/empty.js";
import { LoadingStatus } from "./components/ui/spinner.js";
import { FeedbackMessage } from "./components/ui/alert.js";
import { useCallback, useEffect, useRef, useState } from "react";
import { atom } from "nanostores";
import { useStore } from "@nanostores/react";
import {
  PluginManagementContractError, validateDesktopPluginManagementCommand, validatePluginManagementRequest, validatePluginManagementResult,
  type PluginManagementErrorCode, type PluginManagementEntry, type PluginManagementMutation, type PluginManagementRequest,
  type PluginManagementResult, type PluginManagementTarget,
} from "../../src/plugin-management-contracts.js";
import { Button } from "./components/ui/button.js";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle } from "./components/ui/dialog.js";
import { presentation } from "./presentation.js";
import { setCustomization } from "./appearance.js";
import { PRESETS } from "./layout.js";
import { settingsSnapshot, settingsStatus } from "./preferences.js";
import "./skills-hub.css";
import "./plugins.css";

type Inspection = Extract<PluginManagementResult, { action: "show" }>;
const list = { action: "list", source: "bundled", scope: "PROFILE" } as const;
// Window-local admission survives component disposal. A detached write still belongs to
// the host; navigating away does not cancel it or admit a second renderer operation.
const operationPending = atom(false);
const messages: Record<PluginManagementErrorCode, string> = {
  INVALID_MESSAGE: "Plugin data did not match the request.", UNSUPPORTED_SOURCE: "Only bundled sources are supported.",
  UNSUPPORTED_SCOPE: "Plugins are managed in the host-selected profile.", NOT_FOUND: "This bundled version is no longer available.",
  CONFIRMATION_REQUIRED: "Inspect and confirm the exact change.", CONFLICT: "The inspected pins or profile generation changed. Refresh and inspect again.",
  MODIFIED_INSTALLATION: "Local modifications are protected. No overwrite is offered.", CORRUPT_INSTALLATION: "The installation is corrupt, not absent. Its files are preserved.",
  SOURCE_CHANGED: "The source pin changed. Refresh and inspect again.", CORRUPT_ENABLEMENT: "Profile enablement is corrupt, not disabled. No write is offered.",
  FACTORY_UNAVAILABLE: "The trusted factory is unavailable. Future runs cannot use this plugin.", UNAVAILABLE: "Plugin management is unavailable. Refresh to inspect current state.",
  BUSY: "Wait for the active operation, then refresh.", NO_SESSION: "Attach a saved session to manage plugins.",
  STALE_SESSION: "The attached session changed. Reopen Plugins.", CLOSED: "The host is closing. Reconnect before retrying.",
  CANCELLED: "The operation was cancelled before commit.",
};
class PublicFailure extends Error {
  constructor(origin: "Bridge" | "Plugin" | "Validation", code: unknown) {
    const known = typeof code === "string" && Object.hasOwn(messages, code) ? code as PluginManagementErrorCode : "UNAVAILABLE";
    super(`${origin}: ${messages[known]} (${known})`);
  }
}
async function request(sessionId: string, input: PluginManagementRequest) {
  const checked = validatePluginManagementRequest(input);
  const command = validateDesktopPluginManagementCommand({ type: "plugins", sessionId, content: JSON.stringify(checked) });
  let reply;
  try { reply = await window.dragons?.request(command); } catch { throw new PublicFailure("Bridge", "UNAVAILABLE"); }
  if (!reply || reply.ok !== true) throw new PublicFailure("Bridge", reply && !reply.ok ? reply.error?.code : "UNAVAILABLE");
  let result: PluginManagementResult;
  try { result = validatePluginManagementResult(reply.value, checked); } catch { throw new PublicFailure("Validation", "INVALID_MESSAGE"); }
  if (!result.ok) throw new PublicFailure("Plugin", result.error.code);
  return result;
}
function same(a: PluginManagementTarget, b: PluginManagementTarget) {
  return a.source === b.source && a.id === b.id && a.version === b.version && a.sha256 === b.sha256;
}
function Pin({ target }: { target: PluginManagementTarget }) {
  return <dl className="hub-pin"><dt>Source</dt><dd>{target.source}</dd><dt>ID</dt><dd>{target.id}</dd>
    <dt>Version</dt><dd>{target.version}</dd><dt>SHA-256</dt><dd>{target.sha256}</dd></dl>;
}
function State({ entry }: { entry: PluginManagementEntry }) {
  const { installed, enablement, ui } = entry;
  return <>
    <Badge variant={installed.state === "installed_unchanged" ? "success" : installed.state === "not_installed" ? "secondary" : "warning"}>{installed.state === "not_installed" ? "Not installed (verified absence)" : installed.state === "installed_unchanged" ? `Installed unchanged · ${installed.revision.version}`
      : installed.state === "locally_modified" ? `Locally modified · ${installed.reason} — protected` : `Installation unavailable · ${installed.reason} — not absence`}</Badge>
    <Badge variant={enablement.state === "enabled" ? "success" : enablement.state === "disabled" ? "secondary" : "warning"}>{enablement.state === "disabled" ? "Disabled for future runs" : enablement.state === "enabled" ? `Enabled for eligible future runs · ${enablement.target.version}`
      : enablement.state === "invalidated" ? `Enablement invalidated · ${enablement.reason}` : `Enablement unavailable · ${enablement.reason} — not disabled`}</Badge>
    <Badge variant="outline">Source: {entry.sourceState}</Badge>
    {ui.state === "unavailable" && <FeedbackMessage variant="warning" role="note">Contribution unavailable · {ui.reason}</FeedbackMessage>}
  </>;
}
function mutation(inspection: Inspection, action: PluginManagementMutation["action"]): PluginManagementMutation | null {
  const { target, installed, enablement, sourceState } = inspection.entry;
  if (sourceState !== "available" || enablement.state === "unavailable") return null;
  const expectedEnabled = enablement.state === "disabled" ? null : enablement.target;
  const consent = { action, scope: "PROFILE", target, expectedEnabled, expectedEnablementRevision: inspection.enablementRevision, confirmed: true };
  try {
    if (installed.state === "not_installed" && action === "install") return validatePluginManagementRequest({ ...consent, expectedInstalled: null }) as PluginManagementMutation;
    if (installed.state === "installed_unchanged" && action !== "install") return validatePluginManagementRequest({ ...consent, expectedInstalled: installed.revision }) as PluginManagementMutation;
  } catch { /* Shared contract refuses downgrade/same update, wrong removal and redundant enable/disable. */ }
  return null;
}

/** Only the host's installed-byte projection is rendered. Slots are owned by this
 * Plugins surface, not injected into controller DOM, application CSS or model context. */
function Contributions({ inspection, disabled, stage }: { inspection: Inspection; disabled: boolean; stage: (kind: "appearance" | "layout") => void }) {
  const { ui } = inspection.entry;
  if (ui.state !== "visible") return <EmptyState size="compact" description="No verified contribution to display." />;
  const contribution = ui.contribution;
  return <Card size="sm" asChild><section className="plugin-contributions" aria-label="Installed plugin contribution">
    <h3>Installed contribution · {ui.target.id} {ui.target.version}</h3><Pin target={ui.target} />
    <p>Inert presentation only; visibility is not enablement or a currently registered tool.</p>
    <header aria-label="Plugin header slot">{contribution.slots.filter((slot) => slot.slot === "header").map((slot) => <p key={slot.id}>{slot.text}</p>)}</header>
    <div className="plugin-contribution-columns">
      <aside aria-label="Plugin sidebar panels">{contribution.panels.filter((panel) => panel.slot === "sidebar").map((panel) => <Card size="sm" key={panel.id} asChild><article><CardTitle asChild><h4>{panel.title}</h4></CardTitle><CardDescription asChild><p>{panel.body}</p></CardDescription></article></Card>)}</aside>
      <section aria-label="Plugin details panels">{contribution.panels.filter((panel) => panel.slot === "details").map((panel) => <Card size="sm" key={panel.id} asChild><article><CardTitle asChild><h4>{panel.title}</h4></CardTitle><CardDescription asChild><p>{panel.body}</p></CardDescription></article></Card>)}</section>
    </div>
    <footer aria-label="Plugin status slot">{contribution.slots.filter((slot) => slot.slot === "status").map((slot) => <FeedbackMessage key={slot.id} role="note">{slot.text}</FeedbackMessage>)}</footer>
    <h4>Optional appearance and layout drafts</h4>
    <p>Staging replaces only the selected draft field, never saves it. Review and explicitly Save or Discard in Preferences → Appearance; Layout editor can edit and save layout separately. Removal never resets your choices.</p>
    {contribution.appearance.state === "supported" && <Button variant="outline" type="button" disabled={disabled} onClick={() => stage("appearance")}>Stage theme {contribution.appearance.theme}</Button>}
    {contribution.appearance.state === "unsupported" && <FeedbackMessage variant="warning" role="note">Catalog accent unsupported (ACCENT_NOT_SUPPORTED). No theme mapping or styling applied.</FeedbackMessage>}
    {contribution.layout.state === "supported" && <Button variant="outline" type="button" disabled={disabled} onClick={() => stage("layout")}>Stage layout {contribution.layout.preset}</Button>}
    {contribution.layout.state === "unsupported" && <FeedbackMessage variant="warning" role="note">Split layout unsupported (SPLIT_NOT_SUPPORTED). No layout applied.</FeedbackMessage>}
  </section></Card>;
}

export function PluginsPanel() {
  const session = useStore(presentation.currentSession);
  const profile = useStore(presentation.profiles);
  const activity = useStore(presentation.activity);
  if (activity.stopped) return <FeedbackMessage variant="warning">Plugins unavailable while disconnected.</FeedbackMessage>;
  if (!session) return <EmptyState size="compact" announce description="Attach a saved session to manage plugins." />;
  return <PluginManager key={`${profile?.current ?? ""}:${session}`} session={session} profile={profile?.current ?? null} />;
}
function PluginManager({ session, profile }: { session: string; profile: string | null }) {
  const activity = useStore(presentation.activity);
  const pending = useStore(operationPending);
  const saved = useStore(settingsSnapshot);
  const settings = useStore(settingsStatus);
  const [entries, setEntries] = useState<readonly PluginManagementEntry[] | null>(null);
  const [inspection, setInspection] = useState<Inspection | null>(null);
  const [confirmation, setConfirmation] = useState<{ input: PluginManagementMutation; generation: number } | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [draftNotice, setDraftNotice] = useState("");
  const alive = useRef(false);
  const generation = useRef(0);
  const refreshButton = useRef<HTMLButtonElement>(null);
  const returnFocus = useRef<HTMLElement | null>(null);
  const deferredFocus = useRef<number | null>(null);
  const publishing = useRef(false);
  useEffect(() => {
    alive.current = true;
    const invalidate = () => {
      generation.current++; setInspection(null); setEntries(null); setConfirmation(null); setError(""); setNotice(""); setDraftNotice("");
    };
    const off = [presentation.currentSession.listen(invalidate), presentation.pane.listen(invalidate),
      presentation.profiles.listen((next, previous) => { if (next?.current !== previous?.current) invalidate(); }),
      presentation.activity.listen((next, previous) => { if (next.stopped !== previous?.stopped) invalidate(); })];
    const changed = () => { if (!publishing.current) invalidate(); };
    window.addEventListener("dragons:plugins-changed", changed);
    return () => { alive.current = false; generation.current++; off.forEach((stop) => stop()); window.removeEventListener("dragons:plugins-changed", changed); };
  }, []);
  const owned = useCallback((version: number) => alive.current && version === generation.current
    && presentation.currentSession.get() === session && (presentation.profiles.get()?.current ?? null) === profile
    && presentation.pane.get() === "plugins" && !presentation.activity.get().stopped, [session, profile]);
  useEffect(() => {
    if (pending || activity.busy || deferredFocus.current === null) return;
    if (owned(deferredFocus.current) && document.activeElement === document.body) refreshButton.current?.focus();
    deferredFocus.current = null;
  }, [pending, activity.busy, owned]);
  const run = useCallback(async (input: PluginManagementRequest, expectedGeneration = generation.current, selected?: PluginManagementTarget) => {
    if (operationPending.get() || presentation.activity.get().busy || !owned(expectedGeneration)) return;
    const version = ++generation.current;
    let committed = false;
    operationPending.set(true); setError(""); setInspection(null); setConfirmation(null); setDraftNotice("");
    if (input.action !== "list") setNotice("");
    try {
      const result = await request(session, input);
      if (!owned(version)) return;
      if (result.action === "list") setEntries(result.entries);
      else if (result.action === "show") {
        // Show does not carry a digest in its request; bind it to the explicit inventory choice too.
        if (!selected || !same(selected, result.entry.target)) throw new PublicFailure("Validation", "SOURCE_CHANGED");
        setInspection(result);
        setEntries((previous) => previous?.map((entry) => entry.target.id === selected.id ? { ...result.entry, target: entry.target, sourceState: entry.sourceState } : entry) ?? null);
      } else {
        committed = true; setEntries(null);
        setNotice(`${result.action[0]!.toUpperCase()}${result.action.slice(1)} committed for ${result.target.id} ${result.target.version}. ${result.action === "enable" ? "Enabled for eligible future runs only." : "Disabled for future runs."} Existing runs and runtime approval requirements are unchanged.`);
        const refreshed = await request(session, list);
        if (owned(version) && refreshed.action === "list") setEntries(refreshed.entries);
      }
    } catch (cause) {
      if (owned(version)) {
        setEntries(null); setInspection(null);
        setError(cause instanceof PublicFailure ? cause.message : new PublicFailure("Validation", cause instanceof PluginManagementContractError ? cause.code : "UNAVAILABLE").message);
      }
    } finally {
      operationPending.set(false);
      // Do not cause another panel's read to contend with our required follow-up read.
      if (committed && owned(version)) {
        publishing.current = true;
        try { window.dispatchEvent(new Event("dragons:plugins-changed")); } finally { publishing.current = false; }
      }
    }
  }, [owned, session]);
  useEffect(() => { void run(list); }, [run]);
  const disabled = pending || activity.busy || activity.stopped;
  const viewGeneration = generation.current;
  const draftReady = settings === "ready" && !!saved && saved.profile === profile;
  const stage = (kind: "appearance" | "layout") => {
    if (disabled || !owned(viewGeneration) || settingsStatus.get() !== "ready" || settingsSnapshot.get()?.profile !== profile || inspection?.entry.ui.state !== "visible") return;
    const contribution = inspection.entry.ui.contribution;
    if (kind === "appearance" && contribution.appearance.state === "supported") setCustomization("theme", contribution.appearance.theme);
    else if (kind === "layout" && contribution.layout.state === "supported") {
      const selectedPreset = contribution.layout.preset;
      const preset = PRESETS.find((entry) => entry.layout.preset === selectedPreset);
      if (!preset) return;
      setCustomization("layout", preset.layout);
    } else return;
    setDraftNotice(`${kind === "appearance" ? "Theme" : "Layout"} staged, not saved. Review in Preferences → Appearance or Layout editor; save or discard explicitly.`);
  };
  return <section className="knowledge-panel hub-panel plugins-panel" aria-label="Plugins" aria-busy={pending}>
    <header className="knowledge-toolbar"><div><h2>Plugins</h2><p>Bundled reviewed examples · PROFILE scope · Profile: {profile ?? "host-selected (metadata unavailable)"}</p>
      <p>Install is not enable. Update disables. Enabled means eligibility for future runs, not currently registered tools. Runtime WRITE/EXECUTE approval remains required.</p></div>
      <Button variant="outline" ref={refreshButton} type="button" disabled={disabled} onClick={() => void run(list)}>Refresh plugins</Button></header>
    {activity.busy && <FeedbackMessage variant="warning">Wait for the active operation before managing plugins.</FeedbackMessage>}
    {pending && <LoadingStatus>Loading plugins…</LoadingStatus>}
    {!pending && !entries && !error && <EmptyState size="compact" announce description="Refresh plugins to obtain current state before inspecting or changing anything." />}
    {notice && <FeedbackMessage variant="success">{notice}</FeedbackMessage>}
    {error && <FeedbackMessage variant="destructive">{error} Changes may have partially committed; refresh before new consent. <Button variant="outline" type="button" disabled={disabled} onClick={() => void run(list)}>Retry refresh</Button></FeedbackMessage>}
    {entries?.length === 0 && <EmptyState size="compact" description="No bundled plugins available. Refresh plugins to check again." />}
    <div className="knowledge-layout"><div className="knowledge-cards">{entries?.map((entry) => <Card size="sm" key={`${entry.target.id}:${entry.target.version}`} asChild><article className="hub-card">
      <CardTitle asChild><h3>{entry.target.id} {entry.target.version}</h3></CardTitle><State entry={entry} />
      <Button variant="outline" type="button" disabled={disabled || entry.sourceState !== "available"} onClick={() => void run({ action: "show", source: entry.target.source, scope: "PROFILE", id: entry.target.id, version: entry.target.version }, viewGeneration, entry.target)}>Inspect {entry.target.id} {entry.target.version}</Button>
    </article></Card>)}</div>
    {inspection && <Card size="sm" asChild><section className="knowledge-detail" aria-label="Verified plugin details"><h3>{inspection.manifest.name}</h3><Pin target={inspection.entry.target} />
      <p>Scope: PROFILE · Profile generation: {inspection.enablementRevision ?? "verified absence"}</p><State entry={inspection.entry} />
      {inspection.entry.installed.state === "installed_unchanged" && <><h4>Current installed revision</h4><Pin target={inspection.entry.installed.revision} /></>}
      {(inspection.entry.enablement.state === "enabled" || inspection.entry.enablement.state === "invalidated") && <><h4>Current enabled intent</h4><Pin target={inspection.entry.enablement.target} /></>}
      <p>Updates require a newer version. Remove, enable and disable require the exact installed target. Modified or corrupt installations are protected.</p>
      <div className="knowledge-actions">{(["install", "update", "remove", "enable", "disable"] as const).map((action) => {
        const input = mutation(inspection, action);
        return input && <Button variant="outline" type="button" key={action} disabled={disabled} onClick={(event) => {
          if (operationPending.get() || !owned(viewGeneration)) return;
          returnFocus.current = event.currentTarget; setConfirmation({ input, generation: viewGeneration });
        }}>{action[0]!.toUpperCase()}{action.slice(1)} plugin</Button>;
      })}</div>
      <Contributions inspection={inspection} disabled={disabled || !draftReady} stage={stage} />
      {!draftReady && inspection.entry.ui.state === "visible" && <FeedbackMessage role="note">Load this profile’s saved settings in Preferences before staging suggestions. No draft has been changed.</FeedbackMessage>}
      {draftNotice && <FeedbackMessage>{draftNotice}</FeedbackMessage>}
      <Button variant="outline" type="button" disabled={disabled} onClick={() => presentation.showPane("layout")}>Open Layout editor</Button>
    </section></Card>}</div>
    <Dialog open={confirmation !== null} onOpenChange={(open) => { if (!open) setConfirmation(null); }}>
      <DialogContent className="hub-dialog knowledge-panel" onCloseAutoFocus={(event) => {
          event.preventDefault();
          if (operationPending.get()) deferredFocus.current = generation.current;
          else (returnFocus.current?.isConnected ? returnFocus.current : refreshButton.current)?.focus();
        }}>
          <DialogTitle>Confirm {confirmation?.input.action}</DialogTitle>
          <DialogDescription>Change this exact plugin in profile {profile ?? "selected by the host"}, PROFILE scope? Install does not enable; update/remove/disable revoke future eligibility. This does not grant runtime permissions.</DialogDescription>
          {confirmation && <><h3>Target revision</h3><Pin target={confirmation.input.target} />
            <h3>Expected installed revision</h3>{confirmation.input.expectedInstalled ? <Pin target={confirmation.input.expectedInstalled} /> : <Badge variant="secondary">Not installed</Badge>}
            <h3>Expected enabled intent</h3>{confirmation.input.expectedEnabled ? <Pin target={confirmation.input.expectedEnabled} /> : <Badge variant="secondary">Disabled</Badge>}
            <p>Expected profile generation: {confirmation.input.expectedEnablementRevision ?? "verified absence"}</p>
            <div className="knowledge-actions"><DialogClose type="button">Cancel</DialogClose>
              <Button variant="outline" type="button" disabled={disabled} onClick={() => void run(confirmation.input, confirmation.generation)}>Confirm {confirmation.input.action}</Button></div></>}
        </DialogContent>
    </Dialog>
  </section>;
}
