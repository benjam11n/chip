import { expect, type Page, test } from "@playwright/test";

import type { Command } from "../src/engine/types.ts";
import type { ClientMessage, ServerMessage } from "../src/shared/protocol.ts";
import {
  editPlayer,
  join,
  openTable,
  panel,
  phone,
  potShows,
  press,
  shows,
  takeSeat,
} from "./support.ts";

/** Hold the outgoing move until another phone confirms the competing move. */
async function holdCommand(page: Page, matches: (command: Command) => boolean) {
  const held = Promise.withResolvers<() => void>();
  await page.routeWebSocket(/\/ws\//, (socket) => {
    const server = socket.connectToServer();
    socket.onMessage((data) => {
      if (data !== "ping") {
        const message: ClientMessage = JSON.parse(String(data));
        if (message.type === "command" && matches(message.command)) {
          held.resolve(() => server.send(data));
          return;
        }
      }
      server.send(data);
    });
  });
  return held;
}

test("a call crossing a raise pays only the agreed amount until the player confirms the difference", async ({
  browser,
}) => {
  const { page: ana, code } = await openTable(browser);
  const ben = await phone(browser);
  const held = await holdCommand(
    ben,
    (command) =>
      command.type === "act" && command.action.type === "call" && command.action.to === 10,
  );
  await takeSeat(ben, code, "Ben");
  const cat = await join(browser, code, "Cat");
  await press(ana, "Deal hand 1");
  await press(ben, "Call 5");
  const release = await held.promise;
  await press(ana, "Raise");
  await ana.getByLabel("Bet amount").fill("100");
  await press(ana, "Raise to 100");
  // The third phone sees only confirmed changes. Ben's call is still in flight.
  await potShows(cat, 115);
  release();
  await potShows(cat, 120);
  await shows(ben, 990);
  await press(cat, "Call 90");
  await potShows(ben, 210);
  await press(ben, "Call 90");
  await expect(ana.getByText("Flop", { exact: true })).toBeVisible();
  await potShows(ana, 300);
  await shows(ben, 900);
});

test("losing the reply to a committed buy-in recovers exactly one purchase", async ({
  browser,
}) => {
  const { page: ana, code } = await openTable(browser);
  const ben = await phone(browser);
  let purchase: string | undefined;
  let dropped = false;
  const recovered = Promise.withResolvers<void>();
  await ben.routeWebSocket(/\/ws\//, (socket) => {
    const server = socket.connectToServer();
    const reconnecting = dropped;
    socket.onMessage((data) => {
      if (data !== "ping") {
        const message: ClientMessage = JSON.parse(String(data));
        if (message.type === "command" && message.command.type === "buyIn") purchase = message.id;
      }
      server.send(data);
    });
    server.onMessage((data) => {
      if (data !== "pong") {
        const message: ServerMessage = JSON.parse(String(data));
        if (message.type === "state" && !dropped && message.ack === purchase) {
          dropped = true;
          void socket.close();
          return;
        }
        if (message.type === "state" && reconnecting) recovered.resolve();
      }
      socket.send(data);
    });
  });
  await takeSeat(ben, code, "Ben");
  const row = await editPlayer(ben, "Ben");
  await row.getByRole("button", { name: "Buy 1,000 chips" }).click();
  await recovered.promise;
  await expect(row).toContainText("Buy-in 2,000");
  await ben.getByRole("button", { name: "Close" }).click();
  await expect(panel(ben).getByText("Reconnecting…")).toBeHidden();
  await press(ana, "Deal hand 1");
  await shows(ben, 1990);
  await ben.reload();
  await shows(ben, 1990);
  await potShows(ben, 15);
});

test("two phones awarding the same pot cannot pay it twice", async ({ browser }) => {
  const { page: ana, code } = await openTable(browser);
  const ben = await phone(browser);
  const held = await holdCommand(ben, (command) => command.type === "award");
  await takeSeat(ben, code, "Ben");
  await press(ana, "Deal hand 1");
  await press(ana, "Raise");
  await press(ana, /^All in$/);
  await press(ana, "All in 1,000");
  await press(ben, "Call 990");

  await press(ben, "You");
  await press(ben, "Award 2,000 to you");
  const release = await held.promise;
  await shows(ben, 2000);
  await press(ana, "You");
  await press(ana, "Award 2,000 to you");
  // Ben's optimistic win is replaced by Ana's confirmed payout.
  await shows(ben, 0);
  release();
  await expect(ben.getByText(/no pot to award/).first()).toBeVisible();
  await ben.reload();
  await shows(ben, 0);
  await shows(ana, 2000);
  await expect(panel(ben).getByRole("button", { name: "Buy 1,000 chips" })).toBeVisible();
});

