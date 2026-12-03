// Adapted from shadcn/ui radix-rhea (MIT). See PROVENANCE.md and LICENSE.shadcn.
import { useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { ArrowDown } from "lucide-react";
import { Button } from "./button.js";

/** The section itself is the viewport. Never scroll an outer layout or steal focus. */
export function MessageScrollerViewport({ viewport, lifecycle, children }: {
  viewport: RefObject<HTMLElement | null>; lifecycle: number; children: ReactNode;
}) {
  const following = useRef(true);
  const [away, setAway] = useState(false);
  useLayoutEffect(() => {
    const el = viewport.current;
    if (!el) return;
    let live = true;
    following.current = true;
    setAway(false);
    function follow() {
      if (live && following.current && el!.clientHeight) el!.scrollTop = el!.scrollHeight;
    }
    function measure() {
      following.current = el!.scrollHeight - el!.clientHeight - el!.scrollTop <= 8;
      setAway(!following.current);
    }
    el.addEventListener("scroll", measure, { passive: true });
    const size = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(follow);
    const observeContent = () => {
      size?.disconnect(); size?.observe(el);
      for (const child of el.children) size?.observe(child);
      follow();
    };
    const content = new MutationObserver(records => {
      if (records.some(record => record.target === el)) observeContent(); else follow();
    });
    content.observe(el, { childList: true, subtree: true, characterData: true });
    observeContent();
    return () => { live = false; size?.disconnect(); content.disconnect(); el.removeEventListener("scroll", measure); };
  }, [viewport, lifecycle]);
  return <section ref={viewport} tabIndex={-1} className="conversation" aria-label="Conversation content" data-slot="message-scroller-viewport">
    {children}
    {away && <div className="chat-scroll-affordance"><Button variant="outline" type="button" className="chat-scroll-end inline-flex items-center gap-1" data-slot="message-scroller-button" onClick={() => {
      const el = viewport.current;
      if (!el) return;
      following.current = true; el.scrollTop = el.scrollHeight; el.focus({ preventScroll: true }); setAway(false);
    }}><ArrowDown size="var(--icon-sm)" aria-hidden="true" />Scroll to end</Button></div>}
  </section>;
}
