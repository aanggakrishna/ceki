import { catalog, count, management } from "./admin.js";
import { createServer } from "node:http";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import express from "express";
import cors from "cors";
import { Server } from "socket.io";
import {
  addPlayer,
  applyAction,
  autoPlayIdleTurn,
  botChooseAction,
  createLobbyState,
  pauseGame,
  removePlayer,
  resumeGame,
  startGame,
  toPrivateView,
  toPublicState,
  type FullGameState,
  type PublicRoomInfo,
  type RoomVisibility,
  type TableActionKind,
} from "@ceki/shared";

const __dirname = dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT ?? 3001);
const LOBBY_CHANNEL = "lobby";
const TABLE_ACTION_COOLDOWN_MS = 12_000;

interface Room {
  code: string;
  state: FullGameState;
  /** socketId -> playerId */
  sockets: Map<string, string>;
  turnTimer: ReturnType<typeof setTimeout> | null;
  /** Seat index when timer was armed — ignore stale firings */
  timerSeat: number | null;
  timerPhase: string | null;
  pauseTimer: ReturnType<typeof setTimeout> | null;
  startTimer: ReturnType<typeof setInterval> | null;
  startDeadlineAt: number | null;
  tableActionCooldownUntil: number;
  rematchRoomCode?: string;
  /** Pending server-side bot move, if any. */
  botTimer?: ReturnType<typeof setTimeout> | null;
}

const rooms = new Map<string, Room>();

// Same pacing as offline bots so online clients can animate each step.
const BOT_THINK_MS = 900;
const BOT_BETWEEN_ACTIONS_MS = 1100;

function humanCount(state: FullGameState): number {
  return state.players.filter((p) => p.kind === "human").length;
}

/**
 * Seat a human in a lobby. A bot gives up its seat for every human who joins,
 * so bots only fill seats until real players arrive.
 */
function addHumanToLobby(room: Room, player: { id: string; name: string }) {
  const bot = [...room.state.players].reverse().find((p) => p.kind === "bot");
  if (bot) room.state = removePlayer(room.state, bot.id).state;
  const added = addPlayer(room.state, { ...player, kind: "human" });
  if (added.ok) room.state = added.state;
  return added;
}

function clearBotTimer(room: Room): void {
  if (room.botTimer != null) clearTimeout(room.botTimer);
  room.botTimer = null;
}

/** Play one bot step (draw or discard) after a short delay, then chain via afterGameMutation. */
function scheduleBot(io: Server, room: Room): void {
  const s = room.state;
  const current = s.players[s.currentSeat];
  if (
    room.botTimer != null ||
    !current || current.kind !== "bot" ||
    s.pausedById != null ||
    (s.phase !== "turn_choose_source" && s.phase !== "turn_must_discard") ||
    // Nobody is watching: leave the seat to the regular turn timer.
    room.sockets.size === 0
  ) {
    return;
  }
  const step = `${s.currentSeat}:${s.phase}`;
  const pace = s.phase === "turn_choose_source" ? BOT_THINK_MS : BOT_BETWEEN_ACTIONS_MS;
  // The engine rejects moves until the deal and arrange phase is over.
  const delay = Math.max(pace, (s.readyAt ?? 0) - Date.now() + BOT_THINK_MS);
  room.botTimer = setTimeout(() => {
    room.botTimer = null;
    const st = room.state;
    if (`${st.currentSeat}:${st.phase}` !== step || st.pausedById != null) {
      scheduleBot(io, room);
      return;
    }
    const bot = st.players[st.currentSeat]!;
    const action = botChooseAction(st, bot.id);
    if (!action) return;
    const result = applyAction(st, action);
    if (!result.ok) {
      // The turn timer's auto-play still finishes this turn.
      console.warn(`[room ${room.code}] bot ${bot.id} failed:`, result.error);
      return;
    }
    room.state = result.state;
    afterGameMutation(io, room);
  }, delay);
}

function makeCode(): string {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let code = "";
  for (let i = 0; i < 4; i++) {
    code += alphabet[Math.floor(Math.random() * alphabet.length)];
  }
  if (rooms.has(code)) return makeCode();
  return code;
}

