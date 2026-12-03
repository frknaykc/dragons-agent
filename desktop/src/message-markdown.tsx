import type { ReactNode } from "react";

// This is a display grammar, not CommonMark: flat lists, paired emphasis and
// single-backtick spans. No HTML/URL interpretation or recursive backtracking.
const listMarker = /^ {0,3}(?:([-+*])|(\d{1,9})\.)[ \t]+/;
const fence = /^ {0,3}```([^`\r\n]*)\r?$/;
const closeFence = /^ {0,3}```[ \t]*\r?$/;
const blank = /^\s*$/;
const heading = /^ {0,3}(#{1,6})[ \t]+(.+)$/;

type Budget = { left: number };
type Frame = { marker: string; at: number; nodes: ReactNode[] };

function inline(text: string, budget: Budget): ReactNode {
  const root: Frame = { marker: "", at: 0, nodes: [] };
  const stack = [root];
  let cursor = 0;
  for (const { 0: marker, index: at } of text.matchAll(/`+|\*+|_+/g)) {
    const top = stack[stack.length - 1]!;
    const end = at + marker.length;
    if (marker.length > 2 || marker === "``" || (top.marker === "`" && marker !== "`")) continue;
    const before = text[at - 1] ?? "";
    const after = text[end] ?? "";
    if (marker !== "`" && marker.startsWith("_") && /[\p{L}\p{N}]/u.test(before) && /[\p{L}\p{N}]/u.test(after)) continue;
    if (marker === top.marker && (marker === "`" || /\S/.test(before))) {
      top.nodes.push(text.slice(cursor, at));
      stack.pop();
      const Tag = marker === "`" ? "code" : marker.length === 2 ? "strong" : "em";
      stack[stack.length - 1]!.nodes.push(<Tag key={top.at}>{top.nodes}</Tag>);
    } else if ((marker === "`" || /\S/.test(after)) && !stack.some((frame) => frame.marker === marker)) {
      if (budget.left === 0) break;
      budget.left--;
      top.nodes.push(text.slice(cursor, at));
      stack.push({ marker, at, nodes: [] });
    } else continue;
    cursor = end;
  }
  // No closing delimiter yet: show its exact source, even mid-stream.
  root.nodes.push(text.slice(stack[1]?.at ?? cursor));
  return root.nodes;
}

/** Bound formatting independently of text retention: on exhaustion the entire
 * remaining accepted suffix is still visible as inert, selectable source. */
export function renderMessageMarkdown(text: string, renderFence: (line: number, language: string, code: string) => ReactNode): ReactNode {
  const lines = text.slice(-32000).split("\n");
  const blocks: ReactNode[] = [];
  const budget = { left: 256 };
  let line = 0;
  while (line < lines.length) {
    const start = line;
    const current = lines[line]!;
    if (budget.left === 0) { blocks.push(<p key={start}>{lines.slice(line).join("\n")}</p>); break; }
    if (blank.test(current)) { line++; continue; }
    budget.left--;
    const opening = fence.exec(current);
    if (opening) {
      line++;
      while (line < lines.length && !closeFence.test(lines[line]!)) line++;
      if (line === lines.length) { blocks.push(<p key={start}>{lines.slice(start).join("\n")}</p>); break; }
      const code = lines.slice(start + 1, line).join("\n").replace(/\r$/, "");
      blocks.push(renderFence(start, opening[1]!.trim().slice(0, 32) || "text", code));
      line++;
      continue;
    }
    const title = heading.exec(current);
    if (title) {
      const Tag = (["h2", "h3", "h4", "h5", "h6", "h6"] as const)[title[1]!.length - 1]!;
      blocks.push(<Tag key={start}>{inline(title[2]!, budget)}</Tag>);
      line++;
      continue;
    }
    const firstItem = listMarker.exec(current);
    if (firstItem) {
      const ordered = firstItem[2] !== undefined;
      const items: ReactNode[] = [];
      let item: RegExpExecArray | null = firstItem;
      while (item && (item[2] !== undefined) === ordered) {
        if (line !== start) {
          if (budget.left === 0) break;
          budget.left--;
        }
        items.push(<li key={line}>{inline(lines[line]!.slice(item[0].length), budget)}</li>);
        line++;
        item = line < lines.length ? listMarker.exec(lines[line]!) : null;
      }
      blocks.push(ordered ? <ol key={start} start={Number(firstItem[2])}>{items}</ol> : <ul key={start}>{items}</ul>);
      continue;
    }
    line++;
    while (line < lines.length && !blank.test(lines[line]!) && !fence.test(lines[line]!) && !listMarker.test(lines[line]!) && !heading.test(lines[line]!)) line++;
    blocks.push(<p key={start}>{inline(lines.slice(start, line).join("\n"), budget)}</p>);
  }
  return blocks;
}
