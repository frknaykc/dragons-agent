// Adapted from shadcn/ui radix-rhea (MIT). See PROVENANCE.md and LICENSE.shadcn.
import type * as React from "react";
import { Slot } from "radix-ui";

export function Item({
  className,
  variant = "default",
  size = "default",
  asChild = false,
  ...props
}: React.ComponentProps<"div"> &
  { variant?: "default" | "ghost"; size?: "default" | "icon-xs"; orientation?: "horizontal" | "vertical" } & { asChild?: boolean }) {
  const Comp = asChild ? Slot.Root : "div"
  return (
    <Comp
      data-slot="item"
      data-variant={variant}
      data-size={size}
      className={className}
      {...props}
    />
  )
}

export function ItemDescription({ className, ...props }: React.ComponentProps<"p">) {
  return (
    <p
      data-slot="item-description"
      className={className}
      {...props}
    />
  )
}
