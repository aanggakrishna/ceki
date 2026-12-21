import { catalog, count, initializeAdminStorage, management } from "./admin.js";
import { createServer } from "node:http";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { readFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import express from "express";
import cors from "cors";
import { Server } from "socket.io";
import {
  deleteRoomSnapshot,
  loadRoomSnapshots,
  saveRoomSnapshot,
  recordOnlineMatch,
  ensureCurrentSeason,
  fetchSeatCosmetics,
  invalidateSeatCosmetics,
  saveGameReplay,
  supabaseAdmin,
  verifySupabaseAccessToken,
} from "./supabase.js";
import { firebaseWebConfig, startPushRelay } from "./push.js";
import { gameSettings, startSettingsRefresh } from "./settings.js";
import { STORAGE_DIR, STORAGE_URL_PREFIX, storageRoutes } from "./storage.js";
import {
  addPlayer,
  anonymizeReplay,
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
  type GameAction,
  type ReplayAction,
  type PublicRoomInfo,
  type PublicGameState,
  type RankMatchResult,
  type RoomVisibility,
  type TableActionKind,
} from "@ceki/shared";

const __dirname = dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT ?? 3001);
const LOBBY_CHANNEL = "lobby";
// Timers and bot pacing come from /admin settings (see settings.ts):
// - disconnectGraceMs: how long a dropped player keeps their seat in a waiting or finished room;
// - leavePenaltyAfterMs: total offline time in a game before it counts as leaving.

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
  /** Soundboard cooldown for the whole table. */
  soundCooldownUntil?: number;
  rematchRoomCode?: string;
  /** Pending server-side bot move, if any. */
  botTimer?: ReturnType<typeof setTimeout> | null;
  /** Serialize asynchronous checkpoints so an old write cannot overwrite a new state. */
  persistQueue?: Promise<void>;
  resultRecorded?: boolean;
  /** Poin Rank change of each human in the finished game, sent with every sync. */
  rankResults?: Map<string, RankMatchResult>;
  quickMatchTimer?: ReturnType<typeof setTimeout> | null;
  /** playerId -> pending seat release after an unexpected disconnect */
  disconnectTimers?: Map<string, ReturnType<typeof setTimeout>>;
  /** Deal plus every move, kept in memory until the game ends. */
  replay?: { initial: FullGameState; actions: ReplayAction[]; startedAt: number } | null;
}

const rooms = new Map<string, Room>();
const onlineUserSockets = new Map<string, Set<string>>();
const reactionCooldownBySocket = new Map<string, number>();
const friendsWatchRoom = (userId: string) => `friends-watch:${userId}`;
const friendsUserRoom = (userId: string) => `friends-user:${userId}`;

/** Quick-match wait of this room: fixed when the room opens, so a settings change never moves a running countdown. */
function quickMatchWaitMs(state: FullGameState): number {
  return state.quickMatchWaitMs ?? gameSettings.quickMatchWaitMs();
}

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

/** Copy each human's profile cosmetics and Poin Rank onto their seat, then resend the table if anything changed. */
async function hydrateAvatars(io: Server, room: Room): Promise<void> {
  const humans = room.state.players.filter((player) => player.kind === "human");
  const cosmetics = await fetchSeatCosmetics(humans.map((player) => player.id)).catch((error: unknown) => {
    console.warn("Seat cosmetics unavailable:", error);
    return new Map<string, never>();
  });
  if (rooms.get(room.code) !== room) return;
  let changed = false;
  for (const player of humans) {
    const value = cosmetics.get(player.id);
    const seat = room.state.players.find((item) => item.id === player.id);
    if (!value || !seat) continue;
    if (seat.avatarStyle === value.avatarStyle && seat.avatarSeed === value.avatarSeed
      && seat.frame === value.frame && seat.rankRp === value.rankRp
      && seat.cardBackImage === value.cardBackImage && seat.tableImage === value.tableImage
      && seat.ownsCardBackSkin === value.ownsCardBackSkin && seat.ownsTableSkin === value.ownsTableSkin) continue;
    seat.avatarStyle = value.avatarStyle;
    seat.avatarSeed = value.avatarSeed;
    seat.frame = value.frame;
    seat.rankRp = value.rankRp;
    seat.cardBackImage = value.cardBackImage;
    seat.tableImage = value.tableImage;
    seat.ownsCardBackSkin = value.ownsCardBackSkin;
    seat.ownsTableSkin = value.ownsTableSkin;
    changed = true;
  }
  if (!changed) return;
  queueRoomSnapshot(room);
  emitRoom(io, room);
}

function isGameRunning(state: FullGameState): boolean {
  return state.phase === "turn_choose_source" || state.phase === "turn_must_discard";
}

/**
 * Add up how long each human is disconnected while the game runs. Called from
 * queueRoomSnapshot, which runs after every connect, disconnect and leave.
 */
function trackPresence(room: Room, now = Date.now()): void {
  const state = room.state;
  if (!isGameRunning(state)) return;
  const since = (state.offlineSince ??= {});
  const total = (state.offlineMs ??= {});
  for (const player of state.players) {
    if (player.kind !== "human") continue;
    const offline = player.connected === false;
    const started = since[player.id];
    if (offline && started == null) since[player.id] = now;
    if (!offline && started != null) {
      total[player.id] = (total[player.id] ?? 0) + Math.max(0, now - started);
      delete since[player.id];
    }
  }
}

function offlineMsDuringGame(state: FullGameState, playerId: string, now = Date.now()): number {
  const started = state.offlineSince?.[playerId];
  return (state.offlineMs?.[playerId] ?? 0) + (started == null ? 0 : Math.max(0, now - started));
}

function beginReplay(room: Room): void {
  // A fresh id per game: room codes are reused, so they cannot identify a match.
  room.state.matchId = randomUUID();
  room.state.offlineMs = {};
  room.state.offlineSince = {};
  room.rankResults = undefined;
  room.replay = {
    initial: structuredClone(room.state),
    actions: [],
    startedAt: room.state.dealStartedAt ?? Date.now(),
  };
  registerLiveGame(room);
}