function listPublicRooms(): PublicRoomInfo[] {
  const list: PublicRoomInfo[] = [];
  for (const room of rooms.values()) {
    const { state } = room;
    if (state.visibility !== "public") continue;
    if (state.phase !== "waiting") continue;
    // Bot seats are open to humans, so only human seats count as taken.
    const humans = humanCount(state);
    if (humans >= state.maxPlayers) continue;

    const owner =
      state.players.find((p) => p.id === state.ownerId) ?? state.players[0];
    list.push({
      code: room.code,
      roomName: state.roomName || owner?.name || room.code,
      ownerName: owner?.name ?? "—",
      playerCount: humans,
      botCount: state.players.length - humans,
      maxPlayers: state.maxPlayers,
      phase: state.phase,
    });
  }
  list.sort((a, b) => b.playerCount - a.playerCount);
  return list;
}

function broadcastLobby(io: Server): void {
  io.to(LOBBY_CHANNEL).emit("lobby:rooms", listPublicRooms());
}

function emitRoom(io: Server, room: Room): void {
  const publicState = toPublicState(room.state);
  const startCountdown = room.startDeadlineAt == null
    ? null
    : Math.max(1, Math.ceil((room.startDeadlineAt - Date.now()) / 1000));
  for (const [socketId, playerId] of room.sockets) {
    const privateView = toPrivateView(room.state, playerId);
    io.to(socketId).emit("game:sync", {
      serverNow: Date.now(),
      tableActionCooldownUntil: room.tableActionCooldownUntil,
      public: publicState,
      private: privateView,
      playerId,
    });
    io.to(socketId).emit("room:countdown", startCountdown);
  }
}

function clearStartCountdown(room: Room): void {
  if (room.startTimer != null) clearInterval(room.startTimer);
  room.startTimer = null;
  room.startDeadlineAt = null;
}

function clearTurnTimer(room: Room): void {
  if (room.turnTimer != null) {
    clearTimeout(room.turnTimer);
    room.turnTimer = null;
  }
  room.timerSeat = null;
  room.timerPhase = null;
}

function clearPauseTimer(room: Room): void {
  if (room.pauseTimer != null) clearTimeout(room.pauseTimer);
  room.pauseTimer = null;
}

function armPauseTimer(io: Server, room: Room): void {
  clearPauseTimer(room);
  const deadline = room.state.pauseDeadlineAt;
  if (room.state.pausedById == null || deadline == null) return;
  room.pauseTimer = setTimeout(() => {
    if (room.state.pauseDeadlineAt !== deadline || room.state.pausedById == null) return;
    if (Date.now() < deadline) return armPauseTimer(io, room);
    const resumed = resumeGame(room.state, room.state.pausedById, Date.now(), true);
    if (!resumed.ok) return;
    room.state = resumed.state;
    room.pauseTimer = null;
    afterGameMutation(io, room);
  }, Math.max(0, deadline - Date.now()));
}

function armTurnTimer(io: Server, room: Room): void {
  clearTurnTimer(room);
  const { state } = room;
  if (
    state.pausedById != null ||
    state.phase !== "turn_choose_source" &&
    state.phase !== "turn_must_discard"
  ) {
    return;
  }
  const deadline = state.turnDeadlineAt ?? Date.now() + 20_000;
  const delay = Math.max(50, deadline - Date.now());
  room.timerSeat = state.currentSeat;
  room.timerPhase = state.phase;

  room.turnTimer = setTimeout(() => {
    onTurnTimeout(io, room);
  }, delay);
  // Every path that re-arms the turn timer also wakes a bot whose turn it is.
  scheduleBot(io, room);
}

function onTurnTimeout(io: Server, room: Room): void {
  const { state } = room;
  // Stale timer?
  if (
    room.timerSeat !== state.currentSeat ||
    (room.timerPhase !== state.phase &&
      // After partial auto we re-arm; allow phase change only if same seat still idle past deadline
      state.phase !== "turn_choose_source" &&
      state.phase !== "turn_must_discard")
  ) {
    return;
  }
  if (
    state.phase !== "turn_choose_source" &&
    state.phase !== "turn_must_discard"
  ) {
    return;
  }
  // Extra safety: only fire if deadline passed
  if (state.turnDeadlineAt != null && Date.now() < state.turnDeadlineAt - 30) {
    armTurnTimer(io, room);
    return;
  }

  const result = autoPlayIdleTurn(state);
  if (!result.ok) {
    console.warn(`[room ${room.code}] auto-play failed:`, result.error);
    return;
  }
  room.state = result.state;
  emitRoom(io, room);
  if (room.state.phase === "ended") {
    count("finished");
    clearTurnTimer(room);
    broadcastLobby(io);
    return;
  }
  armTurnTimer(io, room);
}

