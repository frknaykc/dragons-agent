import { useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useStore } from "@nanostores/react";
import { X } from "lucide-react";
import { Button } from "./components/ui/button.js";
import { Dialog, DialogClose, DialogContent, DialogTitle } from "./components/ui/dialog.js";
import { sessionConfiguration } from "./presentation.js";

export function SessionConfiguration({ children }: { children: ReactNode }) {
  const focus = useStore(sessionConfiguration);
  const parking = useRef<HTMLDivElement>(null);
  const returnFocus = useRef<HTMLElement | null>(null);
  // The controller retains listeners and unsaved input on these same DOM nodes
  // between visits. Only the portal host moves when the modal mounts or closes.
  const [fields] = useState(() => document.createElement("div"));
  return <>
    <div hidden ref={node => { parking.current = node; if (node && !fields.parentNode) node.append(fields); }} />
    {createPortal(<div className="session-configuration-content">{children}</div>, fields)}
    <Dialog open={focus !== null} onOpenChange={open => { if (!open) sessionConfiguration.set(null); }}>
      <DialogContent className="session-configuration" aria-describedby={undefined}
        onOpenAutoFocus={event => {
          event.preventDefault();
          returnFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
          if (focus) document.getElementById(focus)?.focus();
        }}
        onCloseAutoFocus={event => {
          event.preventDefault();
          const previous = returnFocus.current;
          (previous?.isConnected && previous !== document.body ? previous : document.querySelector<HTMLElement>('[aria-label="Session configuration"]'))?.focus();
        }}>
        <header><DialogTitle>Model &amp; thinking</DialogTitle><DialogClose asChild><Button variant="ghost" size="icon" type="button" aria-label="Close model configuration"><X /></Button></DialogClose></header>
        <div ref={node => { if (node) node.append(fields); else parking.current?.append(fields); }} />
      </DialogContent>
    </Dialog>
  </>;
}