function recordMove(room: Room, action: GameAction): void {
  const replay = room.replay;
  if (!replay || action.type === "DECLARE_WIN") return;
  const at = Math.max(0, Date.now() - replay.startedAt);
  if (action.type === "DRAW") replay.actions.push({ at, type: "DRAW", playerId: action.playerId, source: action.source, discardPlayerId: action.discardPlayerId });
  else if (action.type === "DISCARD") replay.actions.push({ at, type: "DISCARD", playerId: action.playerId, instanceId: action.instanceId });
  else replay.actions.push({ at, type: "REORDER_HAND", playerId: action.playerId, order: [...action.order] });
}

/** Only public tables and Ceki Kilat can be watched or replayed; private tables never are. */
function spectateKind(state: FullGameState): "public" | "quick" | null {
  return state.quickMatchStartedAt ? "quick" : state.visibility === "public" ? "public" : null;
}

/**
 * Games that spectators can watch while they are played. Spectators only see
 * moves older than gameSettings.spectateDelayMs(), so watching cannot help a player at the table.
 */
type LiveGame = {
  code: string;
  roomName: string;
  kind: "public" | "quick";
  playerIds: Set<string>;
  playerNames: string[];
  startedAt: number;
  initial: FullGameState;
  /** Same array the room records into, so new moves show up without copying. */
  actions: ReplayAction[];
  endedAt: number | null;
};
const liveGames = new Map<string, LiveGame>();

function registerLiveGame(room: Room): void {
  const kind = spectateKind(room.state);
  if (!kind || !room.replay) return;
  liveGames.set(room.code, {
    code: room.code,
    roomName: room.state.roomName || "Meja Ceki",
    kind,
    playerIds: new Set(room.state.players.filter((player) => player.kind === "human").map((player) => player.id)),
    playerNames: room.state.players.map((player) => player.name),
    startedAt: room.replay.startedAt,
    initial: room.replay.initial,
    actions: room.replay.actions,
    endedAt: null,
  });
}

/** Keep a finished game watchable until its delayed last move has been shown. */
function finishLiveGame(code: string): void {
  const live = liveGames.get(code);
  if (!live || live.endedAt != null) return;
  live.endedAt = Date.now();
  setTimeout(() => { if (liveGames.get(code) === live) liveGames.delete(code); }, gameSettings.spectateDelayMs() + 3 * 60_000);
}

/** Number of recorded moves that are already older than the spectator delay. */
function visibleMoveCount(live: LiveGame, now: number): number {
  const cutoff = now - live.startedAt - gameSettings.spectateDelayMs();
  const index = live.actions.findIndex((action) => action.at > cutoff);
  return index === -1 ? live.actions.length : index;
}

/** Public tables and Ceki Kilat are open to strangers, so their finished games become public replays. */
function persistReplay(room: Room): void {
  const replay = room.replay;
  room.replay = null;
  finishLiveGame(room.code);
  const state = room.state;
  if (!replay || state.phase !== "ended") return;
  const visibility = spectateKind(state);
  if (!visibility || !replay.actions.length) return;
  void saveGameReplay({
    roomCode: room.code,
    roomName: state.roomName || "Meja Ceki",
    visibility,
    playerNames: state.players.map((player) => player.name),
    winnerName: state.players.find((player) => player.id === state.winnerId)?.name ?? null,
    result: state.result ?? null,
    startedAt: replay.startedAt,
    data: anonymizeReplay(replay.initial, replay.actions),
  }).catch((error: unknown) => console.error("Replay gagal disimpan:", error));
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
  const pace = s.phase === "turn_choose_source" ? gameSettings.botThinkMs() : gameSettings.botBetweenActionsMs();
  // The engine rejects moves until the deal and arrange phase is over.
  const delay = Math.max(pace, (s.readyAt ?? 0) - Date.now() + gameSettings.botThinkMs());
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
    recordMove(room, action);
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
    if (state.visibility !== "public" || state.quickMatchStartedAt) continue;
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

function clearQuickMatchTimer(room: Room): void {
  if (room.quickMatchTimer) clearTimeout(room.quickMatchTimer);
  room.quickMatchTimer = null;
}

function startQuickMatch(io: Server, room: Room): void {
  if (room.state.phase !== "waiting" || !room.state.quickMatchStartedAt) return;
  clearQuickMatchTimer(room);
  const taken = new Set(room.state.players.map((p) => p.name));
  while (room.state.players.length < 5) {
    const candidates = gameSettings.botNames().filter((name) => !taken.has(name));
    const name = candidates[Math.floor(Math.random() * candidates.length)] ?? `Putu ${Math.floor(100 + Math.random() * 900)}`;
    taken.add(name);
    const id = `bot:${room.code}:quick:${room.state.players.length}`;
    const added = addPlayer(room.state, { id, name, kind: "bot" });
    if (!added.ok) break;
    room.state = added.state;
  }
  if (room.state.players.length !== 5) return;
  const started = startGame(room.state);
  if (!started.ok) return;
  room.state = started.state;
  beginReplay(room);
  count("online", room.state.players.filter((p) => p.kind === "human").map((p) => p.id));
  afterGameMutation(io, room);
  broadcastLobby(io);
}

function broadcastLobby(io: Server): void {
  io.to(LOBBY_CHANNEL).emit("lobby:rooms", listPublicRooms());
}

function emitRoom(io: Server, room: Room): void {
  const publicState = roomPublicState(room);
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
      rankResult: room.state.phase === "ended" ? room.rankResults?.get(playerId) ?? null : null,
    });
    io.to(socketId).emit("room:countdown", startCountdown);
  }
}

