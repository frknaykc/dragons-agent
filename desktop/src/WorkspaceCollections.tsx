import { useStore } from "@nanostores/react";
import { File, FileDiff, Folder } from "lucide-react";
import type { ComponentProps } from "react";
import { Button } from "./components/ui/button.js";
import { Item, ItemDescription } from "./components/ui/item.js";
import { Card, CardHeader, CardTitle, CardContent } from "./components/ui/card.js";
import { FeedbackMessage } from "./components/ui/alert.js";
import { Badge } from "./components/ui/badge.js";
import { EmptyState } from "./components/ui/empty.js";
import { LoadingStatus } from "./components/ui/spinner.js";
import { NativeSelectOption } from "./components/ui/native-select.js";
import { providerActionsDisabled, workspaceBoard, workspaceNotices, workspaceOptions, workspaceRows, type NoticeKind, type RowList, type WorkspaceRow } from "./workspace-view.js";

export function WorkspaceOptions({ field }: { field: "provider" | "reasoning" }) {
  const values = useStore(workspaceOptions, { keys: [field] })[field];
  if (field === "provider" && !values) return <NativeSelectOption value="">Host default</NativeSelectOption>;
  return values?.map(option => <NativeSelectOption key={option.value} value={option.value} disabled={option.disabled}>{option.label}</NativeSelectOption>);
}

export function WorkspaceRows({ name, filtered, selectedPath, onSelect }: { name: RowList; filtered?: readonly WorkspaceRow[]; selectedPath?: string; onSelect?: () => void }) {
  const all = useStore(workspaceRows, { keys: [name] })[name];
  const locked = useStore(providerActionsDisabled);
  return (filtered ?? all)?.map(row => <Item role="listitem" key={row.key}>
    {row.activate || row.disabled ? <Button type="button" variant="ghost" size="sm" className={row.fileKind ? "file-entry" : undefined}
      data-file-name={row.fileKind ? row.text : undefined} data-file-kind={row.fileKind} title={row.title}
      data-git-status={row.gitStatus} data-profile-name={row.profileName}
      disabled={row.disabled || (name === "providers-list" && locked)} draggable={row.dragStart ? true : undefined}
      aria-current={row.fileKind === "file" && row.title === selectedPath ? true : undefined}
      onClick={() => { if (row.fileKind === "file") onSelect?.(); row.activate?.(); }} onDragStart={row.dragStart} onDragEnd={row.dragEnd}>
      {row.fileKind === "file" && <File size="var(--icon-sm)" aria-hidden="true" />}
      {row.fileKind === "directory" && <Folder size="var(--icon-sm)" aria-hidden="true" />}
      {row.gitStatus && <FileDiff size="var(--icon-sm)" aria-hidden="true" />}
      <span className="min-w-0">{row.text}</span>{row.fileKind && <Badge className="ml-auto shrink-0" variant="secondary" aria-hidden="true">{row.fileKind}</Badge>}
      {row.badge && <Badge variant="secondary">{row.badge}</Badge>}
    </Button> : <ItemDescription>{row.text}{row.badge && <> · <Badge variant="secondary">{row.badge}</Badge></>}{row.description && <> · {row.description}</>}</ItemDescription>}
    {row.description && (row.activate || row.disabled) && <ItemDescription>{row.description}</ItemDescription>}
  </Item>);
}

export function KanbanColumns() {
  const columns = useStore(workspaceBoard);
  return columns.map(column => <Card asChild size="sm" key={column.id}><section>
    <CardHeader><CardTitle asChild><h3>{column.label} · <Badge variant="secondary">{column.cards.length}</Badge></h3></CardTitle></CardHeader><CardContent>
    {column.cards.map(card => <Card key={card.id} size="sm" className="kanban-card">
      <CardHeader><CardTitle>{card.title}</CardTitle></CardHeader><CardContent>{card.description}</CardContent>
    </Card>)}
  </CardContent></section></Card>);
}

export function WorkspaceNotice({ id, initial = "", initialKind = "default", className }: {
  id: string; initial?: string; initialKind?: NoticeKind; className?: ComponentProps<"div">["className"];
}) {
  const current = useStore(workspaceNotices, { keys: [id] })[id];
  const text = current?.text ?? initial;
  const kind = current?.kind ?? initialKind;
  return <div id={id} className={className} hidden={!text}>
    {text && (kind === "loading" ? <LoadingStatus>{text}</LoadingStatus>
      : kind === "empty" ? <EmptyState description={text} size="compact" announce />
      : <FeedbackMessage variant={kind}>{text}
        {current?.action && <Button type="button" variant="outline" onClick={current.action.activate}>{current.action.label}</Button>}
      </FeedbackMessage>)}
  </div>;
}
