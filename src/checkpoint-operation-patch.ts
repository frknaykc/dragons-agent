import { randomUUID } from "node:crypto";
import { redactStoredText } from "./runtime-redaction.js";
import { CHAT_OPERATION_MAX_FILES, CHAT_OPERATION_MAX_ROWS, CHAT_OPERATION_MAX_TEXT_CHARS,
  type ChatDiffRow, type ChatOperationFile, type ChatOperationProjection } from "./chat-presentation-contracts.js";

export type OperationChanges = ChatOperationProjection["changes"];
type Entry = { path: string; before: { bytes: Buffer | null }; after: { bytes: Buffer | null } };
// Independent input AND algorithm-work budgets, aggregate over the operation.
// Interned lines make each LCS comparison constant-sized; no quadratic string comparisons.
const MAX_INPUT_BYTES = 65_536;
const MAX_LINES = 1024;
const MAX_CELLS = 262_144;
// Leave room for all W1 correlation/completion fields inside its 8 KiB envelope.
const MAX_CHANGES_BYTES = 7600;
const unsafeLine = /[\u0000-\u0008\u000a-\u001f\u007f-\u009f\uD800-\uDFFF\u202a-\u202e\u2066-\u2069]/u;
export function binaryImage(bytes: Buffer | null): boolean {
  return bytes !== null && (bytes.includes(0) || !Buffer.from(bytes.toString("utf8")).equals(bytes));
}
function safePath(path: string): boolean {
  // Reject rather than clip/rename a path into another file's identity. Redact the
  // complete label first; no credential-bearing suffix is lost before inspection.
  return redactStoredText(path) === path && path.length > 0 && path.length <= 512 && !/[\p{C}:\\]/u.test(path)
    && !path.split("/").some(part => !part || part === "." || part === "..");
}

/** Called exactly at mutation completion over verified images only. No IO, Git,
 * tool-output parsing, persistence, or recovery authority in this projection. */
export function projectCheckpointOperation(entries: readonly Entry[], uncertainPaths: boolean,
  sensitive: (path: string, bytes: Buffer | null) => boolean): OperationChanges {
  const changes: Extract<OperationChanges, { state: "available" }> = {
    state: "available", receiptId: randomUUID(), files: [], omittedFiles: 0, uncertainPaths,
  };
  const selected: Entry[] = [];
  for (const entry of entries) {
    if (selected.length >= CHAT_OPERATION_MAX_FILES || !safePath(entry.path)) { changes.omittedFiles++; continue; }
    selected.push(entry);
    const before = entry.before.bytes; const after = entry.after.bytes;
    changes.files.push({ path: entry.path, change: before === null ? "added" : after === null ? "deleted" : before.equals(after) ? "unchanged" : "modified",
      patch: { state: "unavailable", reason: "unavailable" } });
  }
  let inputLeft = MAX_INPUT_BYTES; let cellsLeft = MAX_CELLS;
  let rowsLeft = CHAT_OPERATION_MAX_ROWS; let charsLeft = CHAT_OPERATION_MAX_TEXT_CHARS;
  for (let index = 0; index < selected.length; index++) {
    const entry = selected[index]!; const file = changes.files[index]!;
    const before = entry.before.bytes; const after = entry.after.bytes;
    const size = (before?.length ?? 0) + (after?.length ?? 0);
    if (size > inputLeft) { file.patch = { state: "unavailable", reason: "oversized" }; continue; }
    inputLeft -= size;
    if (binaryImage(before) || binaryImage(after)) { file.patch = { state: "unavailable", reason: "binary" }; continue; }
    // Whole admitted documents, not slices or rows. Refuse changed/redacted text:
    // comparing placeholders would invent a patch and possibly incorrect totals.
    const a = before?.toString("utf8") ?? ""; const b = after?.toString("utf8") ?? "";
    const redactedA = redactStoredText(a); const redactedB = redactStoredText(b);
    if (sensitive(entry.path, before) || sensitive(entry.path, after) || redactedA !== a || redactedB !== b) {
      file.patch = { state: "unavailable", reason: "sensitive" }; continue;
    }
    const oldLines = a.match(/[^\n]*\n|[^\n]+$/g) ?? []; const newLines = b.match(/[^\n]*\n|[^\n]+$/g) ?? [];
    const cells = (oldLines.length + 1) * (newLines.length + 1);
    if (oldLines.length > MAX_LINES || newLines.length > MAX_LINES || cells > cellsLeft) {
      file.patch = { state: "unavailable", reason: "oversized" }; continue;
    }
    cellsLeft -= cells;
    const text = (line: string) => line.replace(/\r?\n$/, "");
    if (oldLines.some(line => unsafeLine.test(text(line))) || newLines.some(line => unsafeLine.test(text(line)))) {
      file.patch = { state: "unavailable", reason: "unavailable" }; continue;
    }
    const tokens = new Map<string, number>();
    const intern = (line: string) => { let id = tokens.get(line); if (id === undefined) { id = tokens.size; tokens.set(line, id); } return id; };
    const oldIds = oldLines.map(intern); const newIds = newLines.map(intern);
    const width = newIds.length + 1; const table = new Uint16Array(cells);
    for (let i = oldIds.length - 1; i >= 0; i--) for (let j = newIds.length - 1; j >= 0; j--) {
      table[i * width + j] = oldIds[i] === newIds[j] ? 1 + table[(i + 1) * width + j + 1]!
        : Math.max(table[(i + 1) * width + j]!, table[i * width + j + 1]!);
    }
    const all: ChatDiffRow[] = []; let i = 0; let j = 0; let added = 0; let deleted = 0;
    while (i < oldIds.length || j < newIds.length) {
      if (i < oldIds.length && j < newIds.length && oldIds[i] === newIds[j]) {
        all.push({ kind: "context", text: text(oldLines[i++]!) }); j++;
      } else if (i < oldIds.length && (j === newIds.length || table[(i + 1) * width + j]! >= table[i * width + j + 1]!)) {
        all.push({ kind: "deleted", text: text(oldLines[i++]!) }); deleted++;
      } else { all.push({ kind: "added", text: text(newLines[j++]!) }); added++; }
    }
    const patch: Extract<ChatOperationFile["patch"], { state: "available" }> = {
      state: "available", hunks: [{ oldStart: oldLines.length ? 1 : 0, newStart: newLines.length ? 1 : 0, rows: [] }],
      truncated: true, omittedRows: all.length, counts: { scope: "complete", added, deleted },
    };
    file.patch = patch;
    // Only complete public lines are admitted. Copy cannot mistake a clipped
    // prefix for an original source line. Counts refer to the complete bounded LCS.
    for (const row of all) {
      if (!rowsLeft || row.text.length > charsLeft) break;
      patch.hunks[0]!.rows.push(row);
      if (Buffer.byteLength(JSON.stringify(changes)) > MAX_CHANGES_BYTES) { patch.hunks[0]!.rows.pop(); break; }
      rowsLeft--; charsLeft -= row.text.length;
    }
    patch.omittedRows = all.length - patch.hunks[0]!.rows.length;
    patch.truncated = patch.omittedRows > 0;
  }
  // Header growth (many maximal labels) must never break the envelope either.
  while (Buffer.byteLength(JSON.stringify(changes)) > MAX_CHANGES_BYTES && changes.files.length) {
    changes.files.pop(); changes.omittedFiles++;
  }
  return changes;
}
