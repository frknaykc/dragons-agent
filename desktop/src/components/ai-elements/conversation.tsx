import { useStore } from "@nanostores/react";
import { MessagePrimitive } from "@assistant-ui/react";
import { GitBranch } from "lucide-react";
import type { ReactNode, RefObject } from "react";
import { AlertDialogTrigger } from "../ui/alert-dialog.js";
import { presentation } from "../../presentation.js";
import { MessageScrollerViewport } from "../ui/message-scroller.js";
import { Message as MessageFrame } from "../ui/message.js";
import { BubbleContent } from "../ui/bubble.js";
import { Marker, MarkerIcon } from "../ui/marker.js";
import { Button } from "../ui/button.js";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "../ui/tooltip.js";

export function Chat({ viewport, children }: { viewport: RefObject<HTMLElement | null>; children: ReactNode }) {
  const lifecycle = useStore(presentation.sessionLifecycle);
  return <MessageScrollerViewport viewport={viewport} lifecycle={lifecycle}>{children}</MessageScrollerViewport>;
}

/** The adapter's message provider still owns the one ordered row and its ID. */
export function Message({ id, role, dir, body, children }: {
  id: string; role: "user" | "assistant"; dir: string; body: ReactNode; children: ReactNode;
}) {
  return <MessagePrimitive.Root asChild><MessageFrame id={id} tabIndex={-1} className={`chat-message ${role}`} dir={dir}
    role="group" aria-label={role === "user" ? "Your message" : "Assistant response"} align={role === "user" ? "end" : "start"}
    data-scroll-anchor={role === "user" || undefined} data-message-id={id}>
    <BubbleContent>{body}</BubbleContent>{children}
  </MessageFrame></MessagePrimitive.Root>;
}

/** Only rendered inside a live, verified prefix consent dialog. No authority of its own. */
export function Checkpoint() {
  return <TooltipProvider delayDuration={400}><Tooltip><TooltipTrigger asChild><AlertDialogTrigger asChild>
    <Marker asChild><Button variant="ghost" type="button" aria-label="Branch from this message"><MarkerIcon><GitBranch size="var(--icon-sm)" /></MarkerIcon></Button></Marker>
  </AlertDialogTrigger></TooltipTrigger><TooltipContent>Branch from this verified message</TooltipContent></Tooltip></TooltipProvider>;
}
