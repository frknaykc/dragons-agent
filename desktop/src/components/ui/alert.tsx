// Adapted from shadcn/ui radix-rhea (MIT). See PROVENANCE.md and LICENSE.shadcn.
import type { ComponentProps } from "react";
import { CircleAlert, CircleCheck, Info, TriangleAlert } from "lucide-react";

const icons = { default: Info, destructive: CircleAlert, warning: TriangleAlert, success: CircleCheck };
type AlertVariant = keyof typeof icons;
type AlertProps = ComponentProps<"div"> & { variant?: AlertVariant };

export function Alert({ variant = "default", ...props }: AlertProps) {
  return <div data-slot="alert" data-variant={variant} role={variant === "destructive" ? "alert" : "status"} {...props} />;
}

export function AlertDescription(props: ComponentProps<"div">) {
  return <div data-slot="alert-description" {...props} />;
}

export function FeedbackMessage({ variant = "default", descriptionId, children, ...props }: AlertProps & { descriptionId?: string }) {
  const Icon = icons[variant];
  return <Alert variant={variant} {...props}>
    <Icon aria-hidden="true" />
    <AlertDescription id={descriptionId}>{children}</AlertDescription>
  </Alert>;
}
