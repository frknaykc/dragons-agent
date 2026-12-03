import { Label } from "./components/ui/label.js";
import { WorkspaceRows, WorkspaceNotice } from "./WorkspaceCollections.js";
import { CodeBlockContent } from "./components/ui/code-block.js";
import { Badge } from "./components/ui/badge.js";
import { workspaceRows, workspaceNotices, workspacePreview, workspaceDiff } from "./workspace-view.js";
import { ToggleGroup, ToggleGroupItem } from "./components/ui/toggle-group.js";
import { TabsContent } from "./components/ui/tabs.js";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "./components/ui/collapsible.js";
import { FeedbackMessage } from "./components/ui/alert.js";
import { EmptyState } from "./components/ui/empty.js";
import { memo, useEffect, useState } from "react";
import { useStore } from "@nanostores/react";
import { ArrowUp, FileText, GitCompareArrows, Plus, RefreshCw, Search } from "lucide-react";
import { Button } from "./components/ui/button.js";
import { InputGroup, InputGroupInput } from "./components/ui/input-group.js";
import { Textarea } from "./components/ui/textarea.js";
import { presentation } from "./presentation.js";

const categories = ["All", "Code", "Docs", "Images", "Other"] as const;
type Category = typeof categories[number];
function category(name: string): Category {
  if (/\.(png|jpe?g|gif|webp|svg|ico)$/i.test(name)) return "Images";
  if (/\.(md|txt|pdf|csv|rtf|docx?|xlsx?)$/i.test(name)) return "Docs";
  if (/\.(tsx?|jsx?|mjs|cjs|json|py|rs|go|c|h|cpp|css|html|sh|ya?ml|toml|sql|swift)$/i.test(name) || /^(Dockerfile|Makefile)$/i.test(name)) return "Code";
  return "Other";
}

function PreviewTabs({ value, onChange, info = false }: { value: string; onChange: (tab: string) => void; info?: boolean }) {
  return <ToggleGroup type="single" value={value} onValueChange={next => { if (next) onChange(next); }} className="inspector-preview-tabs" aria-label="Preview format">
    {(info ? ["Preview", "Raw", "Info"] : ["Preview", "Raw"]).map((tab) => <ToggleGroupItem value={tab} key={tab}>{tab}</ToggleGroupItem>)}
  </ToggleGroup>;
}

