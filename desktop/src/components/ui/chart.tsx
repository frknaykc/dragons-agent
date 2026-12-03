// Responsive chart frame adapted from shadcn/ui radix-rhea. Series use the Desktop theme directly.
import type { ComponentProps } from "react";
import { ResponsiveContainer } from "recharts";
import { cn } from "../../lib/utils.js";

type ChartContainerProps = Omit<ComponentProps<"div">, "children"> & {
  children: ComponentProps<typeof ResponsiveContainer>["children"];
};

export function ChartContainer({ className, children, ...props }: ChartContainerProps) {
  return <div data-slot="chart" className={cn("relative min-w-0 text-caption text-muted-foreground", className)} {...props}>
    <ResponsiveContainer width="100%" height="100%" minWidth={0} initialDimension={{ width: 320, height: 200 }}>
      {children}
    </ResponsiveContainer>
  </div>;
}
