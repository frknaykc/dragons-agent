// Adapted from shadcn/ui radix-rhea (MIT). See PROVENANCE.md and LICENSE.shadcn.
import type { ComponentProps } from "react";
import { Slot } from "radix-ui";

export function Badge({ variant = "default", asChild = false, ...props }: ComponentProps<"span"> & {
  variant?: "default" | "secondary" | "outline" | "destructive" | "ghost" | "success" | "warning";
  asChild?: boolean;
}) {
  const Comp = asChild ? Slot.Root : "span";
  return <Comp data-slot="badge" data-variant={variant} {...props} />;
}
