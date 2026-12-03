import { Badge } from "./components/ui/badge.js";
import { FeedbackMessage } from "./components/ui/alert.js";
import { useEffect, useRef, useState } from "react";
import { useStore } from "@nanostores/react";
import { Mic, Square } from "lucide-react";
import { Button } from "./components/ui/button.js";
import { presentation } from "./presentation.js";
import type { DesktopVoiceStatus } from "../../dist/desktop/voice-service.js";

const states = ["idle", "consent", "capturing", "transcribing", "cancelling", "error", "closed"];
function statusOf(value: unknown): DesktopVoiceStatus | null {
  if (!value || typeof value !== "object") return null;
  const view = value as DesktopVoiceStatus;
  return typeof view.available === "boolean" && states.includes(view.state)
    && view.recordingMs === 10_000 && view.stopBehavior === "cancel-and-discard" ? view : null;
}
const reasons: Record<string, string> = {
  disabled: "Microphone unavailable: the trusted host has not enabled dictation.",
  not_configured: "Microphone unavailable: the host needs an explicit OpenAI Platform voice binding and a trusted ffmpeg path. No credentials are requested here.",
  unsupported_platform: "Microphone dictation currently requires macOS.",
  permission_unavailable: "Microphone unavailable: native consent and OS permission are not configured.",
  closed: "Microphone disconnected.",
};
type Operation = { cancelled: boolean; dirty: boolean; sessionId: string; prompt: HTMLTextAreaElement; initial: string };

/** Owns only dictation gestures; the existing controller remains the sole composer submit owner. */
export function VoiceControl() {
  const sessionId = useStore(presentation.currentSession);
  const activity = useStore(presentation.activity);
  const [status, setStatus] = useState<DesktopVoiceStatus | null>(null);
  const [pending, setPending] = useState(false);
  const [notice, setNotice] = useState<{ text: string; variant: "default" | "success" | "warning" | "destructive" } | null>(null);
  const operation = useRef<Operation | null>(null);
  const mounted = useRef(false);
  const cancel = () => {
    const active = operation.current;
    if (!active || active.cancelled) return;
    active.cancelled = true;
    setNotice({ text: "Cancelling; recording and transcript will be discarded.", variant: "default" });
    void window.dragons.request({ type: "voice_cancel" }).catch(() => {});
  };
  useEffect(() => {
    mounted.current = true;
    let live = true;
    void window.dragons?.request({ type: "voice_status" }).then((reply) => {
      if (live) setStatus(reply.ok ? statusOf(reply.value) : null);
    }).catch(() => {});
    // Synchronous store listeners catch session-away-and-back and run-start-and-finish races.
    const session = presentation.currentSession.listen(() => cancel());
    const busy = presentation.activity.listen((value) => { if (value.busy || value.stopped) cancel(); });
    const input = (event: Event) => {
      if (operation.current && event.target === operation.current.prompt) { operation.current.dirty = true; cancel(); }
    };
    document.addEventListener("input", input, true);
    return () => {
      live = false; mounted.current = false;
      session(); busy(); document.removeEventListener("input", input, true);
      const active = operation.current;
      if (active) { active.cancelled = true; void window.dragons.request({ type: "voice_cancel" }).catch(() => {}); }
    };
  }, []);
  useEffect(() => {
    if (!pending) return;
    let live = true;
    let polling = false;
    const timer = window.setInterval(() => {
      if (polling) return;
      polling = true;
      void window.dragons.request({ type: "voice_status" }).then((reply) => {
        if (live && reply.ok) setStatus(statusOf(reply.value));
      }).catch(() => {}).finally(() => { polling = false; });
    }, 500);
    return () => { live = false; window.clearInterval(timer); };
  }, [pending]);
  async function start() {
    if (operation.current || !sessionId || activity.busy || activity.stopped || !status?.available) return;
    const prompt = document.getElementById("prompt");
    if (!(prompt instanceof HTMLTextAreaElement) || prompt.disabled || prompt.value.trim()) {
      setNotice({ text: "Clear your existing draft before dictating. Nothing was recorded.", variant: "default" }); return;
    }
    const active: Operation = { cancelled: false, dirty: false, sessionId, prompt, initial: prompt.value };
    operation.current = active; setPending(true); setNotice(null); setStatus({ ...status, state: "consent" });
    try {
      const reply = await window.dragons.request({ type: "voice_start", sessionId });
      if (!mounted.current || active.cancelled) return;
      const current = presentation.activity.get();
      if (active.dirty || presentation.currentSession.get() !== active.sessionId || current.busy || current.stopped
        || !prompt.isConnected || document.getElementById("prompt") !== prompt || prompt.disabled || prompt.value !== active.initial) {
        setNotice({ text: "Draft discarded because the session or composer changed.", variant: "warning" }); return;
      }
      const draft = reply.ok ? reply.value as { sessionId?: unknown; transcript?: unknown } : null;
      if (!draft || draft.sessionId !== sessionId || typeof draft.transcript !== "string" || !draft.transcript.trim()
        || draft.transcript.length > 8_000 || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/u.test(draft.transcript)) {
        setNotice({ text: "Dictation unavailable or declined. Nothing was inserted. Check native permission and host configuration.", variant: "warning" }); return;
      }
      operation.current = null;
      prompt.value = draft.transcript;
      prompt.dispatchEvent(new Event("input", { bubbles: true }));
      prompt.focus();
      setNotice({ text: "Voice draft prepared. Review it before sending.", variant: "success" });
    } catch {
      if (mounted.current && !active.cancelled) setNotice({ text: "Dictation failed. Nothing was inserted.", variant: "destructive" });
    } finally {
      if (operation.current === active) operation.current = null;
      if (mounted.current) {
        setPending(false);
        if (active.cancelled) setNotice({ text: "Dictation cancelled and discarded.", variant: "default" });
        setStatus((view) => view ? { ...view, state: "idle" } : view);
      }
    }
  }
  const unavailable = status?.available ? "" : reasons[status?.reason ?? ""] ?? "Microphone unavailable: no verified host voice service.";
  const phase = status?.state === "capturing" ? "Recording · 10 seconds" : status?.state === "transcribing" ? "Transcribing" : status?.state === "cancelling" ? "Cancelling" : "Awaiting native permission";
  return <div className="voice-control flex min-w-0 flex-wrap items-center gap-1.5">
    {pending ? <Button variant="outline" type="button" onClick={cancel} aria-label="Cancel dictation and discard"><Square size="var(--icon-sm)" aria-hidden="true" />Cancel · discard</Button>
      : <Button variant="ghost" size="icon" type="button" className="icon-button" aria-label="Dictate a draft" disabled={!sessionId || activity.busy || activity.stopped || !status?.available}
        title={unavailable || "Record 10 seconds after native confirmation; audio goes to OpenAI. Draft only, never auto-send."} onClick={() => void start()}><Mic size="var(--icon-md)" aria-hidden="true" /></Button>}
    {notice ? <FeedbackMessage variant={notice.variant}>{notice.text}</FeedbackMessage>
      : pending ? <Badge variant="secondary" role="status">{phase}</Badge>
      : <Badge className="sr-only" variant="secondary" role="status">{unavailable}</Badge>}
  </div>;
}
