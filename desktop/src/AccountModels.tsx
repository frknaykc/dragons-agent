import { FeedbackMessage } from "./components/ui/alert.js";
import { LoadingStatus } from "./components/ui/spinner.js";
import { useEffect, useRef, useState } from "react";
import { useStore } from "@nanostores/react";
import { Button } from "./components/ui/button.js";
import type { DesktopModelCatalogue } from "../../dist/desktop/model-catalogue.js";
import { presentation } from "./presentation.js";
import { connectionSnapshot } from "./provider-connections.js";

export function parseAccountModels(value: unknown, provider: string): DesktopModelCatalogue {
  if (!value || typeof value !== "object") throw new Error("Invalid models");
  const result = value as DesktopModelCatalogue;
  const safe = (value: unknown): value is string => typeof value === "string" && /^[\x21-\x7e]{1,256}$/.test(value) && !["__proto__", "constructor", "prototype"].includes(value);
  if (result.provider !== provider || !["live", "cache", "stale", "catalogue"].includes(result.source) || !Array.isArray(result.models) || result.models.length > 512) throw new Error("Invalid models");
  const seen = new Set<string>();
  for (const model of result.models) {
    if (!model || !safe(model.id) || seen.has(model.id) || typeof model.label !== "string" || !/^[\x20-\x7e]{1,256}$/.test(model.label)
      || !Array.isArray(model.reasoningLevels) || model.reasoningLevels.length > 7
      || !model.reasoningLevels.every((level) => ["none", "minimal", "low", "medium", "high", "xhigh", "max"].includes(level))) throw new Error("Invalid models");
    seen.add(model.id);
  }
  return { provider, source: result.source, models: result.models.map((model) => ({ id: model.id, label: model.label, reasoningLevels: result.source === "stale" ? [] : [...model.reasoningLevels] })) };
}

export function useAccountModels(provider: string | undefined) {
  const activity = useStore(presentation.activity);
  const connections = useStore(connectionSnapshot);
  const [catalogue, setCatalogue] = useState<DesktopModelCatalogue | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const generation = useRef(0);
  const pending = useRef(false);
  useEffect(() => {
    const reset = () => { generation.current++; pending.current = false; setCatalogue(null); setLoading(false); setError(""); };
    reset();
    window.addEventListener("dragons:account-changed", reset);
    // Invalidate synchronously, including busy -> idle transitions batched by React.
    const unsubscribe = presentation.activity.listen((state) => { if (state.busy || state.stopped) reset(); });
    return () => { generation.current++; unsubscribe(); window.removeEventListener("dragons:account-changed", reset); };
  }, [provider]);
  useEffect(() => {
    if (connections?.providers.some((entry) => entry.id === provider && entry.connected) && !activity.busy && !activity.stopped) void refresh();
  }, [connections, provider, activity.busy, activity.stopped]);
  async function refresh() {
    const state = presentation.activity.get();
    if (!provider || state.stopped || state.busy || pending.current) return;
    const token = ++generation.current;
    pending.current = true; setLoading(true); setError(""); setCatalogue(null);
    try {
      const reply = await window.dragons.request({ type: "settings_models", provider, refresh: "true" });
      if (token !== generation.current || presentation.activity.get().stopped || presentation.activity.get().busy) return;
      if (!reply.ok) throw new Error("Unavailable models");
      setCatalogue(parseAccountModels(reply.value, provider));
    } catch {
      if (token === generation.current && !presentation.activity.get().stopped && !presentation.activity.get().busy) setError("Models unavailable. Check account sign-in, then retry. Your selection has not changed.");
    } finally {
      if (token === generation.current) { pending.current = false; setLoading(false); }
    }
  }
  return { catalogue: catalogue?.provider === provider && !activity.stopped && !activity.busy ? catalogue : null, loading, error, refresh };
}

/** Only fixed local commands; no credential input, external navigation or provider requests here. */
export function ChatGPTAccount({ disabled = false }: { disabled?: boolean }) {
  const activity = useStore(presentation.activity);
  const [notice, setNotice] = useState<{ text: string; variant: "default" | "success" | "warning" | "destructive" } | null>(null);
  const [pending, setPending] = useState(false);
  const generation = useRef(0);
  const locked = useRef(false);
  useEffect(() => {
    const reset = () => { generation.current++; locked.current = false; setPending(false); setNotice(null); };
    reset();
    // Observe every disconnect, even when React batches it with a reconnect.
    const unsubscribe = presentation.activity.listen((state) => { if (state.stopped) reset(); });
    return () => { generation.current++; unsubscribe(); };
  }, []);
  async function action(command: "/login chatgpt" | "/auth chatgpt" | "/logout chatgpt") {
    const state = presentation.activity.get();
    if (disabled || state.stopped || state.busy || locked.current) return;
    const token = ++generation.current;
    locked.current = true; setPending(true); setNotice(null);
    window.dispatchEvent(new Event("dragons:account-changed"));
    try {
      const reply = await window.dragons.request({ type: "slash", content: command });
      if (token !== generation.current || presentation.activity.get().stopped) return;
      if (!reply.ok || !reply.value || typeof reply.value !== "object" || !("text" in reply.value) || typeof reply.value.text !== "string" || reply.value.text.length > 4096) throw new Error("Account unavailable");
      setNotice({ text: reply.value.text, variant: "default" });
    } catch {
      if (token === generation.current && !presentation.activity.get().stopped) setNotice({ text: "Account operation unavailable. Check the connection and retry; no success is assumed.", variant: "destructive" });
    } finally {
      if (token === generation.current) { locked.current = false; setPending(false); window.dispatchEvent(new Event("dragons:account-changed")); window.dispatchEvent(new Event("dragons:connections-changed")); }
    }
  }
  const blocked = disabled || pending || activity.busy || activity.stopped;
  return <section aria-label="ChatGPT subscription account">
    <h2>ChatGPT Subscription</h2>
    <p className="settings-footnote">Use your subscription account through the trusted host. Sign in, complete the displayed device instructions, then check status and refresh models. No API key is needed.</p>
    <div className="settings-actions">
      <Button variant="outline" type="button" disabled={blocked} onClick={() => void action("/login chatgpt")}>Sign in to ChatGPT</Button>
      <Button variant="outline" type="button" disabled={blocked} onClick={() => void action("/auth chatgpt")}>Check sign-in status</Button>
      <Button variant="outline" type="button" disabled={blocked} onClick={() => void action("/logout chatgpt")}>Sign out / cancel sign-in</Button>
    </div>
    {pending && <LoadingStatus>Contacting account service…</LoadingStatus>}
    {!activity.stopped && notice && <FeedbackMessage variant={notice.variant} className="settings-notice">{notice.text}</FeedbackMessage>}
  </section>;
}
