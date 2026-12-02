import { EmptyState } from "./components/ui/empty.js";
import { FeedbackMessage } from "./components/ui/alert.js";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "./components/ui/collapsible.js";
import { useMemo, useState } from "react";
import { useStore } from "@nanostores/react";
import { Check, Copy, Expand, FileDiff, X } from "lucide-react";
import { navigatePane } from "./ConversationChrome.js";
import { Button } from "./components/ui/button.js";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DialogTrigger,
} from "./components/ui/dialog.js";
import { ChainOfThought, Context, FileTree, Terminal, Tool } from "./components/ai-elements/operations.js";
import { CodeBlockContent } from "./components/ui/code-block.js";
import type { ChatOperationFile, ChatOperationProjection, ChatPatchUnavailableReason } from "../../src/chat-presentation-contracts.js";
import { presentation, type ToolActivity } from "./presentation.js";
import { notify } from "./ToastNotifications.js";
import { customization } from "./appearance.js";
import { renderMessageMarkdown } from "./message-markdown.js";
import "./conversation-activity.css";

/** Clipboard is an explicit local gesture, never a host command. */
export function CopyButton({ text, label = "Copy", localFeedback = false, iconOnly = false }: { text: string; label?: string; localFeedback?: boolean; iconOnly?: boolean }) {
  const [result, setResult] = useState("");
  return <div className="conversation-copy"><Button variant="ghost" size={iconOnly ? "icon-xs" : "sm"} type="button" aria-label={label} title={label} onClick={async (event) => {
    const button = event.currentTarget, lifecycle = presentation.sessionLifecycle.get();
    const current = () => button.isConnected && presentation.sessionLifecycle.get() === lifecycle;
    try { await navigator.clipboard.writeText(text); if (current()) { setResult("Copied"); if (!localFeedback) notify("Copied to clipboard."); } }
    catch { if (current()) setResult("Copy unavailable. Select the text to copy."); }
  }}>{result === "Copied" ? <Check size="var(--icon-sm)" aria-hidden="true" /> : <Copy size="var(--icon-sm)" aria-hidden="true" />}{!iconOnly && label}</Button>
    {result && <FeedbackMessage variant={result === "Copied" ? "success" : "warning"}>{result}</FeedbackMessage>}</div>;
}

