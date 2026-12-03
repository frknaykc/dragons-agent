import { CodeBlockContent } from "./components/ui/code-block.js";
import { Label } from "./components/ui/label.js";
import { Breadcrumb, BreadcrumbItem, BreadcrumbList, BreadcrumbPage, BreadcrumbSeparator } from "./components/ui/breadcrumb.js";
import { ToggleGroup, ToggleGroupItem } from "./components/ui/toggle-group.js";
import { Badge } from "./components/ui/badge.js";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "./components/ui/tabs.js";
import { FeedbackMessage } from "./components/ui/alert.js";
import { EmptyState } from "./components/ui/empty.js";
import { LoadingStatus } from "./components/ui/spinner.js";
import { useState } from "react";
import { useStore } from "@nanostores/react";
import { Code2, File, FileText, FolderOpen, Image, LayoutGrid, List, Search } from "lucide-react";
import { Button } from "./components/ui/button.js";
import { InputGroup, InputGroupInput } from "./components/ui/input-group.js";
import { NativeSelect, NativeSelectOption } from "./components/ui/native-select.js";
import { presentation, type LibraryAttachment } from "./presentation.js";
import "./library.css";

const categories = ["All", "Images", "Documents", "Code", "Other"] as const;
type Category = typeof categories[number];
const icons = { All: FolderOpen, Images: Image, Documents: FileText, Code: Code2, Other: File };
function categoryOf(item: LibraryAttachment): Category {
  if (item.mime.startsWith("image/")) return "Images";
  if (/\.(?:[cm]?[jt]sx?|py|rs|go|java|c|h|cpp|cs|swift|rb|sh|json|ya?ml|toml|xml|html|css|sql)$/i.test(item.path)
    || /(?:^|\/)(?:Dockerfile|Makefile)$/i.test(item.path) || /(?:json|javascript|typescript|xml)/.test(item.mime)) return "Code";
  if (item.mime.startsWith("text/") || /(?:pdf|document|word|sheet|presentation|rtf)/.test(item.mime)
    || /\.(?:md|txt|pdf|csv|docx?|xlsx?|pptx?|rtf|odt)$/i.test(item.path)) return "Documents";
  return "Other";
}
function sizeLabel(bytes: number) {
  return bytes < 1024 ? `${bytes} B` : bytes < 1024 * 1024 ? `${(bytes / 1024).toFixed(1)} KB` : `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
function FileIcon({ item, large = false }: { item: LibraryAttachment; large?: boolean }) {
  const category = categoryOf(item);
  const Icon = icons[category];
  return <span className={`library-file-icon library-kind-${category.toLowerCase()}${large ? " library-file-icon-large" : ""}`}><Icon size={large ? "var(--icon-feature)" : "var(--icon-md)"} aria-hidden="true" /></span>;
}

function delegate(id: string, action: "open" | "preview" | "context") {
  if (presentation.activity.get().stopped || !presentation.attachments.get().some(item => item.id === id)) return;
  window.dispatchEvent(new CustomEvent("dragons:attachment-action", { detail: { id, action } }));
}

export function LibraryPanel({ onNavigate, active = true }: { onNavigate: (pane: string) => void; active?: boolean }) {
  const attachments = useStore(presentation.attachments);
  const preview = useStore(presentation.libraryPreview);
  const activity = useStore(presentation.activity);
  const [category, setCategory] = useState<Category>("All");
  const [query, setQuery] = useState("");
  const [view, setView] = useState<"list" | "grid">("list");
  const [sort, setSort] = useState("latest");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [tab, setTab] = useState<"preview" | "info">("preview");
  const counts = Object.fromEntries(categories.map((name) => [name, name === "All" ? attachments.length : attachments.filter((item) => categoryOf(item) === name).length]));
  const normalized = query.trim().toLowerCase();
  const filtered = attachments.filter((item) => (category === "All" || categoryOf(item) === category)
    && `${item.path} ${item.mime}`.toLowerCase().includes(normalized));
  if (sort === "name") filtered.sort((a, b) => a.path.localeCompare(b.path));
  else filtered.reverse();
  const selected = filtered.find((item) => item.id === selectedId);
  const selectedPreview = selected && preview?.id === selected.id ? preview : null;
  const choose = (id: string) => {
    if (!id) return;
    setSelectedId(id);
    setTab("preview");
    delegate(id, "preview");
  };
  const resetFilters = () => { setQuery(""); setCategory("All"); };
  const categoryButtons = (sidebar: boolean) => categories.map((name) => {
    const Icon = icons[name];
    return <ToggleGroupItem value={name} key={name} aria-label={`${sidebar && name === "All" ? "All files" : name} ${counts[name]}`}>
      {sidebar && <Icon size="var(--icon-md)" aria-hidden="true" />}<span>{sidebar && name === "All" ? "All files" : name}</span><Badge variant="secondary" className="library-count">{counts[name]}</Badge>
    </ToggleGroupItem>;
  });
  return <section hidden={!active} className="library-page" aria-label="Session library">
    <aside className="library-sidebar" aria-label="Library navigation">
      <h2>Library</h2>
      <Button variant="outline" className="library-browse" disabled={activity.stopped} onClick={() => onNavigate("files")}><FolderOpen size="var(--icon-md)" aria-hidden="true" />Browse workspace files</Button>
      <InputGroup asChild><Label className="library-search"><Search size="var(--icon-md)" aria-hidden="true" /><InputGroupInput type="search" aria-label="Search attachments" placeholder="Search attachments…" maxLength={128} value={query} onChange={(event) => setQuery(event.target.value)} /></Label></InputGroup>
      <h3>Filters</h3><ToggleGroup type="single" orientation="vertical" className="library-sidebar-categories" aria-label="Library filters" value={category} onValueChange={next => { if (categories.includes(next as Category)) setCategory(next as Category); }}>{categoryButtons(true)}</ToggleGroup>
      <div className="library-session-note"><h3>Current session</h3><p>{attachments.length} of 20 attachment slots</p><p>Only files attached in this session appear here. Browse Files to explore your workspace.</p></div>
    </aside>
    <div className="library-main">
      <Breadcrumb className="library-breadcrumb"><BreadcrumbList><BreadcrumbItem>Workspace</BreadcrumbItem><BreadcrumbSeparator /><BreadcrumbItem><BreadcrumbPage>Library</BreadcrumbPage></BreadcrumbItem></BreadcrumbList></Breadcrumb>
      <header className="library-heading"><h1>Library</h1><p>Files and images attached in the current session, up to 20 items.</p></header>
      <div className="library-toolbar">
        <ToggleGroup type="single" className="library-categories" aria-label="Attachment categories" value={category} onValueChange={next => { if (categories.includes(next as Category)) setCategory(next as Category); }}>{categoryButtons(false)}</ToggleGroup>
        <div className="library-view-controls"><Label className="library-sort"><span>Sort by</span><NativeSelect aria-label="Sort attachments" value={sort} onChange={(event) => setSort(event.target.value)}><NativeSelectOption value="latest">Last added</NativeSelectOption><NativeSelectOption value="name">Name</NativeSelectOption></NativeSelect></Label>
          <ToggleGroup type="single" className="library-view-toggle" aria-label="Attachment view" value={view} onValueChange={next => { if (next === "grid" || next === "list") setView(next); }}><ToggleGroupItem aria-label="List view" value="list"><List aria-hidden="true" /></ToggleGroupItem><ToggleGroupItem aria-label="Grid view" value="grid"><LayoutGrid aria-hidden="true" /></ToggleGroupItem></ToggleGroup>
        </div>
      </div>
      <div className="library-content">
        <div className="library-results">
          {view === "list" && <div className="library-list-heading" aria-hidden="true"><span>Name</span><span>Type</span><span>Size</span></div>}
          <ToggleGroup type="single" value={selected?.id ?? ""} onValueChange={choose} orientation={view === "list" ? "vertical" : "horizontal"} className={`library-items library-items-${view}`} aria-label="Session attachments">
            {filtered.map((item) => <ToggleGroupItem key={item.id} value={item.id} className="library-item" aria-label={`Select ${item.path}`}>
              <span className="library-item-name"><FileIcon item={item} /><span><strong>{item.path.split("/").at(-1)}</strong>{item.path.includes("/") && <small>{item.path}</small>}</span></span>
              <span className="library-item-type">{categoryOf(item)}</span><span className="library-item-size">{sizeLabel(item.bytes)}</span>
            </ToggleGroupItem>)}
          </ToggleGroup>
          {!filtered.length && <EmptyState icon={FolderOpen} title={attachments.length ? "No matching attachments" : "No attachments in this session yet."}
            description={attachments.length ? "Try another search or category." : "Files attached by the agent will appear here. Nothing is uploaded automatically."}>{attachments.length > 0 && <Button variant="outline" onClick={resetFilters}>Clear filters</Button>}</EmptyState>}
          <footer className="library-results-footer">{filtered.length} of {attachments.length} attachments</footer>
        </div>
        <aside className="library-preview" aria-label="Attachment preview">
          {selected ? <>
            <header className="library-preview-heading"><FileIcon item={selected} large /><div><h2>{selected.path.split("/").at(-1)}</h2><p>{categoryOf(selected)} · {sizeLabel(selected.bytes)}</p></div></header>
            <div className="library-preview-actions"><Button variant="outline" disabled={activity.stopped} onClick={() => delegate(selected.id, "open")}><FolderOpen size="var(--icon-md)" aria-hidden="true" />Open in Files</Button><Button variant="outline" disabled={activity.stopped || activity.busy || !selectedPreview?.canContext} onClick={() => delegate(selected.id, "context")}>Use as context</Button></div>
            <Tabs value={tab} onValueChange={value => setTab(value === "info" ? "info" : "preview")}>
              <TabsList className="library-preview-tabs" aria-label="Attachment details"><TabsTrigger value="preview">Preview</TabsTrigger><TabsTrigger value="info">Info</TabsTrigger></TabsList>
              <TabsContent value="info" className="library-detail-panel"><dl><dt>Workspace path</dt><dd>{selected.path}</dd><dt>Reported type</dt><dd>{selected.mime}</dd><dt>Attached size</dt><dd>{selected.bytes.toLocaleString()} bytes</dd><dt>Scope</dt><dd>Current session only</dd></dl></TabsContent>
              <TabsContent value="preview" className="library-detail-panel">
                {selectedPreview?.status === "loading" && <LoadingStatus>Loading bounded preview…</LoadingStatus>}
                {selectedPreview?.status === "ready" && selectedPreview.image && <img src={selectedPreview.image} alt={`Preview of ${selected.path}`} />}
                {selectedPreview?.status === "ready" && selectedPreview.text !== undefined && (selectedPreview.text ? <CodeBlockContent>{selectedPreview.text}</CodeBlockContent> : <EmptyState size="compact" description="This file is empty." />)}
                {(!selectedPreview || selectedPreview.status === "unavailable" || (selectedPreview.status === "ready" && selectedPreview.text === undefined && !selectedPreview.image)) && <FeedbackMessage variant="warning">Inline preview unavailable. Open in Files to inspect the local file.</FeedbackMessage>}
                <Button variant="outline" className="library-refresh-preview" disabled={activity.stopped} onClick={() => delegate(selected.id, "preview")}>Refresh preview</Button>
              </TabsContent>
            </Tabs>
            {selectedPreview?.contextAdded ? <FeedbackMessage variant="success">Context reference added to your draft. Nothing was sent.</FeedbackMessage> : <p className="library-preview-note">Bounded local preview. Use as context adds a reference to your draft; it does not send.</p>}
          </> : <EmptyState icon={FileText} title="Select an attachment" description="Inspect its details and bounded local preview here." />}
        </aside>
      </div>
    </div>
  </section>;
}