/** Highest-ranked cosmetic owner chooses. The room owner controls the slot when nobody owns that kind. */
function roomPublicState(room: Room): PublicGameState {
  const publicState = toPublicState(room.state);
  const choose = (ownsKey: "ownsCardBackSkin" | "ownsTableSkin") => {
    const eligible = room.state.players
      .filter((player) => player.kind === "human" && player[ownsKey])
      .sort((a, b) => (b.rankRp ?? -1) - (a.rankRp ?? -1)
        || Number(b.id === room.state.ownerId) - Number(a.id === room.state.ownerId)
        || a.seat - b.seat);
    return eligible[0] ?? room.state.players.find((player) => player.kind === "human" && player.id === room.state.ownerId);
  };
  const cardBackOwner = choose("ownsCardBackSkin");
  const tableOwner = choose("ownsTableSkin");
  publicState.roomCosmetics = {
    cardBack: cardBackOwner ? { image: cardBackOwner.cardBackImage ?? null, ownerName: cardBackOwner.name, ownerId: cardBackOwner.id } : null,
    table: tableOwner ? { image: tableOwner.tableImage ?? null, ownerName: tableOwner.name, ownerId: tableOwner.id } : null,
  };
  return publicState;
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
  // Auto-play is a stock draw (if still choosing) followed by the discard it picked.
  const actor = state.players[state.currentSeat];
  if (actor) {
    if (state.phase === "turn_choose_source") recordMove(room, { type: "DRAW", source: "stock", playerId: actor.id });
    const thrown = result.state.phase !== "ended" ? result.state.discardPiles[actor.id]?.at(-1) : undefined;
    if (thrown) recordMove(room, { type: "DISCARD", instanceId: thrown.instanceId, playerId: actor.id });
  }
  room.state = result.state;
  queueRoomSnapshot(room);
  emitRoom(io, room);
  if (room.state.phase === "ended") {
    recordFinishedRoom(room);
    clearTurnTimer(room);
    broadcastLobby(io);
    return;
  }
  armTurnTimer(io, room);
}

function afterGameMutation(io: Server, room: Room): void {
  if (room.state.phase === "ended") recordFinishedRoom(room);
  queueRoomSnapshot(room);
  emitRoom(io, room);
  if (room.state.pausedById != null) armPauseTimer(io, room);
  else armTurnTimer(io, room);
}

function recordFinishedRoom(room: Room): void {
  if (room.resultRecorded || room.state.phase !== "ended") return;
  room.resultRecorded = true;
  persistReplay(room);
  count("finished");
  const matchId = room.state.matchId ?? null;
  const endedAt = Date.now();
  const leftIds = new Set(room.state.players
    .filter((player) => player.kind === "human" && offlineMsDuringGame(room.state, player.id, endedAt) >= gameSettings.leavePenaltyAfterMs())
    .map((player) => player.id));
  void recordOnlineMatch(matchId, room.code, room.state, leftIds).then((results) => {
    if (!results.size || rooms.get(room.code) !== room || room.state.matchId !== (matchId ?? undefined)) return;
    room.rankResults = results;
    // Seats show the new rank right away.
    for (const seat of room.state.players) {
      const result = results.get(seat.id);
      if (result?.ranked && result.rpAfter != null) seat.rankRp = result.rpAfter;
    }
    queueRoomSnapshot(room);
    emitRoom(io, room);
  }).catch((error: unknown) => {
    console.error("Riwayat pertandingan online gagal disimpan:", error);
  });
}

function queueRoomSnapshot(room: Room): void {
  trackPresence(room);
  if (!supabaseAdmin) return;
  const write = (room.persistQueue ?? Promise.resolve())
    .catch(() => undefined)
    .then(() => saveRoomSnapshot(room));
  room.persistQueue = write;
  void write.catch((error: unknown) => console.error(error));
}

function queueRoomDeletion(room: Room): void {
  if (!supabaseAdmin) return;
  const deletion = (room.persistQueue ?? Promise.resolve())
    .catch(() => undefined)
    .then(() => deleteRoomSnapshot(room.code));
  room.persistQueue = deletion;
  void deletion.catch((error: unknown) => console.error(error));
}

const app = express();
app.use(express.json({ limit: "2kb" }));
app.use("/api", management(
  () => [...rooms.values()].filter(r => r.state.phase.startsWith("turn_")).length,
  () => io.emit("cards:updated", catalog())
));
app.use(cors());
app.get("/health", (_req, res) => res.json({ ok: true }));
app.get("/api/rooms", (_req, res) => {
  res.json({ rooms: listPublicRooms() });
});
app.post("/api/profile/ensure", async (req, res) => {
  if (!supabaseAdmin) return res.status(503).json({ error: "Penyimpanan akun belum aktif di server." });
  const authorization = req.get("authorization") ?? "";
  const token = authorization.startsWith("Bearer ") ? authorization.slice(7) : "";
  const userId = await verifySupabaseAccessToken(token);
  if (!userId) return res.status(401).json({ error: "Sesi akun tidak valid. Masuk kembali." });

  const submittedName = typeof req.body?.displayName === "string" ? req.body.displayName.trim() : "";
  const displayName = (submittedName || "Pemain").slice(0, 20);
  const profileFields = "player_code,display_name";
  const existing = await supabaseAdmin.from("profiles").select(profileFields).eq("id", userId).maybeSingle();
  if (existing.error) {
    const missingCodeColumn = existing.error.code === "42703" || existing.error.code === "PGRST204";
    return res.status(500).json({ error: missingCodeColumn
      ? "Kolom kode pemain belum tersedia. Terapkan migration 0003_public_player_identity.sql di Supabase."
      : "Profil gagal dimuat dari Supabase." });
  }
  if (existing.data) return res.json({ profile: existing.data });

  const inserted = await supabaseAdmin.from("profiles").insert({ id: userId, display_name: displayName })
    .select(profileFields).single();
  if (!inserted.error && inserted.data) return res.json({ profile: inserted.data });

  // A profile trigger may create the row at the same time as this recovery request.
  if (inserted.error?.code === "23505") {
    const raced = await supabaseAdmin.from("profiles").select(profileFields).eq("id", userId).maybeSingle();
    if (!raced.error && raced.data) return res.json({ profile: raced.data });
  }
  const migrationMissing = inserted.error?.code === "42703" || inserted.error?.code === "PGRST204";
  return res.status(500).json({ error: migrationMissing
    ? "Kolom kode pemain belum tersedia. Terapkan migration 0003_public_player_identity.sql di Supabase."
    : "Profil pemain gagal dibuat. Coba muat ulang halaman." });
});

