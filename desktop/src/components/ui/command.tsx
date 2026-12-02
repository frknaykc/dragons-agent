// Adapted from shadcn/ui radix-rhea (MIT). See PROVENANCE.md and LICENSE.shadcn.
import type { ComponentProps } from "react";
import { Command as Primitive } from "cmdk";

export function Command(props: ComponentProps<typeof Primitive>) {
  return <Primitive data-slot="command" {...props} />;
}

export function CommandInput(props: ComponentProps<typeof Primitive.Input>) {
  return <Primitive.Input data-slot="command-input" {...props} />;
}

export function CommandList(props: ComponentProps<typeof Primitive.List>) {
  return <Primitive.List data-slot="command-list" {...props} />;
}

export function CommandEmpty(props: ComponentProps<typeof Primitive.Empty>) {
  return <Primitive.Empty data-slot="command-empty" {...props} />;
}

export function CommandGroup(props: ComponentProps<typeof Primitive.Group>) {
  return <Primitive.Group data-slot="command-group" {...props} />;
}

export function CommandItem(props: ComponentProps<typeof Primitive.Item>) {
  return <Primitive.Item data-slot="command-item" {...props} />;
}
