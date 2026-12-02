import { Card } from "../ui/card.js";
import { EmptyState } from "../ui/empty.js";
import { FeedbackMessage } from "../ui/alert.js";
import type { ComponentProps, ReactNode } from "react";
import { ChevronRight } from "lucide-react";
import type { ToolActivity, ReportedUsage, RunActivity } from "../../presentation.js";
import type { ChatOperationFile } from "../../../../src/chat-presentation-contracts.js";
import { Trace, TraceLine, TraceTitle, TraceIcon } from "../ui/trace.js";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "../ui/collapsible.js";
import { Badge } from "../ui/badge.js";
import { Button } from "../ui/button.js";
import { CodeBlockContent } from "../ui/code-block.js";
import { DetailHint } from "./detail-hint.js";

function toolStatus(tool: ToolActivity): { label: string; variant: NonNullable<ComponentProps<typeof Badge>["variant"]> } {
  if (tool.allowed === false || tool.patch?.completion === "denied") return { label: "Denied", variant: "warning" };
  if (tool.patch?.completion === "partial") return { label: "Partially completed", variant: "warning" };
  if (tool.patch?.completion === "cancelled") return { label: "Cancelled", variant: "secondary" };
  if (tool.phase === "completed") {
    if (tool.ok === true) return { label: "Completed", variant: "success" };
    if (tool.ok === false) return { label: "Failed", variant: "destructive" };
    return { label: "Finished", variant: "secondary" };
  }
  if (tool.interrupted) return { label: "Interrupted", variant: "warning" };
  if (tool.phase === "authorization_requested") return { label: "Awaiting approval", variant: "warning" };
  if (tool.phase === "authorization_completed") return tool.allowed === true ? { label: "Authorized", variant: "success" } : { label: "Approval resolved", variant: "secondary" };
  return { label: "Running", variant: "secondary" };
}

export function Tool({ tool, expanded, onChange, warning, children }: {
  tool: ToolActivity; expanded: boolean; onChange: (open: boolean) => void; warning?: ReactNode; children: ReactNode;
}) {
  const state = toolStatus(tool);
  return <Collapsible asChild open={expanded} onOpenChange={onChange}>
    <Card asChild><article className="conversation-tool" id={tool.id} tabIndex={-1} data-state={state.label.toLowerCase()}>
      <CollapsibleTrigger asChild aria-controls={`${tool.id}-body`}><Button variant="ghost" className="tool-summary" type="button" aria-describedby={warning ? `${tool.id}-warnings` : undefined}>
        <TraceIcon><ChevronRight className="tool-chevron" size="var(--icon-sm)" /></TraceIcon><TraceTitle><strong>{tool.toolName}</strong></TraceTitle>{" "}
        <span className="tool-operation">{tool.operation ?? "Tool"}</span>{" "}<Badge variant={state.variant} className="tool-state">{state.label}</Badge>
      </Button></CollapsibleTrigger>
      {warning && <FeedbackMessage variant="warning" className="mutation-warning" id={`${tool.id}-warnings`}>{warning}</FeedbackMessage>}
      <CollapsibleContent forceMount id={`${tool.id}-body`} hidden={!expanded} className="tool-body">{expanded && children}</CollapsibleContent>
    </article></Card>
  </Collapsible>;
}

export function ChainOfThought({ tools, jump }: { tools: readonly ToolActivity[]; jump: (id: string) => void }) {
  if (!tools.length) return null;
  return <Trace><h4>Tool timeline</h4><ol>{tools.map(tool => {
    const state = toolStatus(tool);
    return <li key={tool.id}><Button variant="ghost" type="button" onClick={() => jump(tool.id)}>
    <TraceLine><TraceTitle>{tool.toolName}</TraceTitle>{" "}<Badge variant={state.variant}>{state.label}</Badge></TraceLine></Button></li>;
  })}</ol></Trace>;
}

export function Terminal({ tool, label }: { tool: ToolActivity; label: string }) {
  if (tool.operation !== "EXECUTE") return null;
  return <>{tool.output ? <CodeBlockContent className="tool-output" aria-label={label}>{tool.output}</CodeBlockContent> : <EmptyState size="compact" description="No output reported." />}
    {tool.truncated && <FeedbackMessage variant="warning" className="activity-note">Output truncated: showing the last 16,000 characters received.</FeedbackMessage>}</>;
}

type Folder = { folders: Map<string, Folder>; files: ChatOperationFile[] };
const folder = (): Folder => ({ folders: new Map(), files: [] });
export function FileTree({ files, renderFile }: { files: readonly ChatOperationFile[]; renderFile: (file: ChatOperationFile) => ReactNode }) {
  const root = folder();
  for (const file of files) {
    let parent = root;
    for (const segment of file.path.split("/").slice(0, -1)) {
      if (!parent.folders.has(segment)) parent.folders.set(segment, folder());
      parent = parent.folders.get(segment)!;
    }
    parent.files.push(file);
  }
  function entries(node: Folder): ReactNode {
    return <>{Array.from(node.folders, ([name, child]) => <Collapsible defaultOpen key={`dir:${name}`}>
      <CollapsibleTrigger asChild><Button variant="ghost" type="button" aria-label={`Folder ${name}`}><ChevronRight size="var(--icon-sm)" aria-hidden="true" /><span>{name}/</span></Button></CollapsibleTrigger>
      <CollapsibleContent>{entries(child)}</CollapsibleContent></Collapsible>)}
      {node.files.map(file => <Collapsible defaultOpen key={file.path}>
        <CollapsibleTrigger asChild><Button variant="ghost" type="button" aria-label={`Patch details for ${file.path}`}><ChevronRight size="var(--icon-sm)" aria-hidden="true" /><span>{file.path.split("/").at(-1)}</span></Button></CollapsibleTrigger>
        <CollapsibleContent>{renderFile(file)}</CollapsibleContent></Collapsible>)}
    </>;
  }
  return files.length ? <div className="patch-file-tree" aria-label="Verified operation paths">{entries(root)}</div> : null;
}

export function Context({ run, usage }: { run: RunActivity | null; usage: ReportedUsage | null }) {
  if (!run) return null;
  const labels = ([['Input', usage?.inputTokens], ['Output', usage?.outputTokens], ['Total', usage?.totalTokens]] as const)
    .filter((entry): entry is [typeof entry[0], number] => entry[1] !== undefined);
  return <DetailHint className="conversation-usage" label={labels.length ? <>{labels.map(([label, count]) => <span key={label}>{label} {count.toLocaleString('en-US')}</span>)}<span>tokens · latest run</span></>
    : run.state === "running" ? "Usage pending" : "Usage not reported"}>
    Latest run only. Counts come from the provider, not a session total. Context capacity and cost are not reported.
  </DetailHint>;
}
