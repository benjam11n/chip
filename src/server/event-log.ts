import { isAutomatic } from "~/engine/events.ts";
import type { LogEvent } from "~/engine/types.ts";
import { MAX_EVENTS } from "~/shared/log.ts";
import type { LogEntry } from "~/shared/protocol.ts";

/** Adds what one command did to the log, newest first, and drops the oldest events past the limit. */
export function recordEvents(log: LogEntry[], events: LogEvent[], actor: string) {
  for (const event of events) {
    const by = isAutomatic(event) ? undefined : actor;
    log.unshift({ id: (log[0]?.id ?? 0) + 1, event, by });
  }
  if (log.length > MAX_EVENTS) log.length = MAX_EVENTS;
}