test("a hand survives the server going to sleep between moves", async ({ browser }) => {
  test.setTimeout(60_000);
  const { page: ana, code } = await openTable(browser);
  const ben = await join(browser, code, "Ben");
  await press(ana, "Deal hand 1");
  await press(ana, "Call 5");
  await potShows(ben, 20);
  // Workers drops an idle table from memory after 10 seconds, so the next move has to load it.
  await ben.waitForTimeout(15_000);
  await press(ben, "Check");
  await expect(ana.getByText("Flop", { exact: true })).toBeVisible();
  await press(ana, "Undo last");
  await expect(ben.getByText("Before the flop")).toBeVisible();
  await shows(ben, 990);
  await potShows(ben, 20);
});

test("a reconnecting phone is sent only the history it missed, and ends up with all of it", async ({
  browser,
}) => {
  const { page: ana, code } = await openTable(browser);
  const ben = await phone(browser);
  await ben.setViewportSize({ width: 1280, height: 720 });
  let away = false;
  let drop = async () => {};
  let firstReply: ServerMessage | undefined;
  await ben.routeWebSocket(/\/ws\//, (socket) => {
    if (away) return void socket.close();
    firstReply = undefined;
    drop = () => socket.close();
    socket.connectToServer().onMessage((data) => {
      if (data !== "pong") firstReply ??= JSON.parse(String(data)) as ServerMessage;
      socket.send(data);
    });
  });
  await takeSeat(ben, code, "Ben");
  await press(ana, "Deal hand 1");
  await potShows(ben, 15);

  away = true;
  await drop();
  await expect(ben.getByText("Reconnecting…")).toBeVisible();
  await press(ana, "Fold");
  await shows(ana, 995);
  away = false;
  await shows(ben, 1005);

  if (firstReply?.type !== "state") throw new Error("Expected the table");
  // Ana folded, Ben got back what nobody matched, and Ben won the pot.
  expect(firstReply.log.map((entry) => entry.event.kind)).toEqual(["won", "returned", "folded"]);
  await ben.getByRole("tab", { name: "History" }).click();
  await ana.setViewportSize({ width: 1280, height: 720 });
  await ana.getByRole("tab", { name: "History" }).click();
  const history = (page: Page) => page.getByRole("tabpanel", { name: "History" });
  await expect(history(ben)).toContainText("Ana sat down");
  await expect(history(ben)).toHaveText((await history(ana).textContent()) ?? "");
});

test("a page from before phones kept their own history is still sent everything", async ({
  browser,
}) => {
  const { page: ana, code } = await openTable(browser);
  const old = await phone(browser);
  const received: ServerMessage[] = [];
  await old.routeWebSocket(/\/ws\//, (socket) => {
    const server = socket.connectToServer();
    socket.onMessage((data) => {
      const message = data === "ping" ? undefined : JSON.parse(String(data));
      // Such a page doesn't say what it has already seen.
      if (message) delete message.since;
      server.send(message ? JSON.stringify(message) : data);
    });
    server.onMessage((data) => {
      if (data !== "pong") received.push(JSON.parse(String(data)));
      socket.send(data);
    });
  });
  await takeSeat(old, code, "Old");
  const cat = await join(browser, code, "Cat");
  await press(ana, "Deal hand 1");
  await cat.close();
  await press(ana, "Fold");
  await shows(old, 995);
  await expect
    .poll(() => received.at(-1)?.type === "state" && received.at(-1))
    .toMatchObject({ log: expect.arrayContaining([expect.objectContaining({ id: 1 })]) });
  for (const message of received) {
    if (message.type !== "state") throw new Error(`An old page can't read "${message.type}"`);
    expect(message.log.map((entry) => entry.id)).toEqual(
      Array.from(message.log, (_, i) => message.log.length - i),
    );
  }
});

test("a connection that never opens is given up on and tried again", async ({ browser }) => {
  const { code } = await openTable(browser);
  const ben = await phone(browser);
  let attempts = 0;
  await ben.routeWebSocket(/\/ws\//, async (socket) => {
    // The page's socket doesn't open until this returns.
    if (++attempts === 1) await new Promise(() => {});
    socket.connectToServer();
  });
  await ben.goto(`/t/${code}`);
  await expect(ben.getByText("Finding your seat…")).toBeVisible();
  await expect(ben.getByRole("button", { name: "Take a seat" })).toBeVisible({ timeout: 10_000 });
  expect(attempts).toBe(2);
});
