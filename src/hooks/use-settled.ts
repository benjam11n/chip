import { useEffect, useState } from "react";

/** Long enough to stop a double tap, too short to notice while the next card is dealt. */
const SETTLE_MS = 500;

/**
 * False for a moment after appearing. New choices land right under the thumb that made the last
 * one, or replace a call with a dearer one as someone raises.
 */
export function useSettled() {
  const [settled, setSettled] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(true), SETTLE_MS);
    return () => clearTimeout(timer);
  }, []);
  return settled;
}
