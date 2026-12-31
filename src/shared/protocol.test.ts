import { expect, test } from "vite-plus/test";

import { newTableSchema } from "./protocol.ts";

const table = {
  token: "5f0c3f0e-6a55-4c1b-9d0e-2f8a1b7c4d3e",
  hostName: "Ana",
  name: "Poker night",
  smallBlind: 5,
  bigBlind: 10,
  buyIn: 1000,
};

test("the server refuses unplayable stakes, whatever the form allowed", () => {
  expect(newTableSchema.safeParse(table).success).toBe(true);
  for (const stakes of [{ smallBlind: 20 }, { buyIn: 9 }, { bigBlind: 0 }, { buyIn: 10.5 }]) {
    expect(newTableSchema.safeParse({ ...table, ...stakes }).success).toBe(false);
  }
});
