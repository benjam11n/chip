import { DurableObject } from "cloudflare:workers";

import { apply } from "~/engine/apply.ts";
import { RuleError } from "~/engine/rules.ts";
import { createTable } from "~/engine/table.ts";
import type { Command, SeatCommand, Table } from "~/engine/types.ts";
import { type Move, rememberMove, takeBack } from "~/engine/undo.ts";
import { entriesAfter } from "~/shared/log.ts";
import {
  type ClientMessage,
  clientMessageSchema,
  type LogEntry,
  type NewTable,
  type ServerMessage,
  type Snapshot,
} from "~/shared/protocol.ts";

import { authorize } from "./authorize.ts";
import { recordEvents } from "./event-log.ts";

const IDLE_LIFETIME_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_MESSAGE_LENGTH = 4096;

type SavedRoom = {
  table: Table;
  log: LogEntry[];
  /** Secret device token to player id. Never leaves the server. */
  devices: Record<string, string>;
  /** Recent moves that can still be undone, oldest first. */
  moves: Move[];
};

type Attachment = {
  token: string;
  /** Adds to its own copy of the log. Pages from before that need everything every time. */
  keepsLog?: boolean;
};

/** One poker table. Messages are handled one at a time, so moves can't race each other. */
export class TableRoom extends DurableObject<Env> {
  #room: SavedRoom | undefined;
  /** The newest log entry every connected phone has been sent. */
  #sent = 0;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.#room = ctx.storage.kv.get<SavedRoom>("room");
    this.#sent = this.#room?.log[0]?.id ?? 0;
    // Answers keep-alives without waking the object from hibernation.
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"));
  }

  /** Returns false when the code is already taken. */
  async create({ token, hostName, ...config }: NewTable): Promise<boolean> {
    if (this.#room) return false;
    const hostId = crypto.randomUUID();
    const room: SavedRoom = {
      table: createTable(config, hostId),
      log: [],
      devices: { [token]: hostId },
      moves: [],
    };
    this.#run(room, { type: "seat", playerId: hostId, name: hostName }, hostId);
    this.#room = room;
    await this.#save();
    return true;
  }

  snapshot(): Snapshot | null {
    return this.#room ? this.#snapshot(this.#room) : null;
  }

  override async fetch(request: Request): Promise<Response> {
    if (request.headers.get("Upgrade") !== "websocket") {
      return new Response("Expected a WebSocket", { status: 426 });
    }
    const { 0: client, 1: server } = new WebSocketPair();
    this.ctx.acceptWebSocket(server);
    if (!this.#room) {
      this.#send(server, { type: "gone" });
      server.close(4404, "No such table");
    }
    return new Response(null, { status: 101, webSocket: client });
  }

  override async webSocketMessage(ws: WebSocket, data: string | ArrayBuffer) {
    if (typeof data !== "string" || data.length > MAX_MESSAGE_LENGTH)
      return ws.close(1009, "Too large");
    let message: ClientMessage;
    try {
      message = clientMessageSchema.parse(JSON.parse(data));
    } catch {
      return ws.close(1008, "Bad message");
    }
    if (!this.#room) return this.#send(ws, { type: "gone" });

    if (message.type === "hello") {
      const { token, since } = message;
      ws.serializeAttachment({ token, keepsLog: since !== undefined } satisfies Attachment);
      this.#sendState(ws, this.#room, this.#snapshot(this.#room), since ?? 0);
      return this.#sendOnline({ except: ws });
    }
    try {
      this.#handle(this.#room, ws, message);
    } catch (error) {
      if (!(error instanceof RuleError)) throw error;
      return this.#send(ws, { type: "error", id: message.id, message: error.message });
    }
    await this.#save();
    this.#broadcast({ ws, id: message.id });
  }

  override webSocketClose(ws: WebSocket) {
    this.#sendOnline({ except: ws, closing: true });
  }

  override webSocketError(ws: WebSocket) {
    this.#sendOnline({ except: ws, closing: true });
  }

  override async alarm() {
    if (this.ctx.getWebSockets().length > 0) {
      await this.ctx.storage.setAlarm(Date.now() + IDLE_LIFETIME_MS);
      return;
    }
    this.#room = undefined;
    await this.ctx.storage.deleteAll();
  }

  #handle(room: SavedRoom, ws: WebSocket, message: Exclude<ClientMessage, { type: "hello" }>) {
    const token = this.#tokenOf(ws);
    if (!token) throw new RuleError("Reconnect to the table and try again.");

    if (message.type === "sit") {
      const playerId = room.devices[token] ?? crypto.randomUUID();
      this.#run(room, { type: "seat", playerId, name: message.name }, playerId);
      room.devices[token] = playerId;
      return;
    }

    const actor = this.#playerOf(room, token);
    if (!actor) throw new RuleError("Take a seat first.");
    const isHost = room.table.hostId === actor;

    if (message.type === "seatGuest") {
      if (!isHost) throw new RuleError("Only the host can add players.");
      this.#run(room, { type: "seat", playerId: crypto.randomUUID(), name: message.name }, actor);
    } else if (message.type === "undo") {
      if (!isHost) throw new RuleError("Only the host can undo someone else’s move.");
      const last = room.moves.pop();
      if (!last) throw new RuleError("There’s nothing to undo.");
      recordEvents(room.log, [{ kind: "undone", playerId: actor, original: last.event }], actor);
      room.table = last.before;
    } else if (message.type === "takeBack") {
      const result = takeBack(room.moves, room.table, actor);
      if (!result)
        throw new RuleError("Others have already answered that. Ask the host to undo it.");
      const { table, moves, removed } = result;
      recordEvents(
        room.log,
        [{ kind: "tookBack", playerId: actor, original: removed.event }],
        actor,
      );
      room.table = table;
      room.moves = moves;
    } else {
      authorize(room.table, actor, message.command);
      this.#run(room, message.command, actor);
    }
  }

  #run(room: SavedRoom, command: Command | SeatCommand, actor: string) {
    const before = room.table;
    const { table, log } = apply(before, command);
    const moves = rememberMove(room.moves, { before, command, by: actor, log });
    room.table = table;
    room.moves = moves;
    recordEvents(room.log, log, actor);
  }

  async #save() {
    this.ctx.storage.kv.put("room", this.#room);
    await this.ctx.storage.setAlarm(Date.now() + IDLE_LIFETIME_MS);
  }

  #attachmentOf(ws: WebSocket) {
    return ws.deserializeAttachment() as Attachment | null;
  }

  #tokenOf(ws: WebSocket) {
    return this.#attachmentOf(ws)?.token ?? null;
  }

  #playerOf(room: SavedRoom, token: string | null) {
    const id = token && room.devices[token];
    return id && room.table.players.some((p) => p.id === id && !p.left) ? id : null;
  }

  #snapshot(room: SavedRoom, closing?: WebSocket): Snapshot {
    const online = this.ctx
      .getWebSockets()
      .filter((ws) => ws !== closing)
      .map((ws) => this.#playerOf(room, this.#tokenOf(ws)))
      .filter((id) => id !== null);
    return {
      table: room.table,
      log: room.log,
      online: [...new Set(online)],
      lastMoveBy: room.moves.at(-1)?.by ?? null,
      canTakeBack: [...new Set(room.moves.map((move) => move.by))].filter((by) =>
        takeBack(room.moves, room.table, by),
      ),
    };
  }

  /** After a move: the new table, and what the log has gained. */
  #broadcast(ack: { ws: WebSocket; id: string }) {
    const room = this.#room;
    if (!room) return;
    const snapshot = this.#snapshot(room);
    for (const ws of this.ctx.getWebSockets()) {
      if (!this.#tokenOf(ws)) continue;
      this.#sendState(ws, room, snapshot, this.#sent, ack.ws === ws ? ack.id : null);
    }
    this.#sent = room.log[0]?.id ?? 0;
  }

  /** After someone comes or goes: only who is here has changed. */
  #sendOnline({ except, closing = false }: { except: WebSocket; closing?: boolean }) {
    const room = this.#room;
    if (!room) return;
    const snapshot = this.#snapshot(room, closing ? except : undefined);
    for (const ws of this.ctx.getWebSockets()) {
      const attachment = this.#attachmentOf(ws);
      if (ws === except || !attachment) continue;
      if (attachment.keepsLog) this.#send(ws, { type: "online", online: snapshot.online });
      else this.#sendState(ws, room, snapshot, 0);
    }
  }

  #sendState(
    ws: WebSocket,
    room: SavedRoom,
    snapshot: Snapshot,
    since: number,
    ack: string | null = null,
  ) {
    const attachment = this.#attachmentOf(ws);
    const log = attachment?.keepsLog ? entriesAfter(snapshot.log, since) : snapshot.log;
    const you = this.#playerOf(room, attachment?.token ?? null);
    this.#send(ws, { type: "state", you, ack, ...snapshot, log });
  }

  #send(ws: WebSocket, message: ServerMessage) {
    try {
      ws.send(JSON.stringify(message));
    } catch {
      // The socket closed first. It gets the full state when it reconnects.
    }
  }
}
