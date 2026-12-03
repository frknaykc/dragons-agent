// Adapted from shadcn/ui radix-rhea (MIT). See PROVENANCE.md and LICENSE.shadcn.
import type * as React from "react";
import { Slot } from "radix-ui";
import { Input } from "./input.js";
import { Textarea } from "./textarea.js";

// Labels keep their native click-to-focus behavior when they are the slotted group element.
export function InputGroup({ asChild = false, ...props }: React.ComponentProps<"div"> & { asChild?: boolean }) {
  const Comp = asChild ? Slot.Root : "div";
  return <Comp data-slot="input-group" role={asChild ? undefined : "group"} {...props} />;
}

export function InputGroupInput({
  className,
  ...props
}: React.ComponentProps<"input">) {
  return (
    <Input
      data-slot="input-group-control"
      className={className}
      {...props}
    />
  )
}

export function InputGroupTextarea({
  className,
  ...props
}: React.ComponentProps<"textarea">) {
  return (
    <Textarea
      data-slot="input-group-control"
      className={className}
      {...props}
    />
  )
}
