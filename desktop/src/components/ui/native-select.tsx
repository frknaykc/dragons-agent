// Adapted from shadcn/ui radix-rhea (MIT). See PROVENANCE.md and LICENSE.shadcn.
import type { ComponentProps } from "react";

// Keep the platform picker, arrow, label association and controller-owned option list.
export function NativeSelect({ size = "default", ...props }: Omit<ComponentProps<"select">, "size"> & {
  size?: "default" | "sm";
}) {
  return <select data-slot="native-select" data-size={size} {...props} />;
}

export function NativeSelectOption(props: ComponentProps<"option">) {
  return <option data-slot="native-select-option" {...props} />;
}
