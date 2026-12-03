import { ToggleGroup, ToggleGroupItem } from "./components/ui/toggle-group.js";
import { Badge } from "./components/ui/badge.js";
import { Card, CardHeader, CardTitle, CardDescription, CardFooter } from "./components/ui/card.js";
import { FieldLabel } from "./components/ui/field.js";
import { FeedbackMessage } from "./components/ui/alert.js";
import { EmptyState } from "./components/ui/empty.js";
import { useState } from "react";
import { useStore } from "@nanostores/react";
import { ArrowRight, BookOpen, FolderOpen, GitBranch, ListChecks, Plug, Search, ShieldCheck, SlidersHorizontal, Sparkles, Wrench } from "lucide-react";
import { Button } from "./components/ui/button.js";
import { InputGroup, InputGroupInput } from "./components/ui/input-group.js";
import { NativeSelect, NativeSelectOption } from "./components/ui/native-select.js";
import { presentation, toolsKnowledgeDraft } from "./presentation.js";
import "./tools-gallery.css";

// These are existing Desktop views, not a provider tool inventory or permission state.
const destinations = [
  { id: "files", name: "Workspace files", description: "Browse local files and preview bounded text or images in your workspace.", category: "Workspace", detail: "Read-only previews", Icon: FolderOpen },
  { id: "git", name: "Read-only Git", description: "Inspect changed paths, bounded diffs and registered isolated worktrees.", category: "Workspace", detail: "Read-only inspection", Icon: GitBranch },
  { id: "tools", name: "Tool activity", description: "Review tool requests, approvals and execution results for this session.", category: "Execution", detail: "Session activity", Icon: ListChecks },
  { id: "skills", name: "Skills", description: "Discover profile and workspace skills. Review and manage local instructions.", category: "Knowledge", detail: "Local management", Icon: Sparkles },
  { id: "memory", name: "Memory", description: "Review and manage scoped notes available to your agent.", category: "Knowledge", detail: "Local management", Icon: BookOpen },
  { id: "mcp", name: "MCP servers", description: "Inspect configured server status. Configure connections on the trusted host.", category: "Integrations", detail: "Status only", Icon: Plug },
] as const;
const categories = ["All", "Workspace", "Execution", "Knowledge", "Integrations"] as const;
type Category = typeof categories[number];

export function ToolsNavigation({ onNavigate }: { onNavigate: (pane: string) => void }) {
  const pane = useStore(presentation.pane);
  const activity = useStore(presentation.activity);
  const editing = useStore(toolsKnowledgeDraft);
  return <nav className="tools-navigation" aria-label="Tool sections">
    {[{ id: "extensions", label: "Tools" }, { id: "mcp", label: "MCP" }].map(({ id, label }) =>
      <Button variant="ghost" key={id} aria-current={pane === id ? "page" : undefined} disabled={editing || (id !== "extensions" && activity.stopped)} onClick={() => id === "extensions" ? presentation.showPane(id) : onNavigate(id)}>{label}</Button>)}
    <Button variant="ghost" aria-current={pane === "plugins" ? "page" : undefined} disabled={editing || activity.stopped} onClick={() => presentation.showPane("plugins")}>Plugins</Button>
    <Button variant="ghost" aria-current={pane === "skills" ? "page" : undefined} disabled={editing || activity.stopped} onClick={() => onNavigate("skills")}>Skills</Button>
    <Button variant="ghost" disabled title="Connector management is not available in Desktop yet">Connectors</Button>
    {editing && <FeedbackMessage variant="warning">Save or cancel the skill draft before changing tool sections.</FeedbackMessage>}
  </nav>;
}

