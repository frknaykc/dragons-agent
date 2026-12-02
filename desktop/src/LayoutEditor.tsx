import { FeedbackMessage } from "./components/ui/alert.js";
import { useCallback, useEffect, useRef, useState } from "react";
import { useStore } from "@nanostores/react";
import { ArrowLeft, ArrowRight, GripVertical, Plus, Save, X } from "lucide-react";
import { DndContext, closestCenter, pointerWithin, useDraggable, useDroppable, type CollisionDetection } from "@dnd-kit/core";
import { Card, CardContent } from "./components/ui/card.js";
import { Badge } from "./components/ui/badge.js";
import { Label } from "./components/ui/label.js";
import { ToggleGroup, ToggleGroupItem } from "./components/ui/toggle-group.js";
import { Button } from "./components/ui/button.js";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle } from "./components/ui/dialog.js";
import { Input } from "./components/ui/input.js";
import { NativeSelect, NativeSelectOption } from "./components/ui/native-select.js";
import { LAYOUT_PANES, type DesktopLayout } from "../../src/desktop-appearance.js";
import { customization, setCustomization } from "./appearance.js";
import { isWorkspacePage, presentation } from "./presentation.js";
import { loadDesktopSettings, saveDesktopLayout, settingsError, settingsNotice, settingsStatus } from "./preferences.js";
import { layoutStyle, moveLayoutPane, PANE_LABELS, PRESETS, type LayoutPane } from "./layout.js";
import "./layout.css";

const tileLabels: Record<LayoutPane, string> = { agent: "Chat", sessions: "Sessions", terminal: "Terminal", inspector: "Inspector" };
const describeLayout = (layout: DesktopLayout) => {
  const columns = Math.min(layout.columns, layout.panes.length);
  return `${columns} ${columns === 1 ? "column" : "columns"}: ${layout.panes.map(pane => tileLabels[pane]).join(", ")}`;
};
function Thumbnail({ layout }: { layout: DesktopLayout }) {
  const columns = Math.min(layout.columns, layout.panes.length);
  return <span className="layout-thumbnail" style={{ ...layoutStyle(layout), gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }} aria-hidden="true">
    {layout.panes.map((pane) => <span key={pane} data-pane={pane} style={{ gridColumn: `var(--layout-${pane}-column)`, gridRow: `var(--layout-${pane}-row)` }}>{tileLabels[pane]}</span>)}
  </span>;
}

const paneCollision: CollisionDetection = (event) => event.pointerCoordinates ? pointerWithin(event) : closestCenter(event);

function PaneTile({ pane, disabled, earlier, later, remove }: {
  pane: LayoutPane;
  disabled: boolean;
  earlier?: () => void;
  later?: () => void;
  remove?: () => void;
}) {
  const drag = useDraggable({ id: pane, disabled });
  const drop = useDroppable({ id: pane, disabled });
  const attach = useCallback((node: HTMLDivElement | null) => {
    drag.setNodeRef(node);
    drop.setNodeRef(node);
  }, [drag.setNodeRef, drop.setNodeRef]);
  const label = PANE_LABELS[pane];
  return <Card ref={attach} size="sm" className="layout-pane-tile" data-pane={pane}
    data-drop-target={drop.isOver && !drag.isDragging || undefined}>
    <CardContent>
      <Button variant="ghost" size="sm" className="layout-pane-grip" type="button" ref={drag.setActivatorNodeRef}
        {...drag.attributes} {...drag.listeners} disabled={disabled} aria-label={`Reorder ${label}`}>
        <GripVertical aria-hidden="true" />{label}
      </Button>
      <div className="layout-pane-actions">
        <Button variant="ghost" size="icon-xs" type="button" aria-label={`Move ${label} earlier`} disabled={!earlier} onClick={earlier}><ArrowLeft /></Button>
        <Button variant="ghost" size="icon-xs" type="button" aria-label={`Move ${label} later`} disabled={!later} onClick={later}><ArrowRight /></Button>
        <Button variant="ghost" size="icon-xs" type="button" aria-label={`Remove ${label}`} disabled={!remove} onClick={remove}
          title={pane === "agent" ? "Conversation and approvals always remain available" : undefined}><X /></Button>
      </div>
    </CardContent>
  </Card>;
}

