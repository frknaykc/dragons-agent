import { EmptyState } from "./components/ui/empty.js";
import { useStore } from "@nanostores/react";
import { presentation } from "./presentation.js";
import { ToolCard } from "./ConversationActivity.js";

/** A projection of captured EXECUTE events, never a shell or a new execution authority. */
export function LayoutTerminal() {
  const tools = useStore(presentation.tools).filter((tool) => tool.operation === "EXECUTE");
  return <section className="layout-terminal" aria-label="Docked terminal output">
    <h2>Terminal output</h2><p>Read-only execution output from this session. No interactive shell.</p>
    {tools.map((tool) => <ToolCard key={tool.id} tool={{ ...tool, id: `layout-terminal-${tool.id}` }} />)}
    {!tools.length && <EmptyState size="compact" description="No execution output in this session yet." />}
  </section>;
}
