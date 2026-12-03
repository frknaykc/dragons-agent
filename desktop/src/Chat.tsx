import { ToggleGroup, ToggleGroupItem } from "./components/ui/toggle-group.js";
import { FeedbackMessage } from "./components/ui/alert.js";
import { LoadingStatus } from "./components/ui/spinner.js";
import { useContext, useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
} from "./components/ui/alert-dialog.js";
import { Button } from "./components/ui/button.js";
import { ImportedHistoryRoute } from "./ImportedHistory.js";
import type { ChatMessageTime } from "../../src/chat-presentation-contracts.js";
import { useStore } from "@nanostores/react";
import { Pencil, RotateCcw } from "lucide-react";
import { Message, Checkpoint } from "./components/ai-elements/conversation.js";
import { ConversationActivity, ConversationOutline, CopyButton, RichMessageText, ToolCard } from "./ConversationActivity.js";
import {
  AssistantRuntimeProvider, ThreadPrimitive,
  useExternalStoreRuntime, useAuiState, type ThreadMessageLike,
} from "@assistant-ui/react";
import { presentation, type ChatMessage } from "./presentation.js";
import { EmptyConversation } from "./ConversationChrome.js";
import { customization } from "./appearance.js";
import { PetArt } from "./AppearanceEffects.js";

const convertMessage = (message: ChatMessage): ThreadMessageLike => ({
  id: message.id, role: message.role, content: [{ type: "text", text: message.text }],
});
const shortTime = new Intl.DateTimeFormat(undefined, { timeStyle: "short" });
const fullTime = new Intl.DateTimeFormat(undefined, { dateStyle: "full", timeStyle: "long" });
const timeLabels = { host_submission: "Submitted", host_completion: "Completed", legacy_completion: "Legacy completion" };
function MessageTime({ time }: { time: ChatMessageTime }) {
  const date = new Date(time.at);
  const label = `${timeLabels[time.provenance]}: ${fullTime.format(date)}`;
  return <time dateTime={time.at} title={label} aria-label={label}>{time.provenance === "legacy_completion" && "Legacy completion · "}{shortTime.format(date)}</time>;
}

/** Consent belongs to one visible saved row. Only the controller can admit the operation. */
function BranchAction({ message, lifecycle, preview, report }: { message: ChatMessage; lifecycle: number;
  preview: NonNullable<ChatMessage["prefixPreview"]>; report: (notice: string) => void }) {
  const [open, setOpen] = useState(false);
  const consenting = useRef(false);
  const close = () => { consenting.current = false; setOpen(false); };
  function ready() {
    const live = presentation.messages.get().find(row => row.id === message.id);
    const state = presentation.activity.get();
    if (!live || live.presentation !== message.presentation || live.prefixPreview !== preview || state.busy || state.stopped
      || !presentation.messageBinding(message.id, lifecycle) || !["", "#", "#/"].includes(window.location.hash)) return false;
    const prompt = document.getElementById("prompt");
    if (!(prompt instanceof HTMLTextAreaElement) || prompt.disabled) { report("The composer is unavailable."); return false; }
    if (prompt.value !== "") { report("Your draft was kept. Clear it before branching."); return false; }
    return true;
  }
  useLayoutEffect(() => {
    if (!open) return;
    // Atom listeners also see a switch away and back within a single React commit.
    const stop = [presentation.sessionLifecycle.listen(close), presentation.currentSession.listen(close),
      presentation.pane.listen(close), presentation.activity.listen(close), presentation.profiles.listen((next, previous) => {
        if (next?.current !== previous?.current) close();
      }), presentation.messages.listen(rows => {
        const live = rows.find(row => row.id === message.id);
        if (live?.presentation !== message.presentation || live?.prefixPreview !== preview) close();
      })];
    window.addEventListener("pagehide", close); window.addEventListener("hashchange", close);
    return () => { consenting.current = false; stop.forEach(off => off()); window.removeEventListener("pagehide", close); window.removeEventListener("hashchange", close); };
  }, [open, message.id, message.presentation, preview]);
  return <AlertDialog open={open} onOpenChange={next => {
    if (!next) close();
    else if (ready()) { report(""); consenting.current = true; setOpen(true); }
  }}>
    <Checkpoint />
    <AlertDialogContent overlayClassName="message-branch-overlay" className="message-branch-dialog">
        <AlertDialogTitle>Create a new chat?</AlertDialogTitle>
        <AlertDialogDescription asChild><div>
          <p>Start a new chat using history through this message. Later messages are excluded. The source chat stays unchanged.</p>
          <p>Only bounded text history is copied. No tools are replayed and nothing is sent automatically.</p>
          <p>{preview.omittedMessages} {preview.omittedMessages === 1 ? "message" : "messages"} omitted · {preview.truncatedMessages} {preview.truncatedMessages === 1 ? "message" : "messages"} truncated · {preview.omittedTextBytes} {preview.omittedTextBytes === 1 ? "byte" : "bytes"} omitted.</p>
          {preview.importedHistoryExcluded && <p>Previously imported history is excluded.</p>}
        </div></AlertDialogDescription>
        <div className="message-branch-buttons"><AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction onClick={event => {
            if (!event.currentTarget.isConnected || !consenting.current) return;
            close();
            if (ready()) window.dispatchEvent(new CustomEvent("dragons:branch-message", { detail: { messageId: message.id, lifecycle } }));
          }}>Create new chat</AlertDialogAction></div>
      </AlertDialogContent>
  </AlertDialog>;
}