/** Deliberately tiny inert Markdown view: no HTML, URLs, remote images or rich embeds. */
export function SafeFilePreview({ text, markdown = false }: { text: string; markdown?: boolean }) {
  return <div className="inspector-text-preview">{text.split("\n").map((line, index) => {
    const heading = markdown ? /^(#{1,3})\s+(.+)$/.exec(line) : null;
    return heading ? <strong className="preview-text-heading" key={index}>{heading[2]}</strong> : <div key={index}>{line || "\u00a0"}</div>;
  })}</div>;
}

const FileActions = memo(function FileActions() {
  return <><div className="inspector-preview-actions"><Button variant="outline" type="button" id="context-file" disabled>Use as context</Button></div>
    <Collapsible className="file-context-help"><CollapsibleTrigger type="button">Context limits and privacy</CollapsibleTrigger><CollapsibleContent><p className="setup-help">Text up to 16 KiB or PNG/JPEG up to 256 KiB. Use as context adds a reference to the draft; only Send shares rechecked content with the model provider. Workspace files only; no external opener or upload.</p></CollapsibleContent></Collapsible></>;
});

export const FilesInspector = memo(function FilesInspector() {
  const activity = useStore(presentation.activity);
  const session = useStore(presentation.currentSession);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<Category>("All");
  const files = useStore(workspaceRows, { keys: ["files-list"] })["files-list"] ?? [];
  const counts: Record<Category, number> = { All: files.length, Code: 0, Docs: 0, Images: 0, Other: 0 };
  for (const row of files) if (row.fileKind === "file") counts[category(row.text)]++;
  const filtered = files.filter(row => !activity.stopped && (filter === "All" || (row.fileKind === "file" && category(row.text) === filter))
    && row.text.toLowerCase().includes(query.toLowerCase()));
  const [mode, setMode] = useState("Preview");
  const preview = useStore(workspacePreview);
  const { text = "", path: selected = "", image } = preview ?? {};
  const info = useStore(workspaceNotices, { keys: ["preview-status"] })["preview-status"]?.text ?? "";
  useEffect(() => { setQuery(""); setFilter("All"); setMode("Preview"); }, [session, activity.stopped]);
  const pane = useStore(presentation.pane);
  return <TabsContent forceMount value="files" asChild><section id="files-pane" aria-labelledby="right-tab-files" hidden={pane !== "files"} aria-label="Workspace files" className="inspector-files">
    <div className="inspector-search-row"><InputGroup asChild><Label className="inspector-file-search"><Search size="var(--icon-sm)" aria-hidden="true" /><InputGroupInput type="search" aria-label="Search files" placeholder="Search files…" maxLength={256} value={query} disabled={activity.stopped} onChange={(event) => setQuery(event.target.value)} /></Label></InputGroup>
      <Button variant="ghost" size="icon" type="button" id="files-pick" className="icon-button" aria-label="Choose workspace file" title="Choose workspace file"><Plus size="var(--icon-md)" aria-hidden="true" /></Button>
      <Button variant="ghost" size="icon" type="button" id="files-refresh" className="icon-button" aria-label="Refresh files" title="Refresh files"><RefreshCw size="var(--icon-sm)" aria-hidden="true" /></Button></div>
    <ToggleGroup className="inspector-file-filters" type="single" value={filter} onValueChange={next => { if (categories.includes(next as Category)) setFilter(next as Category); }} aria-label="File categories">{categories.map((item) => <ToggleGroupItem value={item} key={item} disabled={activity.stopped}>{item}{" "}<Badge variant="secondary">{activity.stopped ? 0 : counts[item]}</Badge></ToggleGroupItem>)}</ToggleGroup>
    <div className="inspector-directory"><Button variant="ghost" size="icon" type="button" id="files-up" className="icon-button" aria-label="Parent directory" title="Parent directory"><ArrowUp size="var(--icon-sm)" aria-hidden="true" /></Button><span id="files-path" aria-label="Current directory">/</span></div>
    <WorkspaceNotice id="files-status" className="inspector-state" initial="Select Files to browse this local workspace." />
    <div className="inspector-file-table"><div className="inspector-table-heading"><span>Name</span><span>Type</span></div>
      <div id="files-list" role="list" aria-label="Files and directories">
        <WorkspaceRows name="files-list" filtered={filtered} selectedPath={selected} onSelect={() => setMode("Preview")} />
      </div>
      {counts.All > 0 && !filtered.length && !activity.stopped && <EmptyState size="compact" description="No matching files in this directory." />}</div>
    <section className="inspector-detail" aria-label="File preview">
      <header className="inspector-detail-heading"><FileText size="var(--icon-xl)" aria-hidden="true" /><strong title={selected}>{selected.split("/").at(-1) || "File preview"}</strong></header>
      <WorkspaceNotice id="preview-status" className="inspector-state" initial="Select a file. Bounded text, PDF text and image preview; no automatic opener or upload." />
      <PreviewTabs value={mode} onChange={setMode} info />
      <div className="inspector-preview-body" hidden={activity.stopped}>
        {mode === "Preview" && text && <SafeFilePreview text={text} markdown={info.includes(" · text/markdown · ")} />}
        <div hidden={mode !== "Raw"}><CodeBlockContent id="file-preview">{text}</CodeBlockContent></div>
        <div hidden={mode !== "Preview"}><img id="image-preview" src={image} hidden={!image} alt="Selected workspace image" /></div>
        {mode === "Info" && <p className="inspector-info">{info}<br />Read-only workspace preview. Modified time and related-file metadata are not reported.</p>}
        {mode === "Preview" && !text && !image && <EmptyState className="inspector-empty" size="compact" description="Select a supported file to preview its content." />}
        {mode === "Raw" && image && <EmptyState className="inspector-empty" size="compact" description="Raw text is unavailable for images." />}
      </div>
      <FileActions />
    </section>
  </section></TabsContent>;
});

export function DiffPreview({ text }: { text: string }) {
  let oldLine = 0, newLine = 0;
  const lines = text.split("\n");
  return <><div className="inspector-diff-preview" aria-label="Highlighted diff">{lines.slice(0, 400).map((line, index) => {
    const hunk = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(line);
    const header = /^(diff |index |--- |\+\+\+ |@@)/.test(line);
    if (hunk) { oldLine = Number(hunk[1]); newLine = Number(hunk[2]); }
    const added = !header && line.startsWith("+");
    const removed = !header && line.startsWith("-");
    const context = !header && line.startsWith(" ");
    const left = (removed || context) && oldLine ? oldLine++ : "";
    const right = (added || context) && newLine ? newLine++ : "";
    return <div className={`inspector-diff-line${header ? " diff-header" : added ? " diff-added" : removed ? " diff-removed" : ""}`} key={index}><span aria-hidden="true">{left}</span><span aria-hidden="true">{right}</span><code>{line || " "}</code></div>;
  })}</div>{lines.length > 400 && <FeedbackMessage>Highlighting limited to 400 lines. Raw shows the full bounded diff.</FeedbackMessage>}</>;
}

export const ReviewInspector = memo(function ReviewInspector() {
  const [mode, setMode] = useState("Preview");
  const activity = useStore(presentation.activity);
  const diff = useStore(workspaceDiff);
  const status = useStore(workspaceNotices, { keys: ["git-diff-status"] })["git-diff-status"]?.text ?? "Select a tracked change to review its diff.";
  const additions = diff.split("\n").filter((line) => line.startsWith("+") && !line.startsWith("+++ ")).length;
  const deletions = diff.split("\n").filter((line) => line.startsWith("-") && !line.startsWith("--- ")).length;
  const pane = useStore(presentation.pane);
  return <TabsContent forceMount value="git" asChild><section id="git-pane" aria-labelledby="right-tab-git" hidden={pane !== "git"} aria-label="Git changes" className="inspector-review">
    <div className="inspector-review-scope"><span>Workspace changes</span><span className="inspector-readonly">Read-only</span><Button variant="ghost" size="icon" type="button" id="git-refresh" className="icon-button" aria-label="Refresh changes" title="Refresh changes"><RefreshCw size="var(--icon-sm)" aria-hidden="true" /></Button></div>
    <WorkspaceNotice id="git-status" className="inspector-state" initial="Select Review to inspect this local workspace." />
    <div id="git-list" role="list" aria-label="Changed paths"><WorkspaceRows name="git-list" /></div>
    <section className="inspector-detail" aria-label="Change preview">
      <header className="inspector-detail-heading"><GitCompareArrows size="var(--icon-lg)" aria-hidden="true" /><strong title={status}>{diff ? status.split(" · ")[0] : "Change preview"}</strong>{diff && !activity.stopped && <span className="inspector-diff-counts" title="Lines in the displayed diff, not totals for all files"><span>+{additions}</span><span>−{deletions}</span></span>}</header>
      <WorkspaceNotice id="git-diff-status" className="inspector-state" initial="Select a tracked change to review its diff." />
      <PreviewTabs value={mode} onChange={setMode} />
      <div className="inspector-preview-body" hidden={activity.stopped}>
        <div hidden={mode !== "Raw"}><CodeBlockContent id="git-diff">{diff}</CodeBlockContent></div>
        {mode === "Preview" && (diff ? <DiffPreview text={diff} /> : <EmptyState className="inspector-empty" size="compact" description={status} />)}
      </div>
    </section>
    <footer className="inspector-review-footer"><Label>Commit message<Textarea disabled rows={2} placeholder="Commit is unavailable in this read-only panel" /></Label><div><Button variant="outline" type="button" disabled>Discard</Button><Button variant="outline" type="button" disabled>Commit changes</Button></div><p>Staging, commit and discard are not available here. Changes cover the workspace, not only this session.</p></footer>
  </section></TabsContent>;
});
