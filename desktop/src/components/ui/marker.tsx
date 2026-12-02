// Adapted from shadcn/ui radix-rhea (MIT). See PROVENANCE.md and LICENSE.shadcn.
import type * as React from "react";
import { Slot } from "radix-ui";

export function Marker({
  className,
  variant = "default",
  asChild = false,
  ...props
}: React.ComponentProps<"div"> &
  { variant?: "default" | "ghost"; size?: "default" | "icon-xs"; orientation?: "horizontal" | "vertical" } & {
    asChild?: boolean
  }) {
  const Comp = asChild ? Slot.Root : "div"

  return (
    <Comp
      data-slot="marker"
      data-variant={variant}
      className={className}
      {...props}
    />
  )
}

export function MarkerIcon({ className, ...props }: React.ComponentProps<"span">) {
  return (
    <span
      data-slot="marker-icon"
      aria-hidden="true"
      className={className}
      {...props}
    />
  )
}