/** Explicit drafts preserve the transcript and provider continuation; never resend automatically. */
export function MessageActions({ message }: { message: ChatMessage }) {
  const activity = useStore(presentation.activity);
  const session = useStore(presentation.currentSession);
  const messages = useStore(presentation.messages);
  const lifecycle = useStore(presentation.sessionLifecycle);
  const route = useContext(ImportedHistoryRoute);
  const [notice, setNotice] = useState("");
  const position = messages.findIndex((entry) => entry.id === message.id);
  const canBranch = route !== null && !!session && !activity.busy && !activity.stopped && position >= 0
    && message.presentation?.branch.state === "available" && messages[position]?.presentation === message.presentation
    && !!message.prefixPreview && !!presentation.messageBinding(message.id, lifecycle);
  const source = message.role === "user" ? message : messages.slice(0, position).reverse().find((entry) => entry.role === "user");
  const disabled = !session || activity.busy || activity.stopped || position < 0 || !source;
  function prepareDraft() {
    const state = presentation.activity.get();
    const live = presentation.messages.get();
    if (state.busy || state.stopped || !session || presentation.currentSession.get() !== session || presentation.sessionLifecycle.get() !== lifecycle
      || !source || !live.some((entry) => entry.id === message.id) || !live.some((entry) => entry.id === source.id)) return;
    const prompt = document.getElementById("prompt") as HTMLTextAreaElement | null;
    const send = document.getElementById("send") as HTMLButtonElement | null;
    if (!prompt || prompt.disabled || send?.disabled) { setNotice("Composer unavailable. Try again when the session is ready."); return; }
    if (prompt.value !== "") { setNotice("Your existing draft was kept. Clear it before preparing another."); return; }
    prompt.value = source.text;
    prompt.dispatchEvent(new Event("input", { bubbles: true })); prompt.focus();
    setNotice("Draft prepared for a new turn. Review and send explicitly; conversation history is unchanged.");
  }
  return <div className="message-actions" role="group" aria-label="Message details and actions">
    {message.presentation?.time && <MessageTime time={message.presentation.time} />}
    {!canBranch && !activity.stopped && message.presentation?.branch.state === "unavailable" && message.presentation.branch.reason === "compacted" &&
      <span className="message-boundary-note">Compacted history · no branch point</span>}
    {canBranch && <BranchAction key={`${lifecycle}:${route}`} message={message} lifecycle={lifecycle} preview={message.prefixPreview!} report={setNotice} />}
    <CopyButton iconOnly localFeedback text={message.text} label="Copy message" />
    <Button variant="ghost" size="icon" className="message-draft" type="button" disabled={disabled} onClick={prepareDraft} title={message.role === "user" ? "Edit draft" : "Retry draft"} aria-label={message.role === "user" ? "Edit draft" : "Retry draft"}>
      {message.role === "user" ? <Pencil size="var(--icon-sm)" aria-hidden="true" /> : <RotateCcw size="var(--icon-sm)" aria-hidden="true" />}
    </Button>

    {notice && <FeedbackMessage>{notice}</FeedbackMessage>}
  </div>;
}

