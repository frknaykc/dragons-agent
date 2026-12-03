// Adapted from shadcn/ui radix-rhea (MIT). See PROVENANCE.md and LICENSE.shadcn.
import type * as React from "react";
import { Button } from "./button.js";

export function Attachment({
  className,
  state = "idle",
  size = "default",
  orientation = "horizontal",
  ...props
}: React.ComponentProps<"span"> &
  { variant?: "default" | "ghost"; size?: "default" | "icon-xs"; orientation?: "horizontal" | "vertical" } & {
    state?: "idle" | "uploading" | "processing" | "error" | "done"
  }) {
  return (
    <span
      data-slot="attachment"
      data-state={state}
      data-size={size}
      data-orientation={orientation}
      className={className}
      {...props}
    />
  )
}

export function AttachmentTitle({
  className,
  ...props
}: React.ComponentProps<"span">) {
  return (
    <span
      data-slot="attachment-title"
      className={className}
      {...props}
    />
  )
}

export function AttachmentAction({
  className,
  variant,
  size = "icon-xs",
  ...props
}: React.ComponentProps<typeof Button>) {
  return (
    <Button
      data-slot="attachment-action"
      variant={variant ?? "ghost"}
      size={size}
      className={className}
      {...props}
    />
  )
}
