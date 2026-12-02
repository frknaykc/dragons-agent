import type { ReactNode } from "react";
import { Trace, TraceCollapsible, TraceCollapsibleContent, TraceCollapsibleTrigger, TraceLine, TraceTitle } from "../ui/trace.js";
import { Item } from "../ui/item.js";
import { Badge } from "../ui/badge.js";
import { CodeBlockContent } from "../ui/code-block.js";
import { DetailHint } from "./detail-hint.js";

/** Presentation-only DTOs; none is a raw runtime or provider event. There is no production producer today. */
const exact = (x: unknown, keys: string[]) => !!x && typeof x === "object" && !Array.isArray(x)
  && Object.keys(x).length === keys.length && keys.every(k => Object.hasOwn(x, k));
const display = (v: unknown, max: number): v is string => typeof v === "string" && v.length > 0 && v.length <= max && !!v.trim() && !/[\p{C}\p{Zl}\p{Zp}]/u.test(v);
const id = (v: unknown): v is string => typeof v === "string" && /^[\w-]{1,128}$/.test(v);
const belongs = (owner: unknown, expected: string) => id(owner) && owner === expected;
const number = (v: number, max: number) => Number.isSafeInteger(v) && v > 0 && v <= max;
function Disclosure({ title, children }: { title: string; children: ReactNode }) {
  return <Trace><TraceCollapsible><TraceCollapsibleTrigger><TraceLine><TraceTitle>{title}</TraceTitle></TraceLine></TraceCollapsibleTrigger>
    <TraceCollapsibleContent>{children}</TraceCollapsibleContent></TraceCollapsible></Trace>;
}

type PublishedSummary = { kind: "published-summary"; messageId: string; summary: string };
export function Reasoning({ messageId, value }: { messageId: string; value?: PublishedSummary }) {
  if (!value || !exact(value, ["kind", "messageId", "summary"]) || value.kind !== "published-summary" || !belongs(value.messageId, messageId) || !display(value.summary, 1200)) return null;
  return <Disclosure title="Published reasoning summary"><p>{value.summary}</p></Disclosure>;
}