export function ToolsGallery({ onNavigate }: { onNavigate: (pane: string) => void }) {
  const activity = useStore(presentation.activity);
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState<Category>("All");
  const [sort, setSort] = useState("default");
  const normalized = query.trim().toLowerCase();
  const filtered = destinations.filter((item) => (category === "All" || item.category === category)
    && `${item.name} ${item.description} ${item.category}`.toLowerCase().includes(normalized));
  if (sort === "name") filtered.sort((a, b) => a.name.localeCompare(b.name));
  return <section aria-label="Profile tools" className="tools-gallery">
    <header className="tools-page-heading"><div><h2>Tools</h2><p>Explore your workspace tools, skills and local integrations.</p></div>
      <Button className="tools-primary" disabled={activity.stopped} onClick={() => onNavigate("skills")}><Sparkles size="var(--icon-md)" aria-hidden="true" />Manage skills</Button>
    </header>
    <InputGroup asChild><FieldLabel className="tools-search"><Search size="var(--icon-lg)" aria-hidden="true" /><InputGroupInput type="search" aria-label="Search tools" maxLength={128} placeholder="Search tools, skills, files or integrations…" value={query} onChange={(event) => setQuery(event.target.value)} /></FieldLabel></InputGroup>
    <div className="tools-filter-row"><ToggleGroup type="single" variant="outline" className="tools-categories" aria-label="Tool categories" value={category} onValueChange={value => { const next = categories.find(name => name === value); if (next) setCategory(next); }}>{categories.map((name) =>
      <ToggleGroupItem key={name} value={name}>{name} <Badge variant="secondary">{name === "All" ? destinations.length : destinations.filter((item) => item.category === name).length}</Badge></ToggleGroupItem>)}
    </ToggleGroup><SlidersHorizontal className="tools-filter-icon" size="var(--icon-md)" aria-hidden="true" /></div>
    {!normalized && category === "All" && <Card size="sm" asChild><section className="tools-feature" aria-label="Workspace tools overview">
      <div><span className="tools-eyebrow">Built into Dragons</span><h3>Your workspace, in focus.</h3><p>Browse files, review changes and bring the right context into your conversation. Execution stays behind the runtime’s approval boundary.</p>
        <Button className="tools-primary" disabled={activity.stopped} onClick={() => onNavigate("files")}>Browse workspace files <ArrowRight size="var(--icon-md)" aria-hidden="true" /></Button>
      </div>
      <div className="tools-feature-art" aria-hidden="true"><span><GitBranch size="var(--icon-xl)" /></span><span className="tools-feature-center"><FolderOpen size="var(--icon-display)" /></span><span><Wrench size="var(--icon-xl)" /></span></div>
    </section></Card>}
    <div className="tools-grid-heading"><div><h3>Workspace capabilities</h3><p>{filtered.length} of {destinations.length} Desktop views · not an installed tool inventory</p></div>
      <FieldLabel className="tools-sort"><span>Sort by</span><NativeSelect aria-label="Sort tools" value={sort} onChange={(event) => setSort(event.target.value)}><NativeSelectOption value="default">Default</NativeSelectOption><NativeSelectOption value="name">Name</NativeSelectOption></NativeSelect></FieldLabel>
    </div>
    <div className="tools-grid">{filtered.map(({ id, name, description, category: group, detail, Icon }) => <Card size="sm" key={id} asChild><article className="tool-card" aria-labelledby={`tool-card-${id}`}>
      <CardHeader className="tool-card-top"><span className="tool-card-icon"><Icon size="var(--icon-xl)" aria-hidden="true" /></span><CardTitle asChild><h4 id={`tool-card-${id}`}>{name}</h4></CardTitle></CardHeader>
      <CardDescription asChild><p>{description}</p></CardDescription><Badge variant="secondary" className="tool-category">{group}</Badge>
      <CardFooter asChild><footer><span>{detail}</span><Button variant="outline" aria-label={`Open ${name}`} disabled={activity.stopped} onClick={() => onNavigate(id)}>Open <ArrowRight size="var(--icon-sm)" aria-hidden="true" /></Button></footer></CardFooter>
    </article></Card>)}</div>
    {!filtered.length && <EmptyState icon={Search} description="No matching tools. Try another search or category." announce><Button variant="outline" onClick={() => { setQuery(""); setCategory("All"); }}>Clear filters</Button></EmptyState>}
    <p className="tools-permission-note"><ShieldCheck size="var(--icon-md)" aria-hidden="true" />Opening a view does not grant tool permissions. Write and execute operations still require approval.</p>
  </section>;
}
