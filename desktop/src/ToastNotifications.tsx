import { useEffect, useState } from "react";
import { useStore } from "@nanostores/react";
import { atom } from "nanostores";
import { Toast, ToastProvider, ToastViewport } from "./components/ui/toast.js";
import { presentation } from "./presentation.js";

// Ephemeral, bounded presentation feedback. Never stores host errors or performs actions.
const feedback = atom<{ text: string; sequence: number } | null>(null);
let sequence = 0;
export function notify(message: string): void {
  feedback.set({ text: message.replace(/[\p{C}]/gu, " ").slice(0, 240), sequence: ++sequence });
}
export function ToastNotifications() {
  const message = useStore(feedback);
  const session = useStore(presentation.currentSession);
  const activity = useStore(presentation.activity);
  const [open, setOpen] = useState(false);
  useEffect(() => { setOpen(!!message?.text); }, [message]);
  useEffect(() => { feedback.set(null); setOpen(false); }, [session, activity.stopped]);
  return <ToastProvider duration={4000} swipeDirection="right">
    <Toast key={message?.sequence ?? 0} open={open} onOpenChange={setOpen}>{message?.text}</Toast>
    <ToastViewport />
  </ToastProvider>;
}
