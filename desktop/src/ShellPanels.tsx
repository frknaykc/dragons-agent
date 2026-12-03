import { EmptyState } from "./components/ui/empty.js";
import { useEffect, useState } from "react";
import { useStore } from "@nanostores/react";

import { presentation, toolsKnowledgeDraft } from "./presentation.js";
import { PluginsPanel } from "./PluginsPanel.js";
import { LayoutEditor } from "./LayoutEditor.js";
import { BotsPanel } from "./Bots.js";
import { MemoryPanel, SkillsPanel } from "./KnowledgePanels.js";
import { SessionDetails } from "./SessionDetails.js";
import { SchedulesPanel } from "./SchedulesPanel.js";
import { ToolsGallery } from "./ToolsGallery.js";
import { ToolCard } from "./ConversationActivity.js";
import { LibraryPanel } from "./Library.js";
import { Statistics } from "./Statistics.js";

export function ShellPanels({ onNavigate, sidebarTarget }: { onNavigate: (pane: string) => void; sidebarTarget?: HTMLElement | null }) {
  const pane = useStore(presentation.pane);


  const tools = useStore(presentation.tools);
  const [visited, setVisited] = useState({ bots: false, automation: false });
  useEffect(() => {
    if (pane === "bots" || pane === "automation") setVisited((value) => value[pane] ? value : { ...value, [pane]: true });
  }, [pane]);
  return <>
    <div hidden={pane !== "bots"}>{(visited.bots || pane === "bots") && <BotsPanel onNavigate={onNavigate} sidebarTarget={sidebarTarget} active={pane === "bots"} />}</div>
    <div hidden={pane !== "automation"}>{(visited.automation || pane === "automation") && <SchedulesPanel retrySupported sidebarTarget={sidebarTarget} active={pane === "automation"} />}</div>
    {pane === "memory" && <MemoryPanel />}
    {pane === "skills" && <SkillsPanel onDraftChange={toolsKnowledgeDraft.set} />}
    {pane === "plugins" && <PluginsPanel />}
    {pane === "context" && <SessionDetails context />}
    {pane === "tasks" && <SessionDetails />}
    {pane === "statistics" && <Statistics />}

    <div hidden={pane !== "extensions"}><ToolsGallery onNavigate={onNavigate} /></div>
    {pane === "terminal" && <section aria-label="Terminal output" className="shell-panel terminal-page">
      <h2>Terminal</h2><p>Read-only execution output from the current session. An interactive shell is not available in Desktop.</p>
      {tools.filter((tool) => tool.operation === "EXECUTE").map((tool) => <ToolCard key={tool.id} tool={{ ...tool, id: `terminal-${tool.id}` }} />)}
      {!tools.some((tool) => tool.operation === "EXECUTE") && <EmptyState size="compact" description="No execution output in this session yet." />}
    </section>}
    <LibraryPanel onNavigate={onNavigate} active={pane === "library"} />
    <LayoutEditor />

  </>;
}