function afterGameMutation(io: Server, room: Room): void {
  if (room.state.phase === "ended") count("finished");
  emitRoom(io, room);
  if (room.state.pausedById != null) armPauseTimer(io, room);
  else armTurnTimer(io, room);
}

const app = express();
app.use("/api", management(
  () => [...rooms.values()].filter(r => r.state.phase.startsWith("turn_")).length,
  () => io.emit("cards:updated", catalog())
));
app.use(cors());
app.get("/health", (_req, res) => res.json({ ok: true }));
app.get("/api/rooms", (_req, res) => {
  res.json({ rooms: listPublicRooms() });
});

app.use("/admin", (_req, res, next) => { res.set("X-Robots-Tag", "noindex"); next(); });
const clientDist = join(__dirname, "../../client/dist");
app.use(
  express.static(clientDist, {
    setHeaders: (res, path) => {
      // Vite hashes built JS/CSS filenames, so those can be cached for a long
      // time. HTML must be revalidated so it points browsers at the new hashes
      // after each deployment.
      if (path.endsWith(".html")) {
        res.setHeader("Cache-Control", "no-cache, must-revalidate");
      } else if (/\/(assets|cards)\//.test(path)) {
        res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
      }
    },
  }),
);
app.get("*", (req, res, next) => {
  if (req.path.startsWith("/socket.io") || req.path.startsWith("/api")) {
    return next();
  }
  res.setHeader("Cache-Control", "no-cache, must-revalidate");
  res.sendFile(join(clientDist, "index.html"), (err) => {
    if (err) next();
  });
});

const httpServer = createServer(app);
const io = new Server(httpServer, {
  cors: { origin: "*" },
});