app.use("/admin", (_req, res, next) => { res.set("X-Robots-Tag", "noindex"); next(); });
app.use(STORAGE_URL_PREFIX, storageRoutes());
const clientDist = join(__dirname, "../../client/dist");
app.get("/api/runtime-config", (_req, res) => {
  const supabaseUrl = process.env.VITE_SUPABASE_URL?.trim() || process.env.SUPABASE_URL?.trim() || "";
  const supabasePublishableKey = process.env.VITE_SUPABASE_PUBLISHABLE_KEY?.trim()
    || process.env.VITE_SUPABASE_ANON_KEY?.trim()
    || "";
  res.setHeader("Cache-Control", "no-store");
  // Email/password is intentionally opt-in for local QA. Keep it disabled on
  // deployed environments unless explicitly configured by the operator.
  const devEmailAuth = process.env.CEKI_DEV_EMAIL_AUTH?.trim().toLowerCase() === "true";
  res.json({ supabaseUrl, supabasePublishableKey, devEmailAuth, firebase: firebaseWebConfig() });
});
function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]!);
}
function replaceMeta(html: string, pattern: RegExp, value: string): string {
  return html.replace(pattern, (_match, prefix: string, suffix: string) => `${prefix}${value}${suffix}`);
}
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
app.get("*", async (req, res, next) => {
  if (req.path.startsWith("/socket.io") || req.path.startsWith("/api")) {
    return next();
  }
  const profileCode = typeof req.query.profile === "string" ? req.query.profile.trim().toUpperCase() : "";
  if (/^CEKI-[A-Z0-9]{8}$/.test(profileCode) && supabaseAdmin) {
    try {
      const { data: profile } = await supabaseAdmin.from("profiles").select("display_name")
        .eq("player_code", profileCode).maybeSingle();
      if (profile?.display_name) {
        const title = escapeHtml(`${profile.display_name} · Profil Ceki Bali`);
        const description = escapeHtml(`Lihat profil publik ${profile.display_name} di komunitas Ceki Bali dan tambahkan sebagai teman.`);
        const url = escapeHtml(`https://cekibali.web.id/?profile=${encodeURIComponent(profileCode)}`);
        let html = await readFile(join(clientDist, "index.html"), "utf8");
        html = html.replace(/<title>[^<]*<\/title>/, () => `<title>${title}</title>`);
        html = replaceMeta(html, /(<meta property="og:title" content=")[^"]*("\s*\/?>)/, title);
        html = replaceMeta(html, /(<meta property="og:description" content=")[^"]*("\s*\/?>)/, description);
        html = replaceMeta(html, /(<meta property="og:url" content=")[^"]*("\s*\/?>)/, url);
        html = replaceMeta(html, /(<meta name="twitter:title" content=")[^"]*("\s*\/?>)/, title);
        html = replaceMeta(html, /(<meta name="twitter:description" content=")[^"]*("\s*\/?>)/, description);
        html = replaceMeta(html, /(<meta name="description" content=")[^"]*("\s*\/?>)/, description);
        html = replaceMeta(html, /(<link rel="canonical" href=")[^"]*("\s*\/?>)/, url);
        res.setHeader("Cache-Control", "public, max-age=300, stale-while-revalidate=600");
        res.type("html").send(html);
        return;
      }
    } catch (error) {
      console.warn("Profile share preview could not be resolved:", error);
    }
  }
  res.setHeader("Cache-Control", "no-cache, must-revalidate");
  res.sendFile(join(clientDist, "index.html"), (err) => {
    if (err) next(err);
  });
});

const httpServer = createServer(app);
const configuredOrigins = (process.env.CEKI_ALLOWED_ORIGINS ?? "")
  .split(",")
  .map((origin) => origin.trim())
  .filter(Boolean);
const allowedOrigins: string | string[] = configuredOrigins.includes("*") ? "*" : configuredOrigins;
const io = new Server(httpServer, {
  cors: { origin: allowedOrigins.length ? allowedOrigins : "*" },
});

io.use((socket, next) => {
  if (!supabaseAdmin) return next();
  void verifySupabaseAccessToken(socket.handshake.auth?.accessToken)
    .then((userId) => {
      if (!userId) return next(new Error("Autentikasi Supabase gagal."));
      socket.data.userId = userId;
      next();
    })
    .catch((error: unknown) => {
      console.warn("Socket auth failed:", error);
      next(new Error("Tidak bisa memverifikasi sesi."));
    });
});

io.on("connection", (socket) => {
  socket.join(LOBBY_CHANNEL);
  socket.emit("lobby:rooms", listPublicRooms());

  const authenticatedUserId = socket.data.userId as string | undefined;
  if (authenticatedUserId) {
    const sockets = onlineUserSockets.get(authenticatedUserId) ?? new Set<string>();
    const wasOffline = sockets.size === 0;
    sockets.add(socket.id);
    onlineUserSockets.set(authenticatedUserId, sockets);
    socket.join(friendsUserRoom(authenticatedUserId));
    if (wasOffline) io.to(friendsWatchRoom(authenticatedUserId)).emit("friends:presence", { userId: authenticatedUserId, online: true });
  }

  socket.on("friends:watch", async (payload: { playerIds?: unknown }, ack?: (r: unknown) => void) => {
    const userId = socket.data.userId as string | undefined;
    if (!userId || !supabaseAdmin) return ack?.({ ok: false, error: "Akun teman belum terhubung." });
    const requested = Array.isArray(payload?.playerIds)
      ? payload.playerIds.filter((id): id is string => typeof id === "string" && /^[0-9a-f-]{36}$/i.test(id)).slice(0, 150)
      : [];
    const { data, error } = await supabaseAdmin.from("player_friends")
      .select("user_low,user_high")
      .eq("status", "accepted")
      .or(`user_low.eq.${userId},user_high.eq.${userId}`);
    if (error) return ack?.({ ok: false, error: "Tidak dapat memeriksa teman." });
    const accepted = new Set((data ?? []).map((row) => row.user_low === userId ? row.user_high : row.user_low));
    const allowed = [...new Set(requested)].filter((id) => accepted.has(id));
    const previous = (socket.data.watchedFriendIds as string[] | undefined) ?? [];
    for (const id of previous) socket.leave(friendsWatchRoom(id));
    for (const id of allowed) socket.join(friendsWatchRoom(id));
    socket.data.watchedFriendIds = allowed;
    ack?.({ ok: true, online: Object.fromEntries(allowed.map((id) => [id, (onlineUserSockets.get(id)?.size ?? 0) > 0])) });
  });

  socket.on("friends:deliver-invite", async (payload: { inviteId?: string }, ack?: (r: unknown) => void) => {
    const userId = socket.data.userId as string | undefined;
    const room = findRoomBySocket(socket.id);
    if (!userId || !supabaseAdmin || !room || room.state.phase !== "waiting" || room.sockets.get(socket.id) !== userId) {
      return ack?.({ ok: false, error: "Buat meja tunggu sebelum mengundang teman." });
    }
    const inviteId = payload?.inviteId ?? "";
    const { data: invite, error } = await supabaseAdmin.from("player_game_invites")
      .select("id,to_user,room_code,room_name")
      .eq("id", inviteId).eq("from_user", userId).eq("room_code", room.code).eq("status", "pending")
      .maybeSingle();
    if (error || !invite) return ack?.({ ok: false, error: "Undangan meja tidak valid." });
    const sender = room.state.players.find((player) => player.id === userId);
    const sockets = onlineUserSockets.get(invite.to_user);
    if (sockets?.size) io.to(friendsUserRoom(invite.to_user)).emit("friends:game-invite", {
      id: invite.id, fromName: sender?.name ?? "Teman", playerCode: "", roomName: invite.room_name, code: invite.room_code,
    });
    ack?.({ ok: true, delivered: Boolean(sockets?.size) });
  });

  /** Public and Ceki Kilat games in progress. Players are never offered their own table. */
  socket.on("spectate:list", (_payload: unknown, ack?: (r: unknown) => void) => {
    const userId = socket.data.userId as string | undefined;
    const now = Date.now();
    const games = [...liveGames.values()]
      .filter((live) => !(userId && live.playerIds.has(userId)))
      .filter((live) => live.endedAt == null || visibleMoveCount(live, now) < live.actions.length)
      .sort((a, b) => b.startedAt - a.startedAt)
      .slice(0, 40)
      .map((live) => ({
        code: live.code,
        roomName: live.roomName,
        kind: live.kind,
        playerNames: live.playerNames,
        startedAt: live.startedAt,
        watchableAt: live.startedAt + gameSettings.spectateDelayMs(),
      }));
    ack?.({ ok: true, serverNow: now, delayMs: gameSettings.spectateDelayMs(), games });
  });

  /**
   * Delayed moves of a live game. `from` is how many moves the viewer already
   * has; the deal is only sent with the first request.
   */
  socket.on("spectate:watch", (payload: { code?: unknown; from?: unknown }, ack?: (r: unknown) => void) => {
    const code = typeof payload?.code === "string" ? payload.code.toUpperCase().trim().slice(0, 8) : "";
    const live = liveGames.get(code);
    if (!live) return ack?.({ ok: false, error: "Permainan ini tidak bisa ditonton lagi." });
    const userId = socket.data.userId as string | undefined;
    if (userId && live.playerIds.has(userId)) return ack?.({ ok: false, error: "Kamu sedang bermain di meja ini." });
    const now = Date.now();
    if (now < live.startedAt + gameSettings.spectateDelayMs()) {
      return ack?.({ ok: false, error: `Permainan bisa ditonton ${Math.round(gameSettings.spectateDelayMs() / 1000)} detik setelah dimulai.`, watchableAt: live.startedAt + gameSettings.spectateDelayMs(), serverNow: now });
    }
    const visible = visibleMoveCount(live, now);
    const from = Math.min(visible, Math.max(0, Math.floor(Number(payload?.from) || 0)));
    const data = anonymizeReplay(live.initial, live.actions.slice(0, visible));
    ack?.({
      ok: true,
      serverNow: now,
      delayMs: gameSettings.spectateDelayMs(),
      roomName: live.roomName,
      kind: live.kind,
      playerNames: live.playerNames,
      initial: from === 0 ? data.initial : undefined,
      actions: data.actions.slice(from),
      total: visible,
      finished: live.endedAt != null && visible >= live.actions.length,
    });
  });

  socket.on("lobby:list", (ack?: (r: unknown) => void) => {
    const roomsList = listPublicRooms();
    ack?.({ ok: true, rooms: roomsList });
    socket.emit("lobby:rooms", roomsList);
  });

  socket.on("room:quick-match", (payload: { name?: string; clientId?: string }, ack?: (r: unknown) => void) => {
    const name = (payload?.name || "Pemain").trim().slice(0, 20) || "Pemain";
    const playerId = socket.data.userId ?? resolveClientId(payload?.clientId, socket.id);
    let room = [...rooms.values()]
      .filter((candidate) => candidate.state.phase === "waiting" && candidate.state.quickMatchStartedAt && candidate.state.players.length < 5 && !candidate.state.players.some((p) => p.id === playerId))
      .sort((a, b) => a.state.players.length - b.state.players.length)[0];

    if (!room) {
      const code = makeCode();
      const state = createLobbyState({ ownerId: playerId, ownerName: name, maxPlayers: 5, roomCode: code, roomName: "Ceki Kilat", visibility: "private" });
      state.quickMatchStartedAt = Date.now();
      state.quickMatchWaitMs = gameSettings.quickMatchWaitMs();
      room = { code, state, sockets: new Map(), turnTimer: null, timerSeat: null, timerPhase: null, pauseTimer: null, startTimer: null, startDeadlineAt: null, tableActionCooldownUntil: 0 };
      rooms.set(code, room);
      count("rooms");
      room.quickMatchTimer = setTimeout(() => startQuickMatch(io, room!), quickMatchWaitMs(state));
    } else {
      const added = addHumanToLobby(room, { id: playerId, name });
      if (!added.ok) return ack?.({ ok: false, error: added.error });
    }

    detachSocketFromAllRooms(socket.id);
    room.sockets.set(socket.id, playerId);
    clearDisconnectTimer(room, playerId);
    socket.leave(LOBBY_CHANNEL);
    socket.join(room.code);
    if (room.state.players.length >= 5) startQuickMatch(io, room);
    queueRoomSnapshot(room);
    ack?.({ ok: true, code: room.code, playerId, public: roomPublicState(room), private: toPrivateView(room.state, playerId) });
    emitRoom(io, room);
    broadcastLobby(io);
    void hydrateAvatars(io, room);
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
      queueRoomSnapshot(nextRoom);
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
    clearDisconnectTimer(nextRoom, playerId);
    queueRoomSnapshot(previousRoom);
    queueRoomSnapshot(nextRoom);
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
    void hydrateAvatars(io, nextRoom);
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
    clearDisconnectTimer(nextRoom, playerId);
    queueRoomSnapshot(previousRoom);
    queueRoomSnapshot(nextRoom);
    socket.join(nextRoom.code);
    ack?.({ ok: true, code, playerId });
    emitRoom(io, nextRoom);
    broadcastLobby(io);
    void hydrateAvatars(io, nextRoom);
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
      const playerId = socket.data.userId ?? resolveClientId(payload.clientId, socket.id);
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
      queueRoomSnapshot(room);
      count("rooms");
      socket.leave(LOBBY_CHANNEL);
      socket.join(code);
      ack?.({
        ok: true,
        code,
        playerId,
        public: roomPublicState(room),
        private: toPrivateView(state, playerId),
      });
      emitRoom(io, room);
      broadcastLobby(io);
      void hydrateAvatars(io, room);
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
      const playerId = socket.data.userId ?? resolveClientId(payload.clientId, socket.id);
      // Already in room (refresh before start)
      if (room.state.players.some((p) => p.id === playerId)) {
        detachSocketFromAllRooms(socket.id);
        room.sockets.set(socket.id, playerId);
        clearDisconnectTimer(room, playerId);
        const p = room.state.players.find((x) => x.id === playerId)!;
        p.connected = true;
        p.name = name;
        queueRoomSnapshot(room);
        socket.leave(LOBBY_CHANNEL);
        socket.join(code);
        ack?.({
          ok: true,
          code,
          playerId,
          public: roomPublicState(room),
          private: toPrivateView(room.state, playerId),
        });
        emitRoom(io, room);
        void hydrateAvatars(io, room);
        return;
      }
      const added = addHumanToLobby(room, { id: playerId, name });
      if (!added.ok) {
        ack?.({ ok: false, error: added.error });
        return;
      }
      detachSocketFromAllRooms(socket.id);
      room.sockets.set(socket.id, playerId);
      queueRoomSnapshot(room);
      socket.leave(LOBBY_CHANNEL);
      socket.join(code);
      ack?.({
        ok: true,
        code,
        playerId,
        public: roomPublicState(room),
        private: toPrivateView(room.state, playerId),
      });
      emitRoom(io, room);
      broadcastLobby(io);
      void hydrateAvatars(io, room);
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
      const playerId = socket.data.userId ?? resolveClientId(payload.clientId, socket.id);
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
      clearDisconnectTimer(room, playerId);
      queueRoomSnapshot(room);
      socket.leave(LOBBY_CHANNEL);
      socket.join(code);
      ack?.({
        ok: true,
        code,
        playerId,
        public: roomPublicState(room),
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
      if (room.state.phase === "waiting") void hydrateAvatars(io, room);
    }
  );

  /** Host cancels a waiting table: everyone is sent back to the lobby. */
  socket.on("room:close", (_payload, ack?: (r: unknown) => void) => {
    const room = findRoomBySocket(socket.id);
    if (!room) return ack?.({ ok: false, error: "Tidak sedang di meja." });
    if (room.sockets.get(socket.id) !== room.state.ownerId) return ack?.({ ok: false, error: "Hanya host yang bisa membatalkan meja." });
    if (room.state.phase !== "waiting") return ack?.({ ok: false, error: "Permainan sudah dimulai." });
    const hostName = room.state.players.find((player) => player.id === room.state.ownerId)?.name ?? "Host";
    for (const [otherSocketId] of room.sockets) {
      const other = io.sockets.sockets.get(otherSocketId);
      other?.leave(room.code);
      other?.join(LOBBY_CHANNEL);
      if (otherSocketId !== socket.id) io.to(otherSocketId).emit("room:closed", { code: room.code, hostName });
    }
    room.sockets.clear();
    deleteRoom(room);
    ack?.({ ok: true });
    broadcastLobby(io);
  });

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
    beginReplay(room);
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
    queueRoomSnapshot(room);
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
    queueRoomSnapshot(room);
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
    const action = typeof payload?.kind === "string" ? gameSettings.tableAction(payload.kind) : undefined;
    if (!action) return ack?.({ ok: false, error: "Aksi ini sedang tidak tersedia." });
    const now = Date.now();
    if (now < room.tableActionCooldownUntil) {
      return ack?.({ ok: false, error: "Meja masih cooldown.", cooldownUntil: room.tableActionCooldownUntil });
    }
    const playerId = room.sockets.get(socket.id)!;
    const player = room.state.players.find((item) => item.id === playerId);
    if (!player) return ack?.({ ok: false, error: "Pemain tidak ditemukan di meja." });
    room.tableActionCooldownUntil = now + gameSettings.tableActionCooldownMs();
    io.to(room.code).emit("game:table-action-notice", {
      id: `${now}-${Math.random().toString(36).slice(2, 8)}`,
      kind: action.code,
      playerName: player.name,
      at: now,
      cooldownUntil: room.tableActionCooldownUntil,
      line: action.line,
      icon: action.icon,
      effect: action.effect,
      soundPath: gameSettings.actionSoundsEnabled() ? action.sound_path ?? null : null,
    });
    ack?.({ ok: true, cooldownUntil: room.tableActionCooldownUntil });
  });

  // Soundboard: one sound per table at a time, then a cooldown (Setting → Suara).
  socket.on("game:sound", (payload: { code?: string }, ack?: (r: unknown) => void) => {
    const room = findRoomBySocket(socket.id);
    if (!room || room.state.phase === "waiting") return ack?.({ ok: false, error: "Suara hanya bisa dipakai saat bermain." });
    const sound = typeof payload?.code === "string" ? gameSettings.tableSound(payload.code) : undefined;
    if (!sound) return ack?.({ ok: false, error: "Suara ini sedang tidak tersedia." });
    const now = Date.now();
    if (now < (room.soundCooldownUntil ?? 0)) return ack?.({ ok: false, error: "Tunggu sebentar.", cooldownUntil: room.soundCooldownUntil });
    const playerId = room.sockets.get(socket.id)!;
    const player = room.state.players.find((item) => item.id === playerId);
    if (!player) return ack?.({ ok: false, error: "Pemain tidak ditemukan di meja." });
    room.soundCooldownUntil = now + gameSettings.soundCooldownMs();
    io.to(room.code).emit("game:sound-notice", {
      id: `${now}-${Math.random().toString(36).slice(2, 8)}`,
      code: sound.code,
      name: sound.name,
      soundPath: sound.sound_path,
      playerName: player.name,
      at: now,
      cooldownUntil: room.soundCooldownUntil,
    });
    ack?.({ ok: true, cooldownUntil: room.soundCooldownUntil });
  });

  socket.on("game:cosmetics-refresh", () => {
    const room = findRoomBySocket(socket.id);
    const userId = socket.data.userId;
    if (!room || !userId || !room.state.players.some((player) => player.id === userId && player.kind === "human")) return;
    invalidateSeatCosmetics(userId);
    void hydrateAvatars(io, room);
  });

  socket.on("game:player-reaction", (payload: { emoji?: string }) => {
    const room = findRoomBySocket(socket.id);
    if (!room || room.state.phase === "waiting") return;
    if (typeof payload?.emoji !== "string" || !gameSettings.isReactionEmoji(payload.emoji)) return;
    const now = Date.now();
    if (now < (reactionCooldownBySocket.get(socket.id) ?? 0)) return;
    const playerId = room.sockets.get(socket.id)!;
    const player = room.state.players.find((item) => item.id === playerId);
    if (!player) return;
    reactionCooldownBySocket.set(socket.id, now + 900);
    io.to(room.code).emit("game:player-reaction", {
      id: `${now}-${Math.random().toString(36).slice(2, 8)}`,
      playerId,
      playerName: player.name,
      emoji: payload.emoji,
      at: now,
    });
  });

  socket.on("voice:hello", () => {
    const room = findRoomBySocket(socket.id);
    if (!room || room.state.phase === "waiting") return;
    const playerId = room.sockets.get(socket.id)!;
    const player = room.state.players.find((item) => item.id === playerId);
    if (!player) return;
    for (const [targetSocketId, targetPlayerId] of room.sockets) {
      if (targetPlayerId !== playerId) io.to(targetSocketId).emit("voice:hello", { playerId, playerName: player.name });
    }
  });

  socket.on("voice:signal", (payload: { toPlayerId?: string; signal?: { type?: string; description?: RTCSessionDescriptionInit; candidate?: RTCIceCandidateInit } }) => {
    const room = findRoomBySocket(socket.id);
    if (!room || room.state.phase === "waiting") return;
    const fromPlayerId = room.sockets.get(socket.id)!;
    const fromPlayer = room.state.players.find((item) => item.id === fromPlayerId);
    const signal = payload?.signal;
    if (!fromPlayer || typeof payload?.toPlayerId !== "string" || !signal) return;
    if (signal.type !== "description" && signal.type !== "candidate") return;
    const encoded = JSON.stringify(signal);
    if (encoded.length > 20_000) return;
    const targets = [...room.sockets].filter(([, playerId]) => playerId === payload.toPlayerId);
    for (const [targetSocketId] of targets) io.to(targetSocketId).emit("voice:signal", { fromPlayerId, signal });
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
      const action: GameAction = {
        type: "DRAW",
        source: payload.source,
        discardPlayerId: payload.discardPlayerId,
        playerId,
      };
      const result = applyAction(room.state, action);
      if (!result.ok) {
        ack?.({ ok: false, error: result.error });
        return;
      }
      recordMove(room, action);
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
      const action: GameAction = {
        type: "DISCARD",
        instanceId: payload.instanceId,
        playerId,
      };
      const result = applyAction(room.state, action);
      if (!result.ok) {
        ack?.({ ok: false, error: result.error });
        return;
      }
      recordMove(room, action);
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
    queueRoomSnapshot(room);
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
      const action: GameAction = {
        type: "REORDER_HAND",
        order: Array.isArray(payload?.order) ? payload.order : [],
        playerId,
      };
      const result = applyAction(room.state, action);
      if (!result.ok) {
        ack?.({ ok: false, error: result.error });
        return;
      }
      recordMove(room, action);
      room.state = result.state;
      ack?.({ ok: true });
      queueRoomSnapshot(room);
      // Idle timer may have been refreshed if current player reordered
      armTurnTimer(io, room);
      const privateView = toPrivateView(room.state, playerId);
      socket.emit("game:sync", {
        serverNow: Date.now(),
        public: roomPublicState(room),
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
    reactionCooldownBySocket.delete(socket.id);
    leaveCurrentRoom(socket, io, { permanent: false });
    const userId = socket.data.userId as string | undefined;
    if (userId) {
      const sockets = onlineUserSockets.get(userId);
      sockets?.delete(socket.id);
      if (!sockets?.size) {
        onlineUserSockets.delete(userId);
        io.to(friendsWatchRoom(userId)).emit("friends:presence", { userId, online: false });
      }
      const watched = (socket.data.watchedFriendIds as string[] | undefined) ?? [];
      for (const friendId of watched) socket.leave(friendsWatchRoom(friendId));
    }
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

function clearDisconnectTimer(room: Room, playerId: string): void {
  const timer = room.disconnectTimers?.get(playerId);
  if (timer) clearTimeout(timer);
  room.disconnectTimers?.delete(playerId);
}

function clearAllDisconnectTimers(room: Room): void {
  for (const timer of room.disconnectTimers?.values() ?? []) clearTimeout(timer);
  room.disconnectTimers?.clear();
}

function isPlayerAttached(room: Room, playerId: string): boolean {
  return [...room.sockets.values()].includes(playerId);
}

/** Waiting and finished rooms close once nobody is attached and no seat is still held. */
function isRoomAbandoned(room: Room): boolean {
  return (room.state.phase === "waiting" || room.state.phase === "ended")
    && room.sockets.size === 0
    && !room.disconnectTimers?.size;
}

function deleteRoom(room: Room): void {
  clearTurnTimer(room);
  clearPauseTimer(room);
  clearStartCountdown(room);
  clearQuickMatchTimer(room);
  clearBotTimer(room);
  clearAllDisconnectTimers(room);
  finishLiveGame(room.code);
  rooms.delete(room.code);
  queueRoomDeletion(room);
}

function scheduleSeatRelease(io: Server, room: Room, playerId: string): void {
  clearDisconnectTimer(room, playerId);
  const timers = room.disconnectTimers ?? (room.disconnectTimers = new Map());
  timers.set(playerId, setTimeout(() => {
    timers.delete(playerId);
    if (rooms.get(room.code) !== room || isPlayerAttached(room, playerId)) return;
    if (room.state.phase === "waiting") room.state = removePlayer(room.state, playerId).state;
    if (isRoomAbandoned(room)) deleteRoom(room);
    else {
      queueRoomSnapshot(room);
      emitRoom(io, room);
    }
    broadcastLobby(io);
  }, gameSettings.disconnectGraceMs()));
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
  // Another tab of the same player may still be attached; then nothing changes.
  if (playerId && (opts?.permanent || !isPlayerAttached(room, playerId))) {
    if (opts?.permanent) {
      clearDisconnectTimer(room, playerId);
      room.state = removePlayer(room.state, playerId).state;
    } else {
      // Unexpected disconnect: keep the seat so the player can come back.
      const p = room.state.players.find((x) => x.id === playerId);
      if (p) p.connected = false;
      room.state = {
        ...room.state,
        lastAction: `${p?.name ?? "Pemain"} disconnected`,
      };
      if (room.state.phase === "waiting" || room.state.phase === "ended") scheduleSeatRelease(io, room, playerId);
    }
  }
  if (isRoomAbandoned(room)) {
    deleteRoom(room);
  } else {
    // Mid-game rooms and rooms with held seats stay in memory for rejoin.
    queueRoomSnapshot(room);
    if (room.sockets.size > 0) emitRoom(io, room);
  }
  broadcastLobby(io);
}

function findRoomBySocket(socketId: string): Room | undefined {
  for (const room of rooms.values()) {
    if (room.sockets.has(socketId)) return room;
  }
  return undefined;
}

function isGameInProgress(state: FullGameState): boolean {
  return state.phase === "turn_choose_source" || state.phase === "turn_must_discard";
}

async function startServer(): Promise<void> {
  await initializeAdminStorage();
  const savedRooms = await loadRoomSnapshots();
  for (const saved of savedRooms) {
    const room: Room = {
      code: saved.code,
      state: saved.state,
      sockets: new Map(),
      turnTimer: null,
      timerSeat: null,
      timerPhase: null,
      pauseTimer: null,
      startTimer: null,
      startDeadlineAt: null,
      tableActionCooldownUntil: 0,
      rematchRoomCode: saved.rematchRoomCode,
      // Games in progress keep their replay log, so they stay watchable and still get a replay.
      // Finished rooms never restore it: their replay was already saved when the game ended.
      replay: isGameInProgress(saved.state) ? saved.replay ?? null : null,
    };
    // Server downtime is not the players' fault: restart their offline clocks now.
    if (isGameRunning(room.state)) {
      const restoredAt = Date.now();
      for (const id of Object.keys(room.state.offlineSince ?? {})) room.state.offlineSince![id] = restoredAt;
      trackPresence(room, restoredAt);
    }
    rooms.set(room.code, room);
    if (room.replay) registerLiveGame(room);
    if (room.state.phase === "waiting" && room.state.quickMatchStartedAt) {
      const remaining = room.state.quickMatchStartedAt + quickMatchWaitMs(room.state) - Date.now();
      if (remaining <= 0) startQuickMatch(io, room);
      else room.quickMatchTimer = setTimeout(() => startQuickMatch(io, room), remaining);
    }
    if (room.state.phase === "ended") recordFinishedRoom(room);
  }
  if (savedRooms.length) {
    console.log(`Restored ${savedRooms.length} saved room(s) from Supabase`);
    for (const room of rooms.values()) {
      if (room.state.pausedById != null) armPauseTimer(io, room);
      else armTurnTimer(io, room);
    }
  }
  startPushRelay();
  startSettingsRefresh();
  // Closes the season that ended (archive + rewards) and opens the new quarter,
  // even when nobody finishes a match right after midnight Bali time.
  const rollSeason = () => void ensureCurrentSeason().catch((error: unknown) => console.error(error));
  rollSeason();
  setInterval(rollSeason, 60 * 60_000).unref();
  httpServer.listen(PORT, "0.0.0.0", () => {
    console.log(`Ceki server on http://0.0.0.0:${PORT} · uploads in ${STORAGE_DIR}`);
  });
}

void startServer().catch((error: unknown) => {
  console.error("Ceki server startup failed:", error);
  process.exitCode = 1;
});
