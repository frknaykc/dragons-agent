// Adapted from shadcn/ui radix-rhea (MIT). See PROVENANCE.md and LICENSE.shadcn.
import type * as React from "react";
import { DropdownMenu as DropdownMenuPrimitive } from "radix-ui";
import { DialogPortalContainerContext, useDialogPortalContainer } from "./dialog.js";

export function DropdownMenu({
  ...props
}: React.ComponentProps<typeof DropdownMenuPrimitive.Root>) {
  return <DropdownMenuPrimitive.Root data-slot="dropdown-menu" {...props} />
}

export function DropdownMenuTrigger({
  ...props
}: React.ComponentProps<typeof DropdownMenuPrimitive.Trigger>) {
  return (
    <DropdownMenuPrimitive.Trigger
      data-slot="dropdown-menu-trigger"
      {...props}
    />
  )
}

export function DropdownMenuContent({
  container,
  collisionBoundary,
  className,
  align = "start",
  sideOffset = 4,
  ...props
}: React.ComponentProps<typeof DropdownMenuPrimitive.Content> & { container?: HTMLElement | null }) {
  const portalContainer = useDialogPortalContainer(container);
  if (portalContainer === null) return null;
  return (
    <DialogPortalContainerContext.Provider value={portalContainer}>
      <DropdownMenuPrimitive.Portal container={portalContainer}>
        <DropdownMenuPrimitive.Content
          data-slot="dropdown-menu-content"
          collisionBoundary={collisionBoundary ?? portalContainer}
          sideOffset={sideOffset}
          align={align}
          className={className}
          {...props}
        />
      </DropdownMenuPrimitive.Portal>
    </DialogPortalContainerContext.Provider>
  )
}

export function DropdownMenuItem({
  className,
  inset,
  variant = "default",
  ...props
}: React.ComponentProps<typeof DropdownMenuPrimitive.Item> & {
  inset?: boolean
  variant?: "default" | "destructive"
}) {
  return (
    <DropdownMenuPrimitive.Item
      data-slot="dropdown-menu-item"
      data-inset={inset}
      data-variant={variant}
      className={className}
      {...props}
    />
  )
}

export function DropdownMenuGroup(props: React.ComponentProps<typeof DropdownMenuPrimitive.Group>) {
  return <DropdownMenuPrimitive.Group data-slot="dropdown-menu-group" {...props} />;
}

export function DropdownMenuSeparator(props: React.ComponentProps<typeof DropdownMenuPrimitive.Separator>) {
  return <DropdownMenuPrimitive.Separator data-slot="dropdown-menu-separator" {...props} />;
}

export function DropdownMenuSub(props: React.ComponentProps<typeof DropdownMenuPrimitive.Sub>) {
  return <DropdownMenuPrimitive.Sub data-slot="dropdown-menu-sub" {...props} />;
}

export function DropdownMenuSubTrigger(props: React.ComponentProps<typeof DropdownMenuPrimitive.SubTrigger>) {
  return <DropdownMenuPrimitive.SubTrigger data-slot="dropdown-menu-sub-trigger" {...props} />;
}

export function DropdownMenuSubContent({ container, collisionBoundary, ...props }:
  React.ComponentProps<typeof DropdownMenuPrimitive.SubContent> & { container?: HTMLElement | null }) {
  const portalContainer = useDialogPortalContainer(container);
  if (portalContainer === null) return null;
  return (
    <DialogPortalContainerContext.Provider value={portalContainer}>
      <DropdownMenuPrimitive.Portal container={portalContainer}>
        <DropdownMenuPrimitive.SubContent data-slot="dropdown-menu-sub-content" collisionBoundary={collisionBoundary ?? portalContainer} {...props} />
      </DropdownMenuPrimitive.Portal>
    </DialogPortalContainerContext.Provider>
  );
}
