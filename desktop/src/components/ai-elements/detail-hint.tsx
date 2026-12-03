import { useId, useState, type ReactNode } from "react";
import { HoverCard, HoverCardContent, HoverCardTrigger } from "../ui/hover-card.js";
import { Button } from "../ui/button.js";

/** Read-only description. A real button supports keyboard and touch without an anchor or URL. */
export function DetailHint({ label, children, className }: { label: ReactNode; children: ReactNode; className?: string }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  return <HoverCard open={open} onOpenChange={setOpen} openDelay={0} closeDelay={100}>
    <HoverCardTrigger asChild><Button variant="ghost" type="button" className={className} aria-expanded={open} aria-describedby={open ? id : undefined}
      onClick={() => setOpen(true)}>{label}</Button></HoverCardTrigger>
    <HoverCardContent id={id} className="chat-detail-hint">{children}</HoverCardContent>
  </HoverCard>;
}
