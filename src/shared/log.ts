import type { LogEntry } from "./protocol.ts";

/** How much history a table keeps. */
export const MAX_EVENTS = 1000;

/** The entries newer than `since`, or all of them for someone who can't have seen this log. */
export function entriesAfter(log: LogEntry[], since: number): LogEntry[] {
  if (since > (log[0]?.id ?? 0)) return log;
  const seen = log.findIndex((entry) => entry.id <= since);
  return seen === -1 ? log : log.slice(0, seen);
}

/** Puts newly received entries on top of the ones already here. Receiving one twice is harmless. */
export function mergeLog(log: LogEntry[], received: LogEntry[]): LogEntry[] {
  const oldest = received.at(-1)?.id;
  if (oldest === undefined) return log;
  return [...received, ...log.filter((entry) => entry.id < oldest)].slice(0, MAX_EVENTS);
}
