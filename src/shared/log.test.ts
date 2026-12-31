import { expect, test } from "vite-plus/test";

import { entriesAfter, MAX_EVENTS, mergeLog } from "./log.ts";
import type { LogEntry } from "./protocol.ts";

/** Newest first, like the real log. */
const entries = (newest: number, oldest: number): LogEntry[] =>
  Array.from({ length: newest - oldest + 1 }, (_, i) => ({
    id: newest - i,
    event: { kind: "dealt", amount: newest - i },
  }));

test("whatever a phone last saw, the entries it is sent rebuild the whole log", () => {
  for (const newest of [0, 1, 5, MAX_EVENTS, MAX_EVENTS + 700]) {
    const log = entries(newest, Math.max(1, newest - MAX_EVENTS + 1));
    for (const seen of [0, 1, 4, 690, 700, MAX_EVENTS, newest - 1, newest]) {
      if (seen < 0 || seen > newest) continue;
      const had = entries(seen, Math.max(1, seen - MAX_EVENTS + 1));
      const sent = entriesAfter(log, seen);
      expect(sent).toHaveLength(Math.min(newest - seen, MAX_EVENTS));
      expect(mergeLog(had, sent)).toEqual(log);
      expect(mergeLog(mergeLog(had, sent), sent)).toEqual(log);
    }
  }
});

test("a phone that remembers more than the server has starts again from the server's log", () => {
  const log = entries(3, 1);
  expect(mergeLog(entries(9, 1), entriesAfter(log, 9))).toEqual(log);
});
