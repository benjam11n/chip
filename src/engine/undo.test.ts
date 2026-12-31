import { describe, expect, test } from "vite-plus/test";

import { apply } from "./apply.ts";
import { waitingOn } from "./hand.ts";
import { act, tableOf } from "./test-support.ts";
import type { Action, Command, Table } from "./types.ts";
import { type Move, rememberMove, takeBack } from "./undo.ts";

/** Three players, Ann on the button. */
function game(...actions: [string, Action][]) {
  let table = tableOf({ ann: 1000, bo: 1000, cy: 1000 });
  let moves: Move[] = [];
  const run = (by: string, command: Command) => {
    const before = table;
    const { table: after, log } = apply(before, command);
    moves = rememberMove(moves, { before, command, by, log });
    table = after;
  };
  run("ann", { type: "deal" });
  for (const [id, action] of actions) {
    run(id, act(table, id, action));
  }
  return { table, moves };
}

const check: Action = { type: "check" };
const fold: Action = { type: "fold" };
const call = (to: number): Action => ({ type: "call", to });
const raise = (to: number): Action => ({ type: "raise", to });
const undo = ({ table, moves }: { table: Table; moves: Move[] }, by: string) =>
  takeBack(moves, table, by);

describe("taking back a move", () => {
  test("keeps what others did since", () => {
    const result = undo(game(["ann", fold], ["bo", call(10)]), "ann");
    expect(result?.table.hand).toMatchObject({ folded: [], bets: { bo: 10, cy: 10 } });
    expect(result && waitingOn(result.table)).toEqual(["cy", "ann"]);
    expect(result?.moves.map((move) => move.by)).toEqual(["ann", "bo"]);
  });

  test("a raise can go until someone answers it", () => {
    expect(undo(game(["ann", raise(40)]), "ann")?.table.hand?.currentBet).toBe(10);
    expect(undo(game(["ann", raise(40)], ["bo", fold]), "ann")).toBeNull();
  });

  test("the last one in can reopen the round, until anyone plays the next", () => {
    const preflop: [string, Action][] = [
      ["ann", call(10)],
      ["bo", call(10)],
      ["cy", check],
    ];
    expect(undo(game(...preflop), "cy")?.table.hand?.street).toBe("preflop");
    expect(undo(game(...preflop, ["bo", check]), "cy")).toBeNull();
  });
});

test("successive take-backs use the corrected history without resurrecting a fold", () => {
  const original = game(["ann", fold], ["bo", call(10)]);
  const first = undo(original, "ann");
  if (!first) throw new Error("Expected to restore Ann");
  const second = undo(first, "bo");
  expect(second).toMatchObject(game());
  expect(original.table.hand?.folded).toEqual(["ann"]);
  expect(original.table.hand?.bets).toEqual({ bo: 10, cy: 10 });
});

test("taking back an unanswered fold reverses the automatic payout and refund", () => {
  const before = game(["ann", raise(100)], ["bo", fold]);
  const finished = game(["ann", raise(100)], ["bo", fold], ["cy", fold]);
  expect(finished.table.hand?.street).toBe("done");
  expect(undo(finished, "cy")).toMatchObject(before);
});

test("a player cannot undo a previous street while another player is deciding", () => {
  const flop = game(["ann", call(10)], ["bo", call(10)], ["cy", check]);
  expect(flop.table.hand?.street).toBe("flop");
  expect(undo(flop, "ann")).toBeNull();
  expect(undo(flop, "bo")).toBeNull();
});

describe("remembering moves", () => {
  const remember = (now: ReturnType<typeof game>, by: string, command: Command) => {
    const { table: after, log } = apply(now.table, command);
    const step = { before: now.table, command, by, log };
    return { table: after, moves: rememberMove(now.moves, step) };
  };

  test("undoing a move never loses chips bought after it", () => {
    const played = game(["ann", call(10)]);
    const bought = remember(played, "bo", { type: "buyIn", playerId: "bo", amount: 500 });
    const bo = undo(bought, "ann")?.table.players.find((p) => p.id === "bo");
    expect(bo).toMatchObject({ boughtIn: 1500, pendingChips: 500 });
    // The table the purchase was made from is left as it was.
    expect(played.moves[0]?.before.players.map((p) => p.boughtIn)).toEqual([1000, 1000, 1000]);
  });

  test("undoing the deal puts chips bought during the hand straight into the stack", () => {
    const bought = remember(game(), "bo", { type: "buyIn", playerId: "bo", amount: 500 });
    const bo = undo(bought, "ann")?.table.players.find((p) => p.id === "bo");
    expect(bo).toMatchObject({ stack: 1500, boughtIn: 1500 });
    expect(bo?.pendingChips).toBeUndefined();
  });

  test("a wrong payout can be undone after the loser rebuys", () => {
    const start = game(["ann", raise(1000)], ["bo", call(1000)], ["cy", fold]);
    const wrong = remember(start, "ann", { type: "award", potIndex: 0, winners: ["ann"] });
    const bought = remember(wrong, "bo", { type: "buyIn", playerId: "bo", amount: 500 });
    const last = bought.moves.at(-1);
    if (!last) throw new Error("Expected the award to be undoable");
    // The purchase waits for the pot, as if it had been made at showdown.
    expect(last.before.players[1]).toMatchObject({ stack: 0, pendingChips: 500, boughtIn: 1500 });
    const right = apply(last.before, { type: "award", potIndex: 0, winners: ["bo"] }).table;
    expect(right.players.map((p) => p.stack)).toEqual([0, 2510, 990]);
  });

  test("a move can be taken back after someone who folded rebuys", () => {
    const folded = game(["ann", call(10)], ["bo", fold]);
    const bought = remember(folded, "bo", { type: "buyIn", playerId: "bo", amount: 500 });
    const table = undo(bought, "ann")?.table;
    expect(table && waitingOn(table)).toEqual(["cy", "ann"]);
    expect(table?.players[1]).toMatchObject({ stack: 995, pendingChips: 500, boughtIn: 1500 });
  });

  test("only the latest 40 moves are kept", () => {
    const { table, moves } = game();
    const full = { table, moves: Array.from({ length: 40 }, () => moves).flat() };
    const next = remember(full, "ann", act(table, "ann", fold)).moves;
    expect(next).toHaveLength(40);
    expect(next.at(-1)?.command).toMatchObject({ type: "act", action: fold });
  });

  test("undoing a move keeps someone sitting out", () => {
    const played = game(["ann", call(10)]);
    const sat = remember(played, "bo", { type: "sitOut", playerId: "bo", value: true });
    expect(undo(sat, "ann")?.table.players.map((p) => p.sittingOut)).toEqual([false, true, false]);
  });

  test("nothing before someone leaves can be undone", () => {
    const played = game(["ann", call(10)]);
    expect(remember(played, "bo", { type: "leave", playerId: "bo" }).moves).toEqual([]);
  });
});