io.on("connection", (socket) => {
  socket.join(LOBBY_CHANNEL);
  socket.emit("lobby:rooms", listPublicRooms());

  socket.on("lobby:list", (ack?: (r: unknown) => void) => {
    const roomsList = listPublicRooms();
    ack?.({ ok: true, rooms: roomsList });
    socket.emit("lobby:rooms", roomsList);
  });

  socket.emit("cards:updated", catalog());
  socket.on("room:rematch:request", (_payload, ack?: (r: unknown) => void) => {
    const previousRoom = findRoomBySocket(socket.id);
    if (!previousRoom) return ack?.({ ok: false, error: "Not in a room" });
    if (previousRoom.state.phase !== "ended") {
      return ack?.({ ok: false, error: "Pertandingan belum selesai" });
    }
    const playerId = previousRoom.sockets.get(socket.id)!;
    const player = previousRoom.state.players.find((p) => p.id === playerId);
    if (!player) return ack?.({ ok: false, error: "Pemain tidak ditemukan" });

    let nextRoom = previousRoom.rematchRoomCode
      ? rooms.get(previousRoom.rematchRoomCode)
      : undefined;
    let created = false;
    if (!nextRoom || nextRoom.state.phase !== "waiting") {
      const code = makeCode();
      const state = createLobbyState({
        ownerId: playerId,
        ownerName: player.name,
        maxPlayers: previousRoom.state.maxPlayers,
        roomCode: code,
        roomName: previousRoom.state.roomName || ("Rematch " + code),
        visibility: previousRoom.state.visibility,
      });
      nextRoom = {
        code,
        state,
        sockets: new Map(),
        turnTimer: null,
        timerSeat: null,
        timerPhase: null,
        pauseTimer: null,
        startTimer: null,
        startDeadlineAt: null,
        tableActionCooldownUntil: 0,
      };
      rooms.set(code, nextRoom);
      previousRoom.rematchRoomCode = code;
      count("rooms");
      created = true;
    }

    if (!created && !nextRoom.state.players.some((p) => p.id === playerId)) {
      const added = addHumanToLobby(nextRoom, { id: playerId, name: player.name });
      if (!added.ok) return ack?.({ ok: false, error: added.error });
    }
    previousRoom.sockets.delete(socket.id);
    socket.leave(previousRoom.code);
    nextRoom.sockets.set(socket.id, playerId);
    socket.join(nextRoom.code);
    if (created) {
      for (const [otherSocketId, otherPlayerId] of previousRoom.sockets) {
        const other = previousRoom.state.players.find((p) => p.id === otherPlayerId);
        if (other && other.kind === "human") {
          io.to(otherSocketId).emit("room:rematch-invite", {
            code: nextRoom.code,
            fromName: player.name,
            roomName: nextRoom.state.roomName,
          });
        }
      }
    }
    ack?.({ ok: true, code: nextRoom.code, playerId });
    emitRoom(io, nextRoom);
    broadcastLobby(io);
  });

  socket.on("room:rematch:accept", (payload: { code: string }, ack?: (r: unknown) => void) => {
    const previousRoom = findRoomBySocket(socket.id);
    const code = (payload.code || "").toUpperCase().trim();
    const nextRoom = rooms.get(code);
    if (!previousRoom || !nextRoom || previousRoom.rematchRoomCode !== code ||
      previousRoom.state.phase !== "ended" || nextRoom.state.phase !== "waiting") {
      return ack?.({ ok: false, error: "Undangan main lagi sudah tidak berlaku" });
    }
    const playerId = previousRoom.sockets.get(socket.id)!;
    const player = previousRoom.state.players.find((p) => p.id === playerId);
    if (!player) return ack?.({ ok: false, error: "Pemain tidak ditemukan" });
    if (!nextRoom.state.players.some((p) => p.id === playerId)) {
      const added = addHumanToLobby(nextRoom, { id: playerId, name: player.name });
      if (!added.ok) return ack?.({ ok: false, error: added.error });
    }
    previousRoom.sockets.delete(socket.id);
    socket.leave(previousRoom.code);
    nextRoom.sockets.set(socket.id, playerId);
    socket.join(nextRoom.code);
    ack?.({ ok: true, code, playerId });
    emitRoom(io, nextRoom);
    broadcastLobby(io);
  });
  socket.on(
    "room:create",
    (
      payload: {
        name: string;
        maxPlayers?: number;
        visibility?: RoomVisibility;
        roomName?: string;
        clientId?: string;
      },
      ack?: (r: unknown) => void
    ) => {
      const name = (payload.name || "Player").slice(0, 20);
      const visibility: RoomVisibility =
        payload.visibility === "public" ? "public" : "private";
      const roomName = (payload.roomName || name).slice(0, 32);
      const code = makeCode();
      const playerId = resolveClientId(payload.clientId, socket.id);
      const state = createLobbyState({
        ownerId: playerId,
        ownerName: name,
        maxPlayers: Math.min(5, Math.max(2, payload.maxPlayers ?? 5)),
        roomCode: code,
        roomName,
        visibility,
      });
      const room: Room = {
        code,
        state,
        sockets: new Map([[socket.id, playerId]]),
        turnTimer: null,
        timerSeat: null,
        timerPhase: null,
        pauseTimer: null,
        startTimer: null,
        startDeadlineAt: null,
        tableActionCooldownUntil: 0,
      };
      rooms.set(code, room);
      count("rooms");
      socket.leave(LOBBY_CHANNEL);
      socket.join(code);
      ack?.({
        ok: true,
        code,
        playerId,
        public: toPublicState(state),
        private: toPrivateView(state, playerId),
      });
      emitRoom(io, room);
      broadcastLobby(io);
    }
  );

  socket.on(
    "room:join",
    (
      payload: { code: string; name: string; clientId?: string },
      ack?: (r: unknown) => void
    ) => {
      const code = (payload.code || "").toUpperCase().trim();
      const room = rooms.get(code);
      if (!room) {
        ack?.({ ok: false, error: "Room not found" });
        return;
      }
      if (room.state.phase !== "waiting") {
        ack?.({ ok: false, error: "Game already started" });
        return;
      }
      const name = (payload.name || "Player").slice(0, 20);
      const playerId = resolveClientId(payload.clientId, socket.id);
      // Already in room (refresh before start)
      if (room.state.players.some((p) => p.id === playerId)) {
        detachSocketFromAllRooms(socket.id);
        room.sockets.set(socket.id, playerId);
        const p = room.state.players.find((x) => x.id === playerId)!;
        p.connected = true;
        p.name = name;
        socket.leave(LOBBY_CHANNEL);
        socket.join(code);
        ack?.({
          ok: true,
          code,
          playerId,
          public: toPublicState(room.state),
          private: toPrivateView(room.state, playerId),
        });
        emitRoom(io, room);
        return;
      }
      const added = addHumanToLobby(room, { id: playerId, name });
      if (!added.ok) {
        ack?.({ ok: false, error: added.error });
        return;
      }
      detachSocketFromAllRooms(socket.id);
      room.sockets.set(socket.id, playerId);
      socket.leave(LOBBY_CHANNEL);
      socket.join(code);
      ack?.({
        ok: true,
        code,
        playerId,
        public: toPublicState(room.state),
        private: toPrivateView(room.state, playerId),
      });
      emitRoom(io, room);
      broadcastLobby(io);
    }
  );

  /** Rejoin after refresh — same clientId + room code */
  socket.on(
    "room:rejoin",
    (
      payload: { code: string; clientId?: string; name?: string },
      ack?: (r: unknown) => void
    ) => {
      const code = (payload.code || "").toUpperCase().trim();
      const room = rooms.get(code);
      if (!room) {
        ack?.({ ok: false, error: "Room not found (mungkin server restart)" });
        return;
      }
      const playerId = resolveClientId(payload.clientId, socket.id);
      const player = room.state.players.find((p) => p.id === playerId);
      if (!player) {
        ack?.({ ok: false, error: "Pemain tidak ada di room" });
        return;
      }
      if (payload.name) {
        player.name = payload.name.slice(0, 20);
      }
      player.connected = true;
      detachSocketFromAllRooms(socket.id);
      room.sockets.set(socket.id, playerId);
      socket.leave(LOBBY_CHANNEL);
      socket.join(code);
      ack?.({
        ok: true,
        code,
        playerId,
        public: toPublicState(room.state),
        private: toPrivateView(room.state, playerId),
      });
      emitRoom(io, room);
      if (room.state.pausedById != null) {
        clearTurnTimer(room);
        armPauseTimer(io, room);
      } else if (
        room.state.phase === "turn_choose_source" ||
        room.state.phase === "turn_must_discard"
      ) {
        armTurnTimer(io, room);
      }
    }
  );

  socket.on("room:start", (_payload, ack?: (r: unknown) => void) => {
    const room = findRoomBySocket(socket.id);
    if (!room) {
      ack?.({ ok: false, error: "Not in a room" });
      return;
    }
    const playerId = room.sockets.get(socket.id);
    if (playerId !== room.state.ownerId) {
      ack?.({ ok: false, error: "Only owner can start" });
      return;
    }
    if (room.state.players.length < 2) {
      ack?.({ ok: false, error: "Need at least 2 players" });
      return;
    }
    const result = startGame(room.state);
    if (!result.ok) {
      ack?.({ ok: false, error: result.error });
      return;
    }
    room.state = result.state;
    count("online", room.state.players.filter(p => p.kind === "human").map(p => p.id));
    ack?.({ ok: true });
    afterGameMutation(io, room);
    broadcastLobby(io);
  });

  /** Owner fills an empty lobby seat with a bot. */
  socket.on("room:add-bot", (_payload, ack?: (r: unknown) => void) => {
    const room = findRoomBySocket(socket.id);
    if (!room) return ack?.({ ok: false, error: "Not in a room" });
    if (room.sockets.get(socket.id) !== room.state.ownerId) {
      return ack?.({ ok: false, error: "Hanya owner yang bisa menambah bot" });
    }
    if (room.state.phase !== "waiting") return ack?.({ ok: false, error: "Permainan sudah dimulai" });
    const taken = new Set(room.state.players.map((p) => p.name));
    let n = 1;
    while (taken.has(`Bot ${n}`)) n++;
    // ":" is rejected by resolveClientId, so a human can never claim a bot id.
    let id = `bot:${room.code}:${n}`;
    for (let k = n; room.state.players.some((p) => p.id === id); k++) id = `bot:${room.code}:${n}:${k}`;
    const added = addPlayer(room.state, { id, name: `Bot ${n}`, kind: "bot" });
    if (!added.ok) return ack?.({ ok: false, error: added.error === "Room full" ? "Kursi sudah penuh" : added.error });
    room.state = added.state;
    ack?.({ ok: true });
    emitRoom(io, room);
    broadcastLobby(io);
  });

  socket.on("room:remove-bot", (payload: { playerId?: string }, ack?: (r: unknown) => void) => {
    const room = findRoomBySocket(socket.id);
    if (!room) return ack?.({ ok: false, error: "Not in a room" });
    if (room.sockets.get(socket.id) !== room.state.ownerId) {
      return ack?.({ ok: false, error: "Hanya owner yang bisa mengeluarkan bot" });
    }
    if (room.state.phase !== "waiting") return ack?.({ ok: false, error: "Permainan sudah dimulai" });
    const bot = room.state.players.find((p) => p.id === payload?.playerId && p.kind === "bot");
    if (!bot) return ack?.({ ok: false, error: "Bot tidak ditemukan" });
    room.state = removePlayer(room.state, bot.id).state;
    ack?.({ ok: true });
    emitRoom(io, room);
    broadcastLobby(io);
  });

  socket.on("game:pause", (_payload, ack?: (r: unknown) => void) => {
    const room = findRoomBySocket(socket.id);
    if (!room) return ack?.({ ok: false, error: "Not in a room" });
    const playerId = room.sockets.get(socket.id)!;
    const result = pauseGame(room.state, playerId);
    if (!result.ok) return ack?.({ ok: false, error: result.error });
    room.state = result.state;
    clearTurnTimer(room);
    ack?.({ ok: true });
    afterGameMutation(io, room);
  });

  socket.on("game:resume", (_payload, ack?: (r: unknown) => void) => {
    const room = findRoomBySocket(socket.id);
    if (!room) return ack?.({ ok: false, error: "Not in a room" });
    const playerId = room.sockets.get(socket.id)!;
    const result = resumeGame(room.state, playerId);
    if (!result.ok) return ack?.({ ok: false, error: result.error });
    room.state = result.state;
    clearPauseTimer(room);
    ack?.({ ok: true });
    afterGameMutation(io, room);
  });

  socket.on("game:table-action", (payload: { kind: TableActionKind }, ack?: (r: unknown) => void) => {
    const room = findRoomBySocket(socket.id);
    if (!room) return ack?.({ ok: false, error: "Tidak sedang di meja permainan." });
    if (room.state.phase === "waiting" || room.state.phase === "ended") {
      return ack?.({ ok: false, error: "Aksi hanya tersedia saat permainan berlangsung." });
    }
    const allowed: TableActionKind[] = ["shake", "coffee", "cigarette", "rice", "tingle"];
    if (!allowed.includes(payload?.kind)) return ack?.({ ok: false, error: "Aksi tidak dikenal." });
    const now = Date.now();
    if (now < room.tableActionCooldownUntil) {
      return ack?.({ ok: false, error: "Meja masih cooldown.", cooldownUntil: room.tableActionCooldownUntil });
    }
    const playerId = room.sockets.get(socket.id)!;
    const player = room.state.players.find((item) => item.id === playerId);
    if (!player) return ack?.({ ok: false, error: "Pemain tidak ditemukan di meja." });
    room.tableActionCooldownUntil = now + TABLE_ACTION_COOLDOWN_MS;
    io.to(room.code).emit("game:table-action-notice", {
      id: `${now}-${Math.random().toString(36).slice(2, 8)}`,
      kind: payload.kind,
      playerName: player.name,
      at: now,
      cooldownUntil: room.tableActionCooldownUntil,
    });
    ack?.({ ok: true, cooldownUntil: room.tableActionCooldownUntil });
  });

  socket.on(
    "game:draw",
    (
      payload: { source: "stock" | "discard"; discardPlayerId?: string },
      ack?: (r: unknown) => void
    ) => {
      const room = findRoomBySocket(socket.id);
      if (!room) {
        ack?.({ ok: false, error: "Not in a room" });
        return;
      }
      const playerId = room.sockets.get(socket.id)!;
      const result = applyAction(room.state, {
        type: "DRAW",
        source: payload.source,
        discardPlayerId: payload.discardPlayerId,
        playerId,
      });
      if (!result.ok) {
        ack?.({ ok: false, error: result.error });
        return;
      }
      room.state = result.state;
      ack?.({ ok: true });
      afterGameMutation(io, room);
    }
  );

  socket.on(
    "game:discard",
    (payload: { instanceId: string }, ack?: (r: unknown) => void) => {
      const room = findRoomBySocket(socket.id);
      if (!room) {
        ack?.({ ok: false, error: "Not in a room" });
        return;
      }
      const playerId = room.sockets.get(socket.id)!;
      const result = applyAction(room.state, {
        type: "DISCARD",
        instanceId: payload.instanceId,
        playerId,
      });
      if (!result.ok) {
        ack?.({ ok: false, error: result.error });
        return;
      }
      room.state = result.state;
      ack?.({ ok: true });
      afterGameMutation(io, room);
    }
  );

  socket.on("game:declareWin", (_p, ack?: (r: unknown) => void) => {
    const room = findRoomBySocket(socket.id);
    if (!room) {
      ack?.({ ok: false, error: "Not in a room" });
      return;
    }
    const playerId = room.sockets.get(socket.id)!;
    const result = applyAction(room.state, {
      type: "DECLARE_WIN",
      playerId,
    });
    if (!result.ok) {
      ack?.({ ok: false, error: result.error });
      return;
    }
    room.state = result.state;
    ack?.({ ok: true });
    clearTurnTimer(room);
    emitRoom(io, room);
  });

  socket.on(
    "hand:reorder",
    (payload: { order: string[] }, ack?: (r: unknown) => void) => {
      const room = findRoomBySocket(socket.id);
      if (!room) {
        ack?.({ ok: false, error: "Not in a room" });
        return;
      }
      const playerId = room.sockets.get(socket.id)!;
      const result = applyAction(room.state, {
        type: "REORDER_HAND",
        order: payload.order,
        playerId,
      });
      if (!result.ok) {
        ack?.({ ok: false, error: result.error });
        return;
      }
      room.state = result.state;
      ack?.({ ok: true });
      // Idle timer may have been refreshed if current player reordered
      armTurnTimer(io, room);
      const privateView = toPrivateView(room.state, playerId);
      socket.emit("game:sync", {
        serverNow: Date.now(),
        public: toPublicState(room.state),
        private: privateView,
        playerId,
      });
    }
  );

  socket.on("room:leave", (ack?: (r: unknown) => void) => {
    leaveCurrentRoom(socket, io, { permanent: true });
    socket.join(LOBBY_CHANNEL);
    socket.emit("lobby:rooms", listPublicRooms());
    ack?.({ ok: true });
  });

  socket.on("disconnect", () => {
    leaveCurrentRoom(socket, io, { permanent: false });
  });
});

