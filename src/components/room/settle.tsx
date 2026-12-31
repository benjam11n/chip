import type { ReactNode } from "react";

import { useSettled } from "~/hooks/use-settled.ts";

/** Ignores taps for a moment after appearing. Give it a new `key` whenever its buttons change. */
export function Settle({ children }: { children: ReactNode }) {
  const settled = useSettled();
  return (
    <div className="transition-opacity inert:opacity-50" inert={!settled}>
      {children}
    </div>
  );
}