export type SourceRecord = { id: string; messageId: string; title: string; url: string };
function source(s: SourceRecord, messageId: string) {
  if (!exact(s, ["id", "messageId", "title", "url"]) || !id(s.id) || !belongs(s.messageId, messageId) || !display(s.title, 160) || !display(s.url, 1024)
    || !/^https:\/\/[a-z0-9.-]+(?:[/?#]|$)/i.test(s.url) || /[\s\\]/u.test(s.url)) return null;
  try {
    const url = new URL(s.url);
    if (url.protocol !== "https:" || !url.hostname || url.username || url.password || url.port) return null;
    return { id: s.id, title: s.title, hostname: url.hostname, canonical: url.href };
  } catch { return null; }
}
function safeSources(records: readonly SourceRecord[] | undefined, messageId: string) {
  if (!Array.isArray(records) || records.length > 24) return [];
  const found = new Map<string, NonNullable<ReturnType<typeof source>>>(), ambiguous = new Set<string>();
  for (const raw of records) {
    const item = source(raw, messageId);
    if (!item) continue;
    const prior = found.get(item.id);
    if (prior && (prior.title !== item.title || prior.canonical !== item.canonical)) ambiguous.add(item.id);
    else found.set(item.id, item);
  }
  return [...found.values()].filter(s => !ambiguous.has(s.id));
}
export function Sources({ messageId, records }: { messageId: string; records?: readonly SourceRecord[] }) {
  const sources = safeSources(records, messageId);
  return sources.length ? <Disclosure title={`Sources (${sources.length})`}><ol>{sources.map(s => <li key={s.id}>{s.title} · <bdi>{s.hostname}</bdi></li>)}</ol></Disclosure> : null;
}

type Citation = { kind: "plain-text-range"; messageId: string; sourceId: string; start: number; end: number; quote: string };
/** Called only for a structured plain-text run, never parsed out of markdown, code or a URL draft. Offsets are UTF-16. */
export function InlineCitation({ text, messageId, records, citation }: { text: string; messageId: string; records?: readonly SourceRecord[]; citation?: Citation }) {
  const c = citation;
  if (!c || !exact(c, ["kind", "messageId", "sourceId", "start", "end", "quote"]) || c.kind !== "plain-text-range" || !belongs(c.messageId, messageId)
    || text.length > 32000 || !Number.isSafeInteger(c.start) || c.start < 0 || !number(c.end, text.length) || c.end <= c.start
    || !display(c.quote, 256) || text.slice(c.start, c.end) !== c.quote) return <>{text}</>;
  const record = safeSources(records, messageId).find(s => s.id === c.sourceId);
  if (!record) return <>{text}</>;
  return <>{text.slice(0, c.end)}<DetailHint label={`Source: ${record.title}`}>{record.title} · <bdi>{record.hostname}</bdi></DetailHint>{text.slice(c.end)}</>;
}

type Frames = { kind: "public-error-frames"; operationId: string; frames: readonly { label: string; line: number }[] };
export function StackTrace({ operationId, failed, value }: { operationId: string; failed: boolean; value?: Frames }) {
  if (!failed || !value || !exact(value, ["kind", "operationId", "frames"]) || value.kind !== "public-error-frames" || !belongs(value.operationId, operationId)
    || !Array.isArray(value.frames) || !number(value.frames.length, 24) || !value.frames.every(f => exact(f, ["label", "line"]) && display(f.label, 100) && number(f.line, 1000000))) return null;
  return <Disclosure title={`Error frames (${value.frames.length})`}><CodeBlockContent>{value.frames.map(f => `${f.label} · line ${f.line}`).join("\n")}</CodeBlockContent></Disclosure>;
}

type ChildRun = { kind: "child-run"; parentId: string; childId: string; name: string; events: readonly { phase: "started" | "completed" | "failed"; label: string }[] };
export function Subagent({ parentId, value }: { parentId: string; value?: ChildRun }) {
  if (!value || !exact(value, ["kind", "parentId", "childId", "name", "events"]) || value.kind !== "child-run" || !belongs(value.parentId, parentId)
    || !id(value.childId) || value.childId === parentId || !display(value.name, 100) || !Array.isArray(value.events) || !number(value.events.length, 32)
    || !value.events.every(e => exact(e, ["phase", "label"]) && ["started", "completed", "failed"].includes(e.phase) && display(e.label, 160))) return null;
  return <Disclosure title={`Child run: ${value.name}`}><ol>{value.events.map((e, i) => <Item asChild key={i}><li><Badge variant={e.phase === "failed" ? "destructive" : "secondary"}>{e.phase}</Badge> · {e.label}</li></Item>)}</ol></Disclosure>;
}

type Suite = { kind: "test-suite"; operationId: string; name: string; cases: readonly { name: string; status: "passed" | "failed" | "skipped"; failure?: string }[] };
export function TestResults({ operationId, value }: { operationId: string; value?: Suite }) {
  if (!value || !exact(value, ["kind", "operationId", "name", "cases"]) || value.kind !== "test-suite" || !belongs(value.operationId, operationId)
    || !display(value.name, 100) || !Array.isArray(value.cases) || !number(value.cases.length, 64) || !value.cases.every(c =>
      exact(c, c?.failure === undefined ? ["name", "status"] : ["name", "status", "failure"]) && display(c.name, 160) && ["passed", "failed", "skipped"].includes(c.status)
      && (c.failure === undefined || (c.status === "failed" && display(c.failure, 500))))) return null;
  return <Disclosure title={`Test suite: ${value.name}`}><ol>{value.cases.map((c, i) => <Item asChild key={i}><li>{c.name} · <Badge variant={c.status === "failed" ? "destructive" : "secondary"}>{c.status}</Badge>{c.failure && <CodeBlockContent>{c.failure}</CodeBlockContent>}</li></Item>)}</ol></Disclosure>;
}
