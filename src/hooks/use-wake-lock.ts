import { useEffect } from "react";

export function useWakeLock() {
  useEffect(() => {
    let cancelled = false;
    let lock: WakeLockSentinel | undefined;
    const request = async () => {
      if (document.visibilityState !== "visible" || cancelled) return;
      try {
        const next = await navigator.wakeLock?.request("screen");
        if (cancelled) {
          void next?.release();
          return;
        }
        if (lock && lock !== next) void lock.release();
        lock = next;
      } catch {
        // Low battery or unsupported: the phone just sleeps as usual.
      }
    };
    void request();
    document.addEventListener("visibilitychange", request);
    return () => {
      cancelled = true;
      document.removeEventListener("visibilitychange", request);
      void lock?.release();
    };
  }, []);
}
