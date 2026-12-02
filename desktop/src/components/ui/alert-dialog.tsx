// Adapted from shadcn/ui radix-rhea (MIT). See PROVENANCE.md and LICENSE.shadcn.
import { useRef, type ComponentProps, type ReactNode } from "react";
import { AlertDialog as Primitive } from "radix-ui";
import { Button } from "./button.js";

export function AlertDialog(props: ComponentProps<typeof Primitive.Root>) {
  return <Primitive.Root data-slot="alert-dialog" {...props} />;
}

export function AlertDialogTrigger(props: ComponentProps<typeof Primitive.Trigger>) {
  return <Primitive.Trigger data-slot="alert-dialog-trigger" {...props} />;
}

export function AlertDialogTitle(props: ComponentProps<typeof Primitive.Title>) {
  return <Primitive.Title data-slot="alert-dialog-title" {...props} />;
}

export function AlertDialogDescription(props: ComponentProps<typeof Primitive.Description>) {
  return <Primitive.Description data-slot="alert-dialog-description" {...props} />;
}

export function AlertDialogContent({
  overlayClassName = "dialog-overlay",
  ...props
}: ComponentProps<typeof Primitive.Content> & { overlayClassName?: string }) {
  return (
    <Primitive.Portal>
      <Primitive.Overlay data-slot="alert-dialog-overlay" className={overlayClassName} />
      <Primitive.Content data-slot="alert-dialog-content" {...props} />
    </Primitive.Portal>
  );
}

export function AlertDialogAction(props: ComponentProps<typeof Primitive.Action>) {
  return <Button asChild variant="default"><Primitive.Action data-slot="alert-dialog-action" {...props} /></Button>;
}

export function AlertDialogCancel(props: ComponentProps<typeof Primitive.Cancel>) {
  return <Button asChild variant="outline"><Primitive.Cancel data-slot="alert-dialog-cancel" {...props} /></Button>;
}

// A controlled confirmation may be opened by several list or detail actions.
export function ConfirmAction({ open, onOpenChange, title, description, action, cancel, disabled, onConfirm }: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description: ReactNode;
  action: string;
  cancel: string;
  disabled?: boolean;
  onConfirm: () => void;
}) {
  const opener = useRef<HTMLElement | null>(null);
  return <AlertDialog open={open} onOpenChange={onOpenChange}>
    <AlertDialogContent onOpenAutoFocus={() => { opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null; }}
      onCloseAutoFocus={event => {
        if (opener.current?.isConnected) { event.preventDefault(); opener.current.focus(); }
      }}>
      <AlertDialogTitle>{title}</AlertDialogTitle>
      <AlertDialogDescription>{description}</AlertDialogDescription>
      <div className="flex flex-wrap justify-end gap-2">
        <AlertDialogCancel>{cancel}</AlertDialogCancel>
        <AlertDialogAction disabled={disabled} onClick={onConfirm}>{action}</AlertDialogAction>
      </div>
    </AlertDialogContent>
  </AlertDialog>;
}
