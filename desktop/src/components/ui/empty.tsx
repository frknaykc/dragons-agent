// Adapted from shadcn/ui radix-rhea (MIT). See PROVENANCE.md and LICENSE.shadcn.
import type { ComponentProps, ReactNode } from "react";
import type { LucideIcon } from "lucide-react";

export function Empty({ size = "default", ...props }: ComponentProps<"div"> & { size?: "default" | "compact" }) {
  return <div data-slot="empty" data-size={size} {...props} />;
}

export function EmptyHeader(props: ComponentProps<"div">) {
  return <div data-slot="empty-header" {...props} />;
}

export function EmptyTitle(props: ComponentProps<"h3">) {
  return <h3 data-slot="empty-title" {...props} />;
}

export function EmptyDescription(props: ComponentProps<"p">) {
  return <p data-slot="empty-description" {...props} />;
}

export function EmptyMedia(props: ComponentProps<"div">) {
  return <div data-slot="empty-icon" aria-hidden="true" {...props} />;
}

export function EmptyContent(props: ComponentProps<"div">) {
  return <div data-slot="empty-content" {...props} />;
}

type EmptyStateProps = Omit<ComponentProps<typeof Empty>, "title"> & {
  title?: string;
  description?: string;
  icon?: LucideIcon;
  announce?: boolean;
  children?: ReactNode;
};

export function EmptyState({ title, description, icon: Icon, announce, children, ...props }: EmptyStateProps) {
  return <Empty {...props}>
    {(Icon || title || description || announce) && <EmptyHeader role={announce ? "status" : undefined}>
      {Icon && <EmptyMedia><Icon aria-hidden="true" /></EmptyMedia>}
      {title && <EmptyTitle>{title}</EmptyTitle>}
      {description && <EmptyDescription>{description}</EmptyDescription>}
    </EmptyHeader>}
    {children && <EmptyContent>{children}</EmptyContent>}
  </Empty>;
}
