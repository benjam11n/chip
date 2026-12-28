import { useEffect, useEffectEvent } from "react";

/** Runs a handler per key, except while typing or in a dialog. */
export function useHotkeys(keys: Record<string, (() => void) | undefined>) {
  const onKey = useEffectEvent((event: KeyboardEvent) => {
    if (!(event.target instanceof Element)) return;
    if (event.metaKey || event.ctrlKey || event.altKey || event.repeat) return;
    if (event.target.closest("[role=dialog]")) return;
    if (event.key !== "Escape" && event.target.closest("input, textarea")) return;
    // Enter on a focused button or link already means "press this one".
    if (event.key === "Enter" && event.target.closest("button, a")) return;
    const run = keys[event.key.toLowerCase()];
    if (!run) return;
    event.preventDefault();
    run();
  });
  useEffect(() => {
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
}
