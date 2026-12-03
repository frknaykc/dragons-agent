// Adapted from shadcn/ui radix-rhea (MIT). See PROVENANCE.md and LICENSE.shadcn.
import { createContext, useContext, useState, type ComponentProps } from "react";
import { Dialog as Primitive, Slot } from "radix-ui";
import { Button } from "./button.js";

// undefined uses the body; null waits for the owning dialog to mount.
export const DialogPortalContainerContext = createContext<HTMLElement | null | undefined>(undefined);

export function useDialogPortalContainer(container?: HTMLElement | null) {
  const inherited = useContext(DialogPortalContainerContext);
  return container === undefined ? inherited : container ?? undefined;
}

export function Dialog(props: ComponentProps<typeof Primitive.Root>) {
  return <Primitive.Root data-slot="dialog" {...props} />;
}

export function DialogTrigger(props: ComponentProps<typeof Primitive.Trigger>) {
  return <Primitive.Trigger data-slot="dialog-trigger" {...props} />;
}

export function DialogTitle(props: ComponentProps<typeof Primitive.Title>) {
  return <Primitive.Title data-slot="dialog-title" {...props} />;
}

export function DialogDescription(props: ComponentProps<typeof Primitive.Description>) {
  return <Primitive.Description data-slot="dialog-description" {...props} />;
}

export function DialogClose({ asChild, variant = "outline", size, ...props }:
  ComponentProps<typeof Primitive.Close> & Pick<ComponentProps<typeof Button>, "variant" | "size">) {
  if (asChild) return <Primitive.Close asChild data-slot="dialog-close" {...props} />;
  return <Button asChild variant={variant} size={size}><Primitive.Close data-slot="dialog-close" {...props} /></Button>;
}

export function DialogContent({
  overlayClassName = "dialog-overlay",
  layout = "center",
  ...props
}: ComponentProps<typeof Primitive.Content> & { overlayClassName?: string; layout?: "center" | "fullscreen" }) {
  const [container, setContainer] = useState<HTMLElement | null>(null);
  return (
    <DialogPortalContainerContext.Provider value={container}>
      <Primitive.Portal>
        <Primitive.Overlay data-slot="dialog-overlay" className={overlayClassName} />
        <Slot.Root ref={setContainer}>
          <Primitive.Content data-slot="dialog-content" data-layout={layout} {...props} />
        </Slot.Root>
      </Primitive.Portal>
    </DialogPortalContainerContext.Provider>
  );
}
