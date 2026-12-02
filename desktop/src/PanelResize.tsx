import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { useStore } from "@nanostores/react";
import type { PanelImperativeHandle } from "react-resizable-panels";
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from "./components/ui/resizable.js";
import { inspectorWidth, sidebarWidth } from "./presentation.js";

const panes = {
  sidebar: { store: sidebarWidth, minimum: 180, maximum: 360, initial: 240, breakpoint: "workspace" },
  inspector: { store: inspectorWidth, minimum: 280, maximum: 520, initial: 340, breakpoint: "inspector" },
} as const;

/** The panel group measures its real siblings. Stacked and template layouts keep the same children mounted. */
export function PanelResize({ kind, enabled, reverse = false, side, children }: {
  kind: keyof typeof panes; enabled: boolean; reverse?: boolean; side: ReactNode; children: ReactNode;
}) {
  const { store, minimum, maximum, initial, breakpoint } = panes[kind];
  const width = useStore(store);
  const [wide, setWide] = useState(false);
  const group = useRef<HTMLDivElement>(null);
  const handle = useRef<HTMLDivElement>(null);
  const panel = useRef<PanelImperativeHandle>(null);
  useLayoutEffect(() => {
    const limit = getComputedStyle(document.documentElement).getPropertyValue(`--breakpoint-${breakpoint}`).trim();
    const media = limit && window.matchMedia?.(`(min-width: ${limit})`);
    if (!media) return;
    const update = () => setWide(media.matches);
    update();
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, [breakpoint]);
  const active = enabled && wide;
  useLayoutEffect(() => {
    document.documentElement.style.setProperty(`--${kind}-width`, `${width}px`);
    if (!active) return;
    // The group registers after its panels and measures in a layout effect.
    const frame = requestAnimationFrame(() => {
      if (panel.current && panel.current.getSize().inPixels !== width) panel.current.resize(`${width}px`);
    });
    return () => cancelAnimationFrame(frame);
  }, [active, kind, width]);

  const fixed = <ResizablePanel key="fixed" id={`shell-${kind}`} panelRef={panel}
    className="workspace-panel-content" minSize={`${minimum}px`} maxSize={`${maximum}px`}
    defaultSize={`${initial}px`} groupResizeBehavior="preserve-pixel-size">{side}</ResizablePanel>;
  const fluid = <ResizablePanel key="fluid" id={`shell-${kind}-remainder`} className="workspace-panel-content" minSize={0}>{children}</ResizablePanel>;
  return <ResizablePanelGroup orientation="horizontal" elementRef={group} disabled={!active}
    className="workspace-panel-group" data-split={kind} data-active={active}
    onLayoutChanged={(layout, meta) => {
      if (!active || !meta.isUserInteraction || !group.current || !handle.current) return;
      const available = group.current.clientWidth - handle.current.offsetWidth;
      if (available > 0) store.set(Math.max(minimum, Math.min(maximum, Math.round(available * layout[`shell-${kind}`]! / 100))));
    }}>
    {reverse ? fluid : fixed}
    <ResizableHandle elementRef={handle} aria-label={`Resize ${kind}`} aria-valuetext={`${width} pixels`} disabled={!active} />
    {reverse ? fixed : fluid}
  </ResizablePanelGroup>;
}
