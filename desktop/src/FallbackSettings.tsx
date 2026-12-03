import { EmptyState } from "./components/ui/empty.js";
import { FeedbackMessage } from "./components/ui/alert.js";
import { FieldLabel } from "./components/ui/field.js";
import { useStore } from "@nanostores/react";
import { Button } from "./components/ui/button.js";
import { Checkbox } from "./components/ui/checkbox.js";
import { NativeSelect, NativeSelectOption } from "./components/ui/native-select.js";
import type { DesktopFallback } from "../../dist/desktop/settings-service.js";
import { presentation } from "./presentation.js";
import { fallbackSettingsError, settingsFallback, settingsNotice, settingsSnapshot, settingsStatus } from "./preferences.js";

/** Staged profile configuration only; never changes the live provider registry. */
export function FallbackSettings() {
  const snapshot = useStore(settingsSnapshot);
  const draft = useStore(settingsFallback);
  const status = useStore(settingsStatus);
  const activity = useStore(presentation.activity);
  if (activity.stopped) return null;
  if (!snapshot || !draft) return <EmptyState size="compact" description="Reload saved settings to configure fallback." />;
  const disabled = status !== "ready" || activity.busy;
  const providers = snapshot.providers.filter((provider) => provider.fallbackModels?.length);
  const used = (provider: string, model: string, except = -1) => draft.targets.some((target, index) => index !== except && target.provider === provider && target.model === model);
  const available = providers.flatMap((provider) => provider.fallbackModels!.map((model) => ({ provider: provider.id, model }))).find((target) => !used(target.provider, target.model));
  const update = (next: DesktopFallback) => {
    const current = presentation.activity.get();
    if (current.busy || current.stopped || settingsStatus.get() !== "ready") return;
    settingsFallback.set(next); settingsNotice.set("");
  };
  const move = (index: number, delta: number) => {
    const targets = [...draft.targets];
    [targets[index], targets[index + delta]] = [targets[index + delta]!, targets[index]!];
    update({ ...draft, targets });
  };
  const error = fallbackSettingsError(draft);
  return <>
    <p className="settings-footnote">Targets are tried in order only after a classified retryable HTTP failure, before streaming begins. No switch after output, cancellation, authentication or policy errors, or for image requests, existing provider continuation or tool outputs. A target matching the primary provider/model is skipped. Credentials remain on the host; this list does not verify account access or quota.</p>
    <p className="settings-footnote">Only runtime-supported catalogue models are offered. Discovery-only and custom main models are not supported as fallback targets. Save explicitly, then restart Desktop. Saving leaves the attached session and draft unchanged; after restart fallback may apply to subsequent runs, including resumed sessions.</p>
    <FieldLabel><Checkbox checked={draft.enabled} disabled={disabled || !draft.targets.length} onCheckedChange={(checked) => update({ ...draft, enabled: checked === true })} /> Enable fallback</FieldLabel>
    {draft.targets.map((target, index) => {
      const provider = providers.find((item) => item.id === target.provider);
      const models = provider?.fallbackModels ?? [];
      return <section key={index} aria-label={`Fallback target ${index + 1}`} className="settings-row">
        <div className="settings-row-copy"><strong>Target {index + 1}</strong></div>
        <div className="settings-row-control settings-fallback-controls">
          <NativeSelect aria-label={`Target ${index + 1} provider`} value={target.provider} disabled={disabled} onChange={(event) => {
            const next = providers.find((item) => item.id === event.target.value);
            const model = next?.fallbackModels?.find((id) => !used(next.id, id, index));
            if (next && model) update({ ...draft, consent: null, targets: draft.targets.map((item, i) => i === index ? { provider: next.id, model } : item) });
          }}>
            {!provider && <NativeSelectOption value={target.provider} disabled>{target.provider} (unavailable)</NativeSelectOption>}
            {providers.map((item) => <NativeSelectOption key={item.id} value={item.id} disabled={!item.fallbackModels!.some((model) => !used(item.id, model, index))}>{item.label}</NativeSelectOption>)}
          </NativeSelect>
          <NativeSelect aria-label={`Target ${index + 1} model`} value={target.model} disabled={disabled || !provider} onChange={(event) => update({ ...draft, consent: null, targets: draft.targets.map((item, i) => i === index ? { ...item, model: event.target.value } : item) })}>
            {!models.includes(target.model) && <NativeSelectOption value={target.model} disabled>{target.model} (unavailable)</NativeSelectOption>}
            {models.map((model) => <NativeSelectOption key={model} value={model} disabled={used(target.provider, model, index)}>{model}</NativeSelectOption>)}
          </NativeSelect>
          <Button variant="outline" type="button" aria-label={`Move target ${index + 1} up`} disabled={disabled || index === 0} onClick={() => move(index, -1)}>↑</Button>
          <Button variant="outline" type="button" aria-label={`Move target ${index + 1} down`} disabled={disabled || index === draft.targets.length - 1} onClick={() => move(index, 1)}>↓</Button>
          <Button variant="outline" type="button" aria-label={`Remove target ${index + 1}`} disabled={disabled} onClick={() => {
            const targets = draft.targets.filter((_, i) => i !== index);
            update({ ...draft, targets, enabled: targets.length > 0 && draft.enabled, consent: targets.length ? draft.consent : null });
          }}>Remove</Button>
        </div>
      </section>;
    })}
    <Button variant="outline" type="button" disabled={disabled || draft.targets.length >= 3 || !available} onClick={() => available && update({ ...draft, consent: null, targets: [...draft.targets, available] })}>Add fallback target</Button>
    <FieldLabel><Checkbox checked={draft.consent === "allow-context-sharing"} disabled={disabled || !draft.targets.length} onCheckedChange={(checked) => update({ ...draft, consent: checked === true ? "allow-context-sharing" : null })} /> Allow request and context sharing with the listed fallback providers, including tool definitions and workspace context included in the request. Additional provider charges may apply.</FieldLabel>
    <p className="settings-footnote">Turning fallback off preserves the approved target order without sending fallback requests. To remove the saved consent, remove all targets and save.</p>
    {error && <FeedbackMessage variant="destructive" className="settings-notice">{error}</FeedbackMessage>}
  </>;
}
