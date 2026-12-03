import type { ComponentProps } from "react";
import { Toast as ToastPrimitive } from "radix-ui";
import { X } from "lucide-react";
import { Button } from "./button.js";

export const ToastProvider = ToastPrimitive.Provider;

export function Toast({ children, ...props }: ComponentProps<typeof ToastPrimitive.Root>) {
  return <ToastPrimitive.Root data-slot="toast" {...props}>
    <ToastPrimitive.Description>{children}</ToastPrimitive.Description>
    <ToastPrimitive.Close asChild>
      <Button variant="ghost" size="icon-xs" aria-label="Dismiss notification"><X aria-hidden="true" /></Button>
    </ToastPrimitive.Close>
  </ToastPrimitive.Root>;
}

export function ToastViewport() {
  return <ToastPrimitive.Viewport data-slot="toast-viewport" label="Notifications ({hotkey})" />;
}
