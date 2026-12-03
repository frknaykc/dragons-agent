import { EmptyState } from "./components/ui/empty.js";
import { FieldLabel } from "./components/ui/field.js";
import { FeedbackMessage } from "./components/ui/alert.js";
import { useStore } from "@nanostores/react";
import { Button } from "./components/ui/button.js";
import { Checkbox } from "./components/ui/checkbox.js";
import { NativeSelect, NativeSelectOption } from "./components/ui/native-select.js";
import { ChatGPTAccount, useAccountModels } from "./AccountModels.js";
import { presentation } from "./presentation.js";
import { settingsNotice, settingsSnapshot, settingsStatus, settingsSubagent, subagentSettingsError, type SubagentDraft } from "./preferences.js";

/** Staged Desktop-only binding. The trusted host validates targets and owns execution. */
export function SubagentSettings() {
  const snapshot = useStore(settingsSnapshot);
  const draft = useStore(settingsSubagent);
  const status = useStore(settingsStatus);
  const activity = useStore(presentation.activity);
  const account = useAccountModels(draft?.provider);
  if (activity.stopped) return null;
  if (!snapshot) return <EmptyState size="compact" description="Reload saved settings to configure subagents." />;
  if (draft === undefined) return <FeedbackMessage variant="warning">Subagent settings are unavailable from this host. Reload saved settings to retry.</FeedbackMessage>;
  const disabled = status !== "ready" || activity.busy;
  const provider = snapshot.providers.find((item) => item.id === draft?.provider);
  const models = account.catalogue?.models ?? provider?.models ?? [];
  const verified = !!draft && models.some((item) => item.id === draft.model);
  const update = (next: SubagentDraft | null) => {
    const current = presentation.activity.get();
    if (current.busy || current.stopped || settingsStatus.get() !== "ready") return;
    settingsSubagent.set(next); settingsNotice.set("");
  };
  const error = subagentSettingsError(draft);
  return <>
    <p className="settings-footnote">Save explicitly, then restart Desktop. This profile setting applies to runtime subagents, parallel subagents and plan orchestration only. It does not change the main model, attached session or unsent draft, and does not configure cron, background tasks, Mixture of Agents or CLI runs.</p>
    <p className="settings-footnote">The selected provider/model uses its existing profile reasoning preference; there is no separate reasoning override. No new tools or permissions are granted. Credentials stay on the trusted host.</p>
    <div className="settings-row">
      <div className="settings-row-copy"><strong>Model selection</strong><p>Inherit the main model, or explicitly approve a separate target.</p></div>
      <div className="settings-row-control"><NativeSelect aria-label="Subagent model mode" disabled={disabled} value={draft === null ? "inherit" : "separate"} onChange={(event) => {
        if (event.target.value === "inherit") update(null);
        else if (event.target.value === "separate" && draft === null) {
          const first = snapshot.providers[0];
          if (first) update({ provider: first.id, model: first.models[0]?.id ?? "", consent: null });
        }
      }}><NativeSelectOption value="inherit">Inherit main model</NativeSelectOption><NativeSelectOption value="separate" disabled={!snapshot.providers.length}>Use a separate model</NativeSelectOption></NativeSelect></div>
    </div>
    {draft && <>
      <div className="settings-row">
        <div className="settings-row-copy"><strong>Subagent provider</strong></div>
        <div className="settings-row-control"><NativeSelect aria-label="Subagent provider" disabled={disabled} value={draft.provider} onChange={(event) => {
          const next = snapshot.providers.find((item) => item.id === event.target.value);
          if (next && next.id !== draft.provider) update({ provider: next.id, model: next.models[0]?.id ?? "", consent: null });
        }}>
          {!provider && <NativeSelectOption value={draft.provider} disabled>{draft.provider} (unverified)</NativeSelectOption>}
          {snapshot.providers.map((item) => <NativeSelectOption key={item.id} value={item.id}>{item.label}</NativeSelectOption>)}
        </NativeSelect></div>
      </div>
      {draft.provider === "chatgpt" && <ChatGPTAccount disabled={disabled || account.loading} />}
      <Button variant="outline" type="button" disabled={disabled || account.loading || !provider} onClick={() => {
        if (settingsStatus.get() === "ready") void account.refresh();
      }}>{account.loading ? "Loading subagent models…" : "Refresh subagent account models"}</Button>
      {account.error && <FeedbackMessage variant="destructive">{account.error}</FeedbackMessage>}
      {account.catalogue && <FeedbackMessage>{account.catalogue.source === "stale" ? "Stale account models. Refresh before saving a new target." : account.catalogue.source === "catalogue" ? "Curated adapter catalogue; account access not verified." : "Models reported by the signed-in account."} {models.length} models. Refreshing never changes your selection.</FeedbackMessage>}
      <div className="settings-row">
        <div className="settings-row-copy"><strong>Subagent model</strong><p>Exact account or catalogue ID. The host validates a newly selected target when saving.</p></div>
        <div className="settings-row-control"><NativeSelect aria-label="Subagent model" disabled={disabled || account.loading || !provider} value={draft.model} onChange={(event) => {
          if (event.target.value !== draft.model && models.some((item) => item.id === event.target.value)) update({ ...draft, model: event.target.value, consent: null });
        }}>
          {!verified && <NativeSelectOption value={draft.model} disabled>{draft.model ? `${draft.model} (unverified)` : "Choose a model after refreshing"}</NativeSelectOption>}
          {models.map((item) => <NativeSelectOption key={item.id} value={item.id}>{item.id}</NativeSelectOption>)}
        </NativeSelect></div>
      </div>
      {!verified && draft.model && <FeedbackMessage variant="warning" className="settings-notice">This target is unverified in the current list. An unchanged saved target can be preserved, or cleared by inheriting the main model. No automatic replacement is made.</FeedbackMessage>}
      <FieldLabel><Checkbox checked={draft.consent === "allow-context-sharing"} disabled={disabled || !draft.model} onCheckedChange={(checked) => update({ ...draft, consent: checked === true ? "allow-context-sharing" : null })} /> Allow request and context sharing with the selected subagent provider, including delegated prompts, tool definitions and workspace context included in the request. Additional provider charges may apply.</FieldLabel>
    </>}
    {error && <FeedbackMessage variant="destructive" className="settings-notice">{error}</FeedbackMessage>}
  </>;
}
