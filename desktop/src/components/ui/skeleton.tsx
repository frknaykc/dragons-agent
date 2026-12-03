// Adapted from shadcn/ui radix-rhea (MIT). See PROVENANCE.md and LICENSE.shadcn.
import type { ComponentProps } from "react";

export function Skeleton(props: ComponentProps<"div">) {
  return <div data-slot="skeleton" aria-hidden="true" {...props} />;
}
