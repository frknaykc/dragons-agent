// Adapted from shadcn/ui radix-rhea (MIT). See PROVENANCE.md and LICENSE.shadcn.
import type { ComponentProps } from "react";
import { Progress as ProgressPrimitive } from "radix-ui";

export function Progress({ value, max = 100, ...props }: ComponentProps<typeof ProgressPrimitive.Root>) {
  const maximum = Number.isFinite(max) && max > 0 ? max : 100;
  const measured = typeof value === "number" && value >= 0 && value <= maximum ? value : null;
  return <ProgressPrimitive.Root data-slot="progress" max={maximum} value={measured} {...props}>
    <ProgressPrimitive.Indicator data-slot="progress-indicator"
      style={measured === null ? undefined : { transform: `translateX(-${100 - 100 * measured / maximum}%)` }} />
  </ProgressPrimitive.Root>;
}