export function LayoutEditor() {
  const pane = useStore(presentation.pane);
  const value = useStore(customization);
  const status = useStore(settingsStatus);
  const error = useStore(settingsError);
  const notice = useStore(settingsNotice);
  const activity = useStore(presentation.activity);
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [message, setMessage] = useState("");
  const previous = useRef<string | null>(pane === "layout" ? null : pane);
  useEffect(() => {
    if (pane === "layout") {
      setOpen(true); presentation.showPane(previous.current);
      if (settingsStatus.get() === "idle") void loadDesktopSettings();
    } else previous.current = pane;
  }, [pane]);
  const layout = value.layout ?? PRESETS[0]!.layout;
  const simple = value.interfaceMode === "simple";
  const preview = simple ? PRESETS[1]!.layout : layout;
  const hideInspector = () => { if (pane && pane !== "tools" && !isWorkspacePage(pane)) presentation.showPane(null); };
  const apply = (next: DesktopLayout) => {
    setCustomization("layout", next); setMessage("");
    if (!next.panes.includes("inspector")) hideInspector();
  };
  const move = (from: LayoutPane, to: LayoutPane) => apply(moveLayoutPane(layout, from, to));
  const saveTemplate = () => {
    const title = name.trim();
    if (!title || value.layoutTemplates.some((entry) => entry.name === title)) { setMessage("Choose a unique template name."); return; }
    setCustomization("layoutTemplates", [...value.layoutTemplates, { name: title, layout: { ...preview, preset: "custom" } }]);
    setName(""); setMessage("Template added to the preview. Save arrangement to keep it after restart.");
  };
  return <Dialog open={open} onOpenChange={setOpen}><DialogContent className="layout-dialog" onCloseAutoFocus={(event) => { event.preventDefault(); document.querySelector<HTMLButtonElement>('.navigation-rail [aria-label="Layout editor"]')?.focus(); }}>
      <header className="layout-dialog-heading"><div><DialogTitle>Layouts</DialogTitle><DialogDescription>Pick a layout, or drag panes to reorder the grid.</DialogDescription></div>
        <Button variant="outline" type="button" onClick={() => { setCustomization("interfaceMode", "advanced"); setCustomization("layout", null); setMessage("Default arrangement restored in this window. Saved templates are kept."); }}>Reset</Button>
        <DialogClose>Done</DialogClose>
      </header>
      <section aria-labelledby="layout-mode-label"><h3 id="layout-mode-label">Interface mode</h3>
        <ToggleGroup type="single" variant="outline" className="layout-mode-options" aria-labelledby="layout-mode-label"
          value={simple ? "simple" : "advanced"} onValueChange={mode => {
            if (mode === "simple" || mode === "advanced") setCustomization("interfaceMode", mode);
            if (mode === "simple") hideInspector();
          }}>
          <ToggleGroupItem value="simple"><strong>Simple</strong><span>Sessions and conversation. A quieter space to talk to Dragons.</span></ToggleGroupItem>
          <ToggleGroupItem value="advanced"><strong>Advanced</strong><span>Conversation, workspace inspector and captured terminal output, arranged your way.</span></ToggleGroupItem>
        </ToggleGroup>
      </section>
      <section aria-labelledby="layout-templates-label"><h3 id="layout-templates-label">Templates</h3>
        <ToggleGroup type="single" variant="outline" className="layout-presets" aria-labelledby="layout-templates-label"
          value={simple ? "" : layout.preset} onValueChange={id => {
            const preset = PRESETS.find(entry => entry.layout.preset === id);
            if (preset) { setCustomization("interfaceMode", "advanced"); apply(preset.layout); }
          }}>
          {PRESETS.map(preset => <ToggleGroupItem key={preset.name} value={preset.layout.preset} aria-label={preset.name}
            aria-description={describeLayout(preset.layout)}><Thumbnail layout={preset.layout} /><span>{preset.name}</span></ToggleGroupItem>)}
        </ToggleGroup>
      </section>
      <section aria-labelledby="layout-arrangement-label"><div className="layout-section-heading"><h3 id="layout-arrangement-label">Arrangement</h3><Label>Columns<NativeSelect aria-label="Layout columns" value={preview.columns} disabled={simple} onChange={(event) => apply({ ...layout, preset: "custom", columns: Number(event.target.value) as 1 | 2 | 3 })}><NativeSelectOption value={1}>1</NativeSelectOption><NativeSelectOption value={2}>2</NativeSelectOption><NativeSelectOption value={3}>3</NativeSelectOption></NativeSelect></Label></div>
        <DndContext collisionDetection={paneCollision} onDragEnd={({ active, over }) => {
          const from = preview.panes.find(pane => pane === active.id);
          const to = preview.panes.find(pane => pane === over?.id);
          if (!simple && from && to && from !== to) move(from, to);
        }}>
          <div className="layout-arrangement" style={{ gridTemplateColumns: `repeat(${preview.columns}, minmax(0, 1fr))` }}>
            {preview.panes.map((pane, index, panes) => <PaneTile key={pane} pane={pane} disabled={simple}
              earlier={!simple && index > 0 ? () => move(pane, panes[index - 1]!) : undefined}
              later={!simple && index + 1 < panes.length ? () => move(pane, panes[index + 1]!) : undefined}
              remove={!simple && pane !== "agent" ? () => apply({ ...layout, preset: "custom", panes: panes.filter(item => item !== pane) }) : undefined} />)}
          </div>
        </DndContext>
        {!simple && <div className="layout-add-panes">{LAYOUT_PANES.filter((item) => !layout.panes.includes(item)).map((item) => <Button variant="outline" type="button" key={item} onClick={() => apply({ ...layout, preset: "custom", panes: [...layout.panes, item] })}><Plus size="var(--icon-xs)" aria-hidden="true" />Add {PANE_LABELS[item]}</Button>)}</div>}
        <p className="layout-note">Drag panes or use the arrows to reorder.</p>
      </section>
      <section aria-labelledby="layout-custom-label"><h3 id="layout-custom-label">Custom templates <Badge variant="secondary">{value.layoutTemplates.length}/6</Badge></h3>
        {value.layoutTemplates.length > 0 && <div className="layout-presets">{value.layoutTemplates.map((template) => <div className="layout-custom-template" key={template.name}><Button variant="outline" type="button" aria-label={`Apply ${template.name}`} aria-description={describeLayout(template.layout)} aria-current={!simple && layout.columns === template.layout.columns && layout.panes.join() === template.layout.panes.join() || undefined} onClick={() => { setCustomization("interfaceMode", "advanced"); apply(template.layout); }}><Thumbnail layout={template.layout} /><span>{template.name}</span></Button><Button variant="outline" size="icon-xs" type="button" className="layout-delete-template" aria-label={`Delete template ${template.name}`} onClick={() => setCustomization("layoutTemplates", value.layoutTemplates.filter((entry) => entry.name !== template.name))}><X size="var(--icon-xs)" aria-hidden="true" /></Button></div>)}</div>}
        <form className="layout-template-form" onSubmit={(event) => { event.preventDefault(); saveTemplate(); }}><Input aria-label="Template name" placeholder="Name this arrangement" maxLength={40} value={name} onChange={(event) => setName(event.target.value)} disabled={value.layoutTemplates.length >= 6} /><Button variant="outline" type="submit" disabled={!name.trim() || value.layoutTemplates.length >= 6}><Plus size="var(--icon-sm)" aria-hidden="true" />Add template</Button></form>
      </section>
      <footer className="layout-dialog-footer"><p className="layout-note">Live preview · Done closes without saving. Save keeps the arrangement and templates in this profile.</p>
        <Button variant="outline" type="button" disabled={status !== "ready" || activity.busy || activity.stopped} onClick={() => { setMessage(""); void saveDesktopLayout(); }}><Save size="var(--icon-sm)" aria-hidden="true" />{status === "saving" ? "Saving…" : "Save arrangement"}</Button>
        {status === "unavailable" && <Button variant="outline" type="button" onClick={() => { void loadDesktopSettings(); }}>Reload saved settings</Button>}
        {error && <FeedbackMessage variant="destructive">{error}</FeedbackMessage>}{(message || notice) && <FeedbackMessage>{message || notice}</FeedbackMessage>}
      </footer>
    </DialogContent>
  </Dialog>;
}