function resolveClientId(clientId: string | undefined, socketId: string): string {
  const id = (clientId || "").trim().slice(0, 80);
  if (id.length >= 8 && /^[a-zA-Z0-9_-]+$/.test(id)) return id;
  return socketId;
}

function detachSocketFromAllRooms(socketId: string): void {
  for (const room of rooms.values()) {
    if (room.sockets.has(socketId)) {
      room.sockets.delete(socketId);
    }
  }
}

function leaveCurrentRoom(
  socket: { id: string; leave: (r: string) => void },
  io: Server,
  opts?: { permanent?: boolean }
): void {
  const room = findRoomBySocket(socket.id);
  if (!room) return;
  const playerId = room.sockets.get(socket.id);
  room.sockets.delete(socket.id);
  socket.leave(room.code);
  if (playerId) {
    if (opts?.permanent || room.state.phase === "waiting") {
      room.state = removePlayer(room.state, playerId).state;
    } else {
      // Mid-game disconnect: keep seat for reconnect
      const p = room.state.players.find((x) => x.id === playerId);
      if (p) p.connected = false;
      room.state = {
        ...room.state,
        lastAction: `${p?.name ?? "Pemain"} disconnected`,
      };
    }
  }
  if (room.sockets.size === 0) {
    // Keep mid-game room a bit for refresh; drop empty waiting rooms
    if (room.state.phase === "waiting" || room.state.phase === "ended") {
      clearTurnTimer(room);
      clearPauseTimer(room);
      clearStartCountdown(room);
      clearBotTimer(room);
      rooms.delete(room.code);
    }
    // Mid-game with 0 sockets: keep room in memory for rejoin (until process sleep)
  } else {
    emitRoom(io, room);
  }
  broadcastLobby(io);
}

function findRoomBySocket(socketId: string): Room | undefined {
  for (const room of rooms.values()) {
    if (room.sockets.has(socketId)) return room;
  }
  return undefined;
}

httpServer.listen(PORT, "0.0.0.0", () => {
  console.log(`Ceki server on http://0.0.0.0:${PORT}`);
});