function ConversationMessage() {
  const appearance = useStore(customization);
  const [reaction, setReaction] = useState("");
  const id = useAuiState((state) => state.message.id);
  const messages = useStore(presentation.messages);
  const message = messages.find((entry) => entry.id === id);
  if (!message) return null;
  return <Message id={id} role={message.role} dir={appearance.textDirection} body={<RichMessageText text={message.text} />}>
    <MessageActions message={message} />
    {appearance.messageReactions && <ToggleGroup type="single" className="message-reactions" aria-label="Local message reaction" value={reaction} onValueChange={setReaction}>{["👍", "❤️", "🎉"].map((emoji) => <ToggleGroupItem variant="outline" key={emoji} value={emoji} aria-label={`React ${emoji}`}>{emoji}</ToggleGroupItem>)}</ToggleGroup>}
  </Message>;
}
const components = { UserMessage: ConversationMessage, AssistantMessage: ConversationMessage };

function ConversationTimeline() {
  // Read the adapter's committed list: its index providers update after the source atom.
  const messages = useAuiState((state) => state.thread.messages);
  const tools = useStore(presentation.tools);
  // Both IDs come from the same bounded presentation sequence, never provider IDs.
  const timeline = [
    ...messages.map((message, index) => ({ id: message.id, index, tool: null })),
    ...tools.map((tool) => ({ id: tool.id, index: -1, tool })),
  ].sort((a, b) => Number(a.id.split("-")[1]) - Number(b.id.split("-")[1]));
  if (!timeline.length) return <EmptyConversation />;
  return <>{timeline.map((item) => item.tool ? <ToolCard key={item.id} tool={item.tool} /> : <ThreadPrimitive.MessageByIndex key={item.id} index={item.index} components={components} />)}</>;
}

export function Chat() {
  const appearance = useStore(customization);
  const session = useStore(presentation.currentSession);
  const messages = useStore(presentation.messages);
  const activity = useStore(presentation.activity);
  const previous = useRef({ session, ids: new Set(messages.map((message) => message.id)) });
  const [hearts, setHearts] = useState<string | null>(null);
  useEffect(() => {
    const newest = messages.filter((message) => !previous.current.ids.has(message.id) && message.role === "user").at(-1);
    if (appearance.vibeHearts && session === previous.current.session && newest && /(?:\bthanks\b|teşekkür|\bily\b|\bgood bot\b|[❤♥])/iu.test(newest.text)) setHearts(newest.id);
    previous.current = { session, ids: new Set(messages.map((message) => message.id)) };
  }, [messages, session, appearance.vibeHearts]);
  useEffect(() => { if (!hearts) return; const timer = setTimeout(() => setHearts(null), 2100); return () => clearTimeout(timer); }, [hearts]);
  // Display-only adapter: no cloud SDK, browser transport, duplicate session or tool authority.
  // The existing composer retains slash completion, bounded attachments and host admission.
  const runtime = useExternalStoreRuntime({
    messages, convertMessage, isRunning: activity.busy, isDisabled: true,
    onNew: async () => { throw new Error("Submit through the bounded workspace composer."); },
  });
  return <AssistantRuntimeProvider runtime={runtime}>
    <ThreadPrimitive.Root id="messages" role="log" aria-label="Conversation" aria-live="polite">

      {appearance.chatBackdrop && <div className="chat-backdrop" aria-hidden="true"><PetArt kind="dragon" /></div>}
      {!appearance.hideTimeline && <ConversationOutline />}
      <ConversationTimeline />
      <ConversationActivity />
      {appearance.vibeHearts && hearts && <span key={hearts} className="vibe-hearts" aria-hidden="true">♥ · ♥</span>}
      {activity.busy && <LoadingStatus className="chat-progress">Working…</LoadingStatus>}
    </ThreadPrimitive.Root>
  </AssistantRuntimeProvider>;
}