/** Small, bounded lexical highlighter. Unrecognized languages remain plain text. No HTML. */
export function HighlightedCode({ text, language = "text" }: { text: string; language?: string }) {
  const source = text.slice(-32000);
  const supported = /^(?:js|jsx|javascript|ts|tsx|typescript|json|py|python|sh|bash|shell|css|sql)$/i.test(language);
  if (!supported) return <>{source}</>;
  const tokens = source.split(/("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`|\/\/[^\n]*|#[^\n]*|\b(?:const|let|var|function|return|import|from|export|default|async|await|if|else|for|while|class|new|throw|try|catch|def|print|True|False|None|true|false|null|undefined|SELECT|FROM|WHERE)\b|\b\d+(?:\.\d+)?\b)/g);
  return <>{tokens.map((token, index) => {
    if (index % 2 === 0) return token;
    const kind = /^(?:\/\/|#)/.test(token) ? "comment" : /^["'`]/.test(token) ? "string" : /^\d/.test(token) ? "number" : "keyword";
    return <span className={`syntax-${kind}`} key={index}>{token}</span>;
  })}</>;
}

/** Pure local formatting; copy still uses accepted source, never rendered markup. */
export function RichMessageText({ text }: { text: string }) {
  const { textDirection } = useStore(customization);
  const content = useMemo(() => renderMessageMarkdown(text, (line, language, code) =>
    <div className="conversation-code" dir="ltr" key={line}><div className="code-caption"><span>{language}</span><CopyButton text={code} label="Copy code" /></div>
      <CodeBlockContent><HighlightedCode text={code} language={language} /></CodeBlockContent></div>), [text]);
  return <div className="rich-message-text" dir={textDirection}>{content}</div>;
}

function WorkspaceChangesButton() {
  const activity = useStore(presentation.activity);
  return <Button variant="outline" type="button" disabled={activity.stopped} onClick={() => {
    if (!presentation.activity.get().stopped) navigatePane("git");
  }}><FileDiff size="var(--icon-sm)" aria-hidden="true" />Current workspace changes</Button>;
}

const patchReason: Record<ChatPatchUnavailableReason, string> = {
  not_tracked: "Changes were not tracked.", evicted: "The retained patch was evicted.", restart: "Not retained after restart.",
  binary: "Binary file.", sensitive: "Sensitive content withheld.", oversized: "Too large to display.", unavailable: "No patch data was retained.",
};
const rowPrefix = { added: "+", deleted: "-", context: " " } as const;

function PatchFile({ file, hideRows }: { file: ChatOperationFile; hideRows: boolean }) {
  const patch = file.patch;
  const counts = patch.state === "available" ? patch.counts : undefined;
  const rows = !hideRows && patch.state === "available" ? patch.hunks.flatMap((hunk, index) => hunk.rows.map((row, offset) => ({
    text: rowPrefix[row.kind] + row.text, kind: row.kind, startsHunk: index > 0 && offset === 0,
  }))) : [];
  return <section className="operation-patch-file" role="group" aria-label={file.path}>
    <header><bdi className="patch-path">{file.path}</bdi><span className="patch-change">{file.change}</span>
      {counts && <span className="patch-counts"><span className="patch-added">+{counts.added}</span> <span className="patch-deleted">−{counts.deleted}</span> · {counts.scope === "complete" ? "file totals" : "displayed rows"}</span>}
      {rows.length > 0 && patch.state === "available" && <span className="tool-actions"><CopyButton localFeedback text={rows.map(row => row.text).join("\n")} label={patch.truncated ? "Copy partial patch" : "Copy patch"} /></span>}
    </header>
    {patch.state === "unavailable" ? <FeedbackMessage variant="warning" className="activity-note">Patch unavailable: {patchReason[patch.reason]}</FeedbackMessage> : <>
      {patch.truncated && <FeedbackMessage variant="warning" className="activity-note">Partial patch: {patch.omittedRows !== null && patch.omittedRows > 0 ? `${patch.omittedRows} ${patch.omittedRows === 1 ? "row" : "rows"} omitted.` : "not all rows are shown."}</FeedbackMessage>}
      {!hideRows && (rows.length ? <CodeBlockContent className="patch-rows" role="region" aria-label={`Patch rows for ${file.path}`}>{rows.map((row, index) =>
        <span className={`patch-row patch-${row.kind}`} data-hunk-start={row.startsHunk || undefined} key={index}>{row.text}{index < rows.length - 1 ? "\n" : ""}</span>)}</CodeBlockContent> :
        <EmptyState size="compact" description={file.change === "unchanged" ? "No change." : "No patch rows to display."} />)}
    </>}
  </section>;
}

function OperationPatch({ patch, hideRows }: { patch?: ChatOperationProjection; hideRows: boolean }) {
  const changes = patch?.changes;
  if (!changes || changes.state === "unavailable") return <FeedbackMessage variant="warning" className="activity-note">Operation patch unavailable.{changes && ` ${patchReason[changes.reason]}`}</FeedbackMessage>;
  return <section className="operation-patch" aria-label="Operation patch">
    <h4>Operation patch</h4>
    {changes.omittedFiles > 0 && <FeedbackMessage variant="warning" className="activity-note">{changes.omittedFiles} {changes.omittedFiles === 1 ? "file omitted" : "files omitted"} from this operation patch.</FeedbackMessage>}
    {hideRows && <FeedbackMessage variant="default" className="activity-note">Patch rows hidden by your display preference.</FeedbackMessage>}
    {changes.files.length ? <FileTree files={changes.files} renderFile={file => <PatchFile file={file} hideRows={hideRows} />} /> : <EmptyState size="compact" description="No verified file entries to display." />}
  </section>;
}

export function ToolCard({ tool }: { tool: ToolActivity }) {
  const lifecycle = useStore(presentation.sessionLifecycle);
  return <OperationDisclosure key={`${lifecycle}:${tool.runId}:${tool.operationId ?? tool.id}`} tool={tool} />;
}

function OperationDisclosure({ tool }: { tool: ToolActivity }) {
  const appearance = useStore(customization);
  const [expansion, setExpansion] = useState<{ mode: string; open: boolean } | null>(null);
  const expanded = expansion?.mode === appearance.toolDisplay ? expansion.open : appearance.toolDisplay === "technical";
  const terminal = tool.operation === "EXECUTE", canMutate = terminal || tool.operation === "WRITE";
  const title = `${terminal ? "Terminal / execution output" : "Tool output"} · ${tool.toolName}`;
  const hideOutput = appearance.hideCodeDiffs && tool.operation === "WRITE" && tool.ok === true;
  const uncertain = tool.patch?.changes.state === "available" && tool.patch.changes.uncertainPaths;
  return <Tool tool={tool} expanded={expanded} onChange={open => setExpansion({ mode: appearance.toolDisplay, open })}
    warning={(tool.mutationWarning || uncertain) && <>
      {tool.mutationWarning && <p>{tool.mutationWarning}</p>}
      {uncertain && <p>Other paths may have changed. Only verified file entries are shown.</p>}
    </>}>
      {(tool.patch || (canMutate && (tool.phase === "completed" || tool.interrupted || tool.allowed === false))) && <OperationPatch patch={tool.patch} hideRows={appearance.hideCodeDiffs} />}
      {hideOutput ? <FeedbackMessage variant="default" className="activity-note">Write output hidden by your display preference.</FeedbackMessage> : terminal ? <Terminal tool={tool} label={title} /> : tool.output ? <CodeBlockContent className="tool-output" aria-label={title}>{tool.output}</CodeBlockContent> : <EmptyState size="compact" description="No output reported." />}
      {!terminal && tool.truncated && <FeedbackMessage variant="warning" className="activity-note">Output truncated: showing the last 16,000 characters received.</FeedbackMessage>}
      <div className="tool-actions">
        {!hideOutput && tool.output && <><CopyButton localFeedback text={tool.output} label="Copy output" />
          <Dialog>
            <DialogTrigger><Expand size="var(--icon-sm)" aria-hidden="true" />Full window</DialogTrigger>
            <DialogContent overlayClassName="terminal-viewer-overlay" layout="fullscreen" className="terminal-viewer">
              <header><DialogTitle>{title}</DialogTitle><DialogClose variant="ghost" size="icon" aria-label="Close output viewer"><X size="var(--icon-lg)" /></DialogClose></header>
              <DialogDescription>Read-only captured output. This is not an interactive terminal.{tool.truncated ? " Earlier output was truncated." : ""}</DialogDescription>
              <CodeBlockContent>{tool.output}</CodeBlockContent><CopyButton localFeedback text={tool.output} label="Copy output" />
            </DialogContent>
          </Dialog>
        </>}
        {canMutate && <WorkspaceChangesButton />}
      </div>
  </Tool>;
}

export function UsageMetadata() {
  const usage = useStore(presentation.usage);
  const run = useStore(presentation.run);
  return <Context key={run?.id} usage={usage} run={run} />;
}

export function ConversationActivity() {
  const run = useStore(presentation.run);
  return run?.truncated ? <FeedbackMessage variant="warning" className="activity-note">Earlier runtime events were truncated. This view may be incomplete.</FeedbackMessage> : null;
}

function jumpTo(id: string) {
  const target = document.getElementById(id);
  target?.scrollIntoView?.({ block: "center", behavior: "auto" }); target?.focus({ preventScroll: true });
}

export function ConversationOutline() {
  const messages = useStore(presentation.messages);
  const tools = useStore(presentation.tools);
  if (!messages.length && !tools.length) return null;
  return <Collapsible className="conversation-outline"><CollapsibleTrigger type="button">Conversation outline <span>{[
    messages.length && `${messages.length} message${messages.length === 1 ? "" : "s"}`,
    tools.length && `${tools.length} tool${tools.length === 1 ? "" : "s"}`,
  ].filter(Boolean).join(" · ")}</span></CollapsibleTrigger><CollapsibleContent>
    <nav aria-label="Conversation outline"><ol>{messages.map((message, index) => <li key={message.id}><Button variant="ghost" type="button" onClick={() => jumpTo(message.id)}>
      <span>{String(index + 1).padStart(2, "0")}</span>{" "}<span>{message.text.replace(/\s+/g, " ").slice(0, 90) || "Responding…"}</span>
    </Button></li>)}</ol><ChainOfThought tools={tools} jump={jumpTo} /></nav>
  </CollapsibleContent></Collapsible>;
}
