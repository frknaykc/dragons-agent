import { atom, map } from "nanostores";
import { flushSync } from "react-dom";
import type { DragEvent } from "react";

export type RowList = "files-list" | "git-list" | "git-worktrees-list" | "git-branches-list" |
  "sessions-list" | "profiles-list" | "tasks-list" | "mcp-list" | "skills-list" | "automation-list" | "memory-list" | "providers-list";
export type WorkspaceRow = {
  key: string;
  text: string;
  description?: string;
  badge?: string;
  title?: string;
  fileKind?: "directory" | "file";
  gitStatus?: string;
  profileName?: string;
  disabled?: boolean;
  activate?: () => void;
  dragStart?: (event: DragEvent<HTMLButtonElement>) => void;
  dragEnd?: () => void;
};
export type ViewOption = { value: string; label: string; disabled?: boolean };
type OptionField = "provider" | "reasoning" | "model";
type BoardColumn = { id: string; label: string; cards: { id: string; title: string; description: string }[] };
export type NoticeKind = "default" | "success" | "warning" | "destructive" | "loading" | "empty";
export type Notice = { text: string; kind: NoticeKind; action?: { label: string; activate: () => void } };
export const workspaceRows = map<Partial<Record<RowList, readonly WorkspaceRow[]>>>({});
export const workspaceOptions = map<Partial<Record<OptionField, readonly ViewOption[]>>>({});
export type FilePreview = { path: string; text?: string; image?: string };
export const workspacePreview = atom<FilePreview | null>(null);
export const workspaceDiff = atom("");
export const workspaceBoard = atom<BoardColumn[]>([]);
export const workspaceNotices = map<Record<string, Notice | undefined>>({});
export const providerActionsDisabled = atom(false);
export const slashSuggestions = atom<{ items: readonly ViewOption[]; select: (value: string) => void; dismiss: () => void } | null>(null);

export const workspaceView = {
  rows(list: RowList, rows: WorkspaceRow[] = []) { workspaceRows.setKey(list, rows); },
  options(field: OptionField, values: ViewOption[] = []) {
    // The controller selects an option and reads back its ID in the same event.
    if (field === "model") workspaceOptions.setKey(field, values);
    else flushSync(() => workspaceOptions.setKey(field, values));
  },
  preview(value: FilePreview | null = null) { workspacePreview.set(value); },
  diff(value = "") { workspaceDiff.set(value); },
  board(columns: BoardColumn[] = []) { workspaceBoard.set(columns); },
  notice(id: string, kind: NoticeKind, text: string, action?: Notice["action"]) {
    workspaceNotices.setKey(id, { kind, text, action });
  },
  disableProviders(disabled: boolean) { providerActionsDisabled.set(disabled); },
  suggestions(value: typeof slashSuggestions.value) { slashSuggestions.set(value); },
};
