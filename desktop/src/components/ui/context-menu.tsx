// Adapted from shadcn/ui radix-rhea (MIT). See PROVENANCE.md and LICENSE.shadcn.
import type { ComponentProps } from "react";
import { ContextMenu as Primitive } from "radix-ui";
import { DialogPortalContainerContext, useDialogPortalContainer } from "./dialog.js";

export function ContextMenu(props: ComponentProps<typeof Primitive.Root>) {
  return <Primitive.Root data-slot="context-menu" {...props} />;
}

export function ContextMenuTrigger(props: ComponentProps<typeof Primitive.Trigger>) {
  return <Primitive.Trigger data-slot="context-menu-trigger" {...props} />;
}

export function ContextMenuGroup(props: ComponentProps<typeof Primitive.Group>) {
  return <Primitive.Group data-slot="context-menu-group" {...props} />;
}

export function ContextMenuItem({ variant = "default", ...props }: ComponentProps<typeof Primitive.Item> & { variant?: "default" | "destructive" }) {
  return <Primitive.Item data-slot="context-menu-item" data-variant={variant} {...props} />;
}

export function ContextMenuContent({ container, collisionBoundary, ...props }:
  ComponentProps<typeof Primitive.Content> & { container?: HTMLElement | null }) {
  const portalContainer = useDialogPortalContainer(container);
  if (portalContainer === null) return null;
  return (
    <DialogPortalContainerContext.Provider value={portalContainer}>
      <Primitive.Portal container={portalContainer}>
        <Primitive.Content data-slot="context-menu-content" collisionBoundary={collisionBoundary ?? portalContainer} {...props} />
      </Primitive.Portal>
    </DialogPortalContainerContext.Provider>
  );
}

export function ContextMenuSeparator(props: ComponentProps<typeof Primitive.Separator>) {
  return <Primitive.Separator data-slot="context-menu-separator" {...props} />;
}

export function ContextMenuSub(props: ComponentProps<typeof Primitive.Sub>) {
  return <Primitive.Sub {...props} />;
}

export function ContextMenuSubTrigger(props: ComponentProps<typeof Primitive.SubTrigger>) {
  return <Primitive.SubTrigger data-slot="context-menu-sub-trigger" {...props} />;
}

export function ContextMenuSubContent({ container, collisionBoundary, ...props }:
  ComponentProps<typeof Primitive.SubContent> & { container?: HTMLElement | null }) {
  const portalContainer = useDialogPortalContainer(container);
  if (portalContainer === null) return null;
  return (
    <DialogPortalContainerContext.Provider value={portalContainer}>
      <Primitive.Portal container={portalContainer}>
        <Primitive.SubContent data-slot="context-menu-sub-content" collisionBoundary={collisionBoundary ?? portalContainer} {...props} />
      </Primitive.Portal>
    </DialogPortalContainerContext.Provider>
  );
}
