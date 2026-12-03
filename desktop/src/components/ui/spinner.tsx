// Adapted from shadcn/ui radix-rhea (MIT). See PROVENANCE.md and LICENSE.shadcn.
import type { ComponentProps } from "react";
import { Loader2 } from "lucide-react";
import { Skeleton } from "./skeleton.js";

export function Spinner(props: ComponentProps<"svg">) {
  return <Loader2 data-slot="spinner" role="status" aria-label="Loading" {...props} />;
}

export function LoadingStatus({ children, skeleton = false, ...props }: ComponentProps<"div"> & { skeleton?: boolean }) {
  return <div data-slot="loading-status" role="status" {...props}>
    {skeleton ? <Skeleton /> : <Spinner aria-hidden="true" />}
    {children}
  </div>;
}
