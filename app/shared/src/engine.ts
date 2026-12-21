import { buildFullDeck, createRng, shuffle } from "./deck.js";
import {
  completeWait,
  findAllMeldPartition,
  getWaitingHand,
  getWaitingType,
  isCekiHand,
  isWinningHand,
} from "./groups.js";
import type {
  ActionResult,
  CardInstance,
  FullGameState,
  GameAction,
  Player,
  PlayerKind,
  PrivateView,
  PublicGameState,
  RevealedMeld,
  RoomVisibility,
} from "./types.js";

const HAND_SIZE = 11;
export const SHUFFLE_MS = 1350;
export const PACKET_MS = 480;
export const ARRANGE_MS = 10_000;
/** Idle (no activity) timeout per turn phase before auto-play. */
export const TURN_TIMEOUT_MS = 20_000;
export const TURN_TIMEOUT_SEC = TURN_TIMEOUT_MS / 1000;
export const GAME_PAUSE_MS = 3 * 60_000;

function cloneState(state: FullGameState): FullGameState {
  return {
    ...state,
    players: state.players.map((p) => ({
      ...p,
      hand: p.hand.map((c) => ({ ...c })),
    })),
    stock: state.stock.map((c) => ({ ...c })),
    discardPiles: Object.fromEntries(Object.entries(state.discardPiles ?? Object.fromEntries(state.players.map((p) => [p.id, []]))).map(([id, cards]) => [id, cards.map((c) => ({ ...c }))])),
    discardOrder: [...(state.discardOrder ?? Object.values(state.discardPiles ?? {}).flat().map((card) => card.instanceId))],
    drawnCard: state.drawnCard ? { ...state.drawnCard } : null,
    drawSource: state.drawSource ?? null,
    winningCard: state.winningCard ? { ...state.winningCard } : null,
    takenFromDiscard: Object.fromEntries(Object.entries(state.takenFromDiscard ?? {}).map(([id, cards]) => [id, cards.map((c) => ({ ...c }))])),
    discardLocks: (state.discardLocks ?? []).map((lock) => ({ ...lock })),
  };
}

/**
 * Hand cards the player may not discard: same cardId as one of their discards
 * that the next player took and still holds.
 * - A player who is already nyaga or mecari has no locks at all.
 * - Otherwise a locked card may still be discarded when that discard leaves the
 *   player nyaga or mecari.
 * If every card would be blocked, none are, so the turn can always finish.
 */
export function getBlockedDiscardIds(state: FullGameState, playerId: string): string[] {
  const player = state.players.find((p) => p.id === playerId);
  const locked = new Set((state.discardLocks ?? []).filter((l) => l.ownerId === playerId).map((l) => l.cardId));
  if (!player || !locked.size) return [];
  const choosing = player.hand.length === HAND_SIZE + 1;
  if (isAlreadyWaiting(state, player, choosing)) return [];
  const blocked = player.hand.filter((card) => locked.has(card.cardId) &&
    !(choosing && getWaitingHand(player.hand.filter((c) => c.instanceId !== card.instanceId))));
  if (choosing && blocked.length === player.hand.length) return [];
  return blocked.map((card) => card.instanceId);
}

/**
 * True when the player's 11-card hand before this turn's draw is nyaga or mecari.
 * Before drawing that is the hand itself; after drawing it is the hand without the drawn card.
 */
function isAlreadyWaiting(state: FullGameState, player: Player, choosing: boolean): boolean {
  if (!choosing) return player.hand.length === HAND_SIZE && Boolean(getWaitingHand(player.hand));
  const drawnId = state.players[state.currentSeat]?.id === player.id ? state.drawnCard?.instanceId : undefined;
  if (!drawnId || !player.hand.some((card) => card.instanceId === drawnId)) return false;
  return Boolean(getWaitingHand(player.hand.filter((card) => card.instanceId !== drawnId)));
}

/** Card thrown when a turn times out: the drawn card if allowed, else the last allowed card. */
export function chooseAutoDiscardId(state: FullGameState): string | undefined {
  const current = state.players[state.currentSeat];
  if (!current) return undefined;
  const blocked = new Set(getBlockedDiscardIds(state, current.id));
  const drawnId = state.drawnCard?.instanceId;
  if (drawnId && !blocked.has(drawnId) && current.hand.some((c) => c.instanceId === drawnId)) return drawnId;
  return [...current.hand].reverse().find((c) => !blocked.has(c.instanceId))?.instanceId;
}

/** Refresh deadline for the current play phase (or clear if not playing). */
export function refreshTurnDeadline(
  state: FullGameState,
  now = Date.now()
): FullGameState {
  const s = cloneState(state);
  if (
    s.phase === "turn_choose_source" ||
    s.phase === "turn_must_discard"
  ) {
    s.turnDeadlineAt = now + TURN_TIMEOUT_MS;
  } else {
    s.turnDeadlineAt = null;
  }
  return s;
}

export function createLobbyState(opts: {
  ownerId: string;
  ownerName: string;
  maxPlayers?: number;
  roomCode?: string;
  roomName?: string;
  visibility?: RoomVisibility;
  seed?: number;
}): FullGameState {
  return {
    phase: "waiting",
    players: [
      {
        id: opts.ownerId,
        name: opts.ownerName,
        kind: "human",
        seat: 0,
        hand: [],
        connected: true,
      },
    ],
    currentSeat: 0,
    stock: [],
    discardPiles: { [opts.ownerId]: [] },
    discardOrder: [],
    drawnCard: null,
    drawSource: null,
    winnerId: null,
    lastAction: null,
    maxPlayers: opts.maxPlayers ?? 5,
    ownerId: opts.ownerId,
    roomCode: opts.roomCode,
    roomName: opts.roomName?.trim() || opts.ownerName,
    visibility: opts.visibility ?? "private",
    rngSeed: opts.seed ?? Date.now(),
    turnDeadlineAt: null,
    pausedById: null,
    pauseDeadlineAt: null,
    pauseRemainingTurnMs: null,
    winningCard: null,
  };
}

export function addPlayer(
  state: FullGameState,
  player: { id: string; name: string; kind?: PlayerKind; avatarStyle?: string | null; avatarSeed?: string | null }
): ActionResult {
  const s = cloneState(state);
  if (s.phase !== "waiting") {
    return { ok: false, error: "Game already started", state: s };
  }
  if (s.players.some((p) => p.id === player.id)) {
    return { ok: false, error: "Already in room", state: s };
  }
  if (s.players.length >= s.maxPlayers) {
    return { ok: false, error: "Room full", state: s };
  }
  s.players.push({
    id: player.id,
    name: player.name,
    kind: player.kind ?? "human",
    seat: s.players.length,
    hand: [],
    connected: true,
    ...(player.avatarStyle ? { avatarStyle: player.avatarStyle, avatarSeed: player.avatarSeed ?? null } : {}),
  });
  s.discardPiles[player.id] = [];
  s.lastAction = `${player.name} joined`;
  return { ok: true, state: s };
}

export function removePlayer(
  state: FullGameState,
  playerId: string
): ActionResult {
  const s = cloneState(state);
  if (s.phase !== "waiting") {
    const p = s.players.find((x) => x.id === playerId);
    if (p) p.connected = false;
    s.lastAction = `${p?.name ?? playerId} disconnected`;
    return { ok: true, state: s };
  }
  s.players = s.players
    .filter((p) => p.id !== playerId)
    .map((p, i) => ({ ...p, seat: i }));
  delete s.discardPiles[playerId];
  if (s.ownerId === playerId && s.players[0]) {
    // Bots cannot run a room, so hand ownership to a human when one is left.
    s.ownerId = (s.players.find((p) => p.kind === "human") ?? s.players[0]).id;
  }
  return { ok: true, state: s };
}

export function startGame(state: FullGameState): ActionResult {
  const s = cloneState(state);
  if (s.phase !== "waiting") {
    return { ok: false, error: "Already started", state: s };
  }
  if (s.players.length < 2) {
    return { ok: false, error: "Need at least 2 players", state: s };
  }

  const rng = createRng(s.rngSeed);
  let deck = shuffle(buildFullDeck(4), rng);

  for (const p of s.players) {
    p.hand = deck.splice(0, HAND_SIZE);
  }
  s.challengeModes = Object.fromEntries(s.players.map((p) => {
    const waiting = getWaitingType(p.hand);
    return [p.id, { mecari: waiting === "mecari", nyaga: waiting === "nyaga" }];
  }));
  s.stock = deck;
  s.discardPiles = Object.fromEntries(s.players.map((p) => [p.id, []]));
  s.discardOrder = [];
  s.takenFromDiscard = {};
  s.discardLocks = [];
  s.drawnCard = null;
  s.drawSource = null;
  s.winnerId = null;
  s.currentSeat = 0;
  s.phase = "turn_choose_source";
  s.dealStartedAt = Date.now();
  s.readyAt = s.dealStartedAt + SHUFFLE_MS + s.players.length * 4 * PACKET_MS + ARRANGE_MS;
  s.lastAction = "Game started";
  s.turnDeadlineAt = s.readyAt + TURN_TIMEOUT_MS;
  return { ok: true, state: s };
}

export function createOfflineGame(opts: {
  humanId: string;
  humanName: string;
  botCount: number;
  seed?: number;
}): FullGameState {
  let state = createLobbyState({
    ownerId: opts.humanId,
    ownerName: opts.humanName,
    maxPlayers: 1 + opts.botCount,
    seed: opts.seed,
  });
  for (let i = 0; i < opts.botCount; i++) {
    const r = addPlayer(state, {
      id: `bot-${i + 1}`,
      name: `Bot ${i + 1}`,
      kind: "bot",
    });
    state = r.state;
  }
  return startGame(state).state;
}

function playerById(state: FullGameState, id: string): Player | undefined {
  return state.players.find((p) => p.id === id);
}

function advanceTurn(s: FullGameState, now = Date.now()): void {
  s.currentSeat = (s.currentSeat + 1) % s.players.length;
  s.drawnCard = null;
  s.drawSource = null;
  s.phase = "turn_choose_source";
  s.turnDeadlineAt = now + TURN_TIMEOUT_MS;
}

export function applyAction(
  state: FullGameState,
  action: GameAction
): ActionResult {
  const s = cloneState(state);
  const finishAction = (): ActionResult => {
    s.challengeModes ??= {};
    for (const player of s.players) {
      const waiting = getWaitingType(player.hand);
      const previous = s.challengeModes[player.id] ?? { mecari: false, nyaga: false };
      s.challengeModes[player.id] = {
        mecari: previous.mecari || waiting === "mecari",
        nyaga: previous.nyaga || waiting === "nyaga",
      };
    }
    return { ok: true, state: s };
  };

  if (s.pausedById) {
    return { ok: false, error: "Permainan sedang dijeda", state: s };
  }

  // Reorder hand anytime during a live game (even when not your turn)
  if (action.type === "REORDER_HAND") {
    if (s.phase === "waiting" || s.phase === "ended") {
      return { ok: false, error: "Game not in progress", state: s };
    }
    const actor = playerById(s, action.playerId);
    if (!actor) return { ok: false, error: "Unknown player", state: s };
    const ids = new Set(actor.hand.map((c) => c.instanceId));
    if (
      action.order.length !== actor.hand.length ||
      new Set(action.order).size !== action.order.length ||
      action.order.some((id) => !ids.has(id))
    ) {
      return { ok: false, error: "Invalid hand order", state: s };
    }
    const map = new Map(actor.hand.map((c) => [c.instanceId, c]));
    actor.hand = action.order.map((id) => map.get(id)!);
    // Idle timer: only reset when current player is rearranging (still "active")
    if (
      Date.now() >= (s.readyAt ?? 0) &&
      actor.seat === s.currentSeat &&
      (s.phase === "turn_choose_source" || s.phase === "turn_must_discard")
    ) {
      s.turnDeadlineAt = Date.now() + TURN_TIMEOUT_MS;
    }
    return { ok: true, state: s };
  }

  if (s.phase === "ended" || s.phase === "waiting") {
    return { ok: false, error: "Game not in progress", state: s };
  }

  const actor = playerById(s, action.playerId);
  if (!actor) return { ok: false, error: "Unknown player", state: s };
  if (actor.seat !== s.currentSeat) {
    return { ok: false, error: "Not your turn", state: s };
  }

  if (Date.now() < (s.readyAt ?? 0)) {
    return { ok: false, error: "Susun kartu terlebih dahulu", state: s };
  }

  switch (action.type) {
    case "DRAW": {
      if (s.phase !== "turn_choose_source") {
        return { ok: false, error: "Cannot draw now", state: s };
      }
      if (action.source === "discard") {
        const globalTopId = s.discardOrder.at(-1);
        const previousSeat = (actor.seat + s.players.length - 1) % s.players.length;
        const previousPlayer = s.players.find((player) => player.seat === previousSeat);
        const pile = previousPlayer ? s.discardPiles[previousPlayer.id] : undefined;
        if (!pile?.length || pile.at(-1)?.instanceId !== globalTopId ||
            (action.discardPlayerId && action.discardPlayerId !== previousPlayer?.id)) {
          return { ok: false, error: "Ambil buangan terakhir pemain sebelumnya.", state: s };
        }
        const card = pile.pop()!;
        s.discardOrder = s.discardOrder.filter((id) => id !== card.instanceId);
        (s.takenFromDiscard![actor.id] ??= []).push({ ...card });
        s.discardLocks!.push({ ownerId: previousPlayer!.id, takerId: actor.id, cardId: card.cardId });
        s.drawnCard = card;
        s.drawSource = "discard";
        actor.hand.push(card);
        s.lastAction = `${actor.name} took discard`;
      } else {
        const card = s.stock.pop();
        if (card) {
          // Resolve the actual draw against each 11-card hand, starting
          // with the drawer and following seat order (ilehan).
          for (let i = 0; i < s.players.length; i++) {
            const player = s.players[(actor.seat + i) % s.players.length]!;
            const win = completeWait(player.hand, card);
            if (!win) continue;
            player.hand.push(card);
            s.winningCard = card;
            s.phase = "ended";
            s.winnerId = player.id;
            s.result = i === 0 && win.last.kind === "soca" ? "Ngandang" : "Ngambah";
            s.turnDeadlineAt = null;
            s.lastAction = player.name + " · " + s.result;
            return finishAction();
          }
          actor.hand.push(card);
          s.drawnCard = card;
          s.drawSource = "stock";
          s.lastAction = actor.name + " drew from stock";
        }
        if (!s.stock.length) {
          s.phase = "ended";
          s.result = "Nyapih";
          s.lastAction = "Seri · Kocokan habis";
          s.turnDeadlineAt = null;
          s.drawnCard = null;
          s.drawSource = null;
          return finishAction();
        }
      }
      s.phase = "turn_must_discard";
      // A non-winning draw starts the discard timer.
      s.turnDeadlineAt = Date.now() + TURN_TIMEOUT_MS;
      return finishAction();
    }

    case "DISCARD": {
      if (s.phase !== "turn_must_discard") {
        return { ok: false, error: "Must draw first", state: s };
      }
      const idx = actor.hand.findIndex(
        (c) => c.instanceId === action.instanceId
      );
      if (idx === -1) {
        return { ok: false, error: "Card not in hand", state: s };
      }
      if (getBlockedDiscardIds(s, actor.id).includes(action.instanceId)) {
        const cardId = actor.hand[idx]!.cardId;
        const lock = s.discardLocks!.find((l) => l.ownerId === actor.id && l.cardId === cardId);
        const taker = s.players.find((p) => p.id === lock?.takerId)?.name ?? "pemain berikutnya";
        return {
          ok: false,
          error: `Kartu ini belum boleh dibuang. ${taker} mengambil buanganmu yang sama; tunggu sampai ia membuangnya. Gembok lepas kalau kamu sudah nyaga/mecari, atau kalau buangan ini membuatmu nyaga/mecari.`,
          state: s,
        };
      }
      const [card] = actor.hand.splice(idx, 1);
      // The taker discarding the same card lifts one lock on the original owner.
      // Any copy counts: taking A#1 and later throwing A#2 releases it too.
      const released = s.discardLocks!.findIndex((l) => l.takerId === actor.id && l.cardId === card!.cardId);
      if (released !== -1) s.discardLocks!.splice(released, 1);
      const taken = s.takenFromDiscard![actor.id];
      if (taken) {
        // Clear the matching "Diambil" card as well, so the table no longer shows it as held.
        const exact = taken.findIndex((c) => c.instanceId === card!.instanceId);
        const index = exact !== -1 ? exact : taken.findIndex((c) => c.cardId === card!.cardId);
        if (index !== -1) s.takenFromDiscard![actor.id] = taken.filter((_, i) => i !== index);
      }
      (s.discardPiles[actor.id] ??= []).push(card!);
      s.discardOrder.push(card!.instanceId);
      s.drawnCard = null;
      s.drawSource = null;
      s.lastAction = `${actor.name} discarded`;
      advanceTurn(s);
      return finishAction();
    }

    case "DECLARE_WIN":
      return { ok: false, error: "Kemenangan ditentukan saat kocokan dibuka.", state: s };

    default:
      return { ok: false, error: "Unknown action", state: s };
  }
}

export function pauseGame(state: FullGameState, playerId: string, now = Date.now()): ActionResult {
  const s = cloneState(state);
  if (s.phase === "waiting" || s.phase === "ended") {
    return { ok: false, error: "Permainan tidak sedang berjalan", state: s };
  }
  if (!playerById(s, playerId)) return { ok: false, error: "Pemain tidak ditemukan", state: s };
  if (s.pausedById) return { ok: false, error: "Permainan sudah dijeda", state: s };
  s.pausedById = playerId;
  s.pauseDeadlineAt = now + GAME_PAUSE_MS;
  s.pauseRemainingTurnMs = s.turnDeadlineAt == null ? null : Math.max(0, s.turnDeadlineAt - now);
  s.turnDeadlineAt = null;
  s.lastAction = `${playerById(s, playerId)!.name} paused the game`;
  return { ok: true, state: s };
}

export function resumeGame(
  state: FullGameState,
  playerId: string,
  now = Date.now(),
  automatic = false
): ActionResult {
  const s = cloneState(state);
  if (!s.pausedById) return { ok: false, error: "Permainan tidak sedang dijeda", state: s };
  if (!automatic && s.pausedById !== playerId) {
    return { ok: false, error: "Hanya pemain yang menjeda dapat melanjutkan", state: s };
  }
  const owner = playerById(s, s.pausedById);
  s.turnDeadlineAt = s.pauseRemainingTurnMs == null ? null : now + s.pauseRemainingTurnMs;
  s.pausedById = null;
  s.pauseDeadlineAt = null;
  s.pauseRemainingTurnMs = null;
  s.lastAction = automatic ? "Game resumed automatically" : `${owner?.name ?? "Pemain"} resumed the game`;
  return { ok: true, state: s };
}

function meldsForHand(
  hand: CardInstance[],
  winningCardId: string | null
): RevealedMeld[] | null {
  const card = hand.find(c => c.instanceId === winningCardId);
  const part = card ? completeWait(hand.filter(c => c !== card), card)?.melds : findAllMeldPartition(hand);
  if (!part) return null;
  return part.map((m) => ({
    kind: m.kind,
    key: m.key,
    cards: m.cards.map((c) => ({ ...c })),
    isWinningGroup: winningCardId
      ? m.cards.some((c) => c.instanceId === winningCardId)
      : false,
  }));
}

/**
 * Auto-play when a player times out (AFK / disconnect).
 * - If must choose source: draw from stock, then discard that drawn card.
 * - If must discard: discard the drawn card (or a safe card).
 */
export function autoPlayIdleTurn(state: FullGameState): ActionResult {
  const s0 = cloneState(state);
  if (s0.phase !== "turn_choose_source" && s0.phase !== "turn_must_discard") {
    return { ok: false, error: "Not in a playable phase", state: s0 };
  }

  const actor = s0.players[s0.currentSeat];
  if (!actor) {
    return { ok: false, error: "No current player", state: s0 };
  }

  let s = s0;

  if (s.phase === "turn_choose_source") {
    const draw = applyAction(s, {
      type: "DRAW",
      source: "stock",
      playerId: actor.id,
    });
    if (!draw.ok) return draw;
    s = draw.state;
  }

  if (s.phase === "ended") return { ok: true, state: s };
  if (s.phase !== "turn_must_discard") {
    return { ok: false, error: "Unexpected phase after draw", state: s };
  }

  // After draw (or already must_discard): throw the card just obtained if allowed
  const current = s.players[s.currentSeat]!;
  const discardId = chooseAutoDiscardId(s);

  if (!discardId) {
    return { ok: false, error: "No card to auto-discard", state: s };
  }

  const disc = applyAction(s, {
    type: "DISCARD",
    instanceId: discardId,
    playerId: current.id,
  });
  if (!disc.ok) return disc;

  const next = cloneState(disc.state);
  next.lastAction = `${actor.name} auto (timeout)`;
  return { ok: true, state: next };
}

export function toPublicState(state: FullGameState): PublicGameState {
  const ended = state.phase === "ended";
  const winId = state.winningCard?.instanceId ?? null;
  // Older persisted rooms may not contain discard piles yet.
  const discardPiles = state.discardPiles ?? Object.fromEntries(state.players.map((p) => [p.id, []]));

  const revealedHands = ended
    ? Object.fromEntries(
        state.players.map((p) => [p.id, p.hand.map((c) => ({ ...c }))])
      )
    : null;

  const revealedMelds = ended
    ? Object.fromEntries(
        state.players.map((p) => {
          const isWinner = p.id === state.winnerId;
          const melds = meldsForHand(p.hand, isWinner ? winId : null);
          // Put the group containing the completing card last.
          if (melds) {
            melds.sort((a, b) => Number(a.isWinningGroup) - Number(b.isWinningGroup));
          }
          return [p.id, melds];
        })
      )
    : null;

  return {
    roomCode: state.roomCode,
    roomName: state.roomName,
    visibility: state.visibility ?? "private",
    phase: state.phase,
    dealStartedAt: state.dealStartedAt,
    readyAt: state.readyAt,
    quickMatchStartedAt: state.quickMatchStartedAt,
    quickMatchWaitMs: state.quickMatchWaitMs,
    players: state.players.map((p) => ({
      id: p.id,
      name: p.name,
      kind: state.quickMatchStartedAt ? "human" : p.kind,
      seat: p.seat,
      handCount: p.hand.length,
      waitingType: getWaitingType(p.hand),
      connected: p.connected,
      avatarStyle: p.avatarStyle ?? null,
      avatarSeed: p.avatarSeed ?? null,
      frame: p.frame ?? null,
      rankRp: p.kind === "human" ? p.rankRp ?? null : null,
    })),
    currentSeat: state.currentSeat,
    stockCount: state.stock.length,
    discardPiles: Object.fromEntries(Object.entries(discardPiles).map(([id, cards]) => [id, (cards ?? []).map((c) => ({ ...c }))])),
    discardOrder: [...(state.discardOrder ?? Object.values(discardPiles).flatMap((cards) => (cards ?? []).map((card) => card.instanceId)))],
    winnerId: state.winnerId,
    result: state.result,
    lastAction: state.lastAction,
    drawnCardVisible: state.phase === "turn_must_discard",
    maxPlayers: state.maxPlayers,
    ownerId: state.ownerId,
    turnDeadlineAt: state.turnDeadlineAt ?? null,
    pausedById: state.pausedById ?? null,
    pauseDeadlineAt: state.pauseDeadlineAt ?? null,
    turnTimeoutSec: TURN_TIMEOUT_SEC,
    revealedHands,
    revealedMelds,
    // The stock is drawn with pop(), so reverse it to list the next card first.
    revealedStock: ended ? [...state.stock].reverse().map((c) => ({ ...c })) : null,
    winningCard: state.winningCard ? { ...state.winningCard } : null,
    takenFromDiscard: Object.fromEntries(Object.entries(state.takenFromDiscard ?? {}).map(([id, cards]) => [id, cards.map((c) => ({ ...c }))])),
  };
}

export function toPrivateView(
  state: FullGameState,
  playerId: string
): PrivateView | null {
  const p = playerById(state, playerId);
  if (!p) return null;
  return {
    hand: p.hand.map((c) => ({ ...c })),
    drawnCard:
      state.currentSeat === p.seat && state.drawnCard
        ? { ...state.drawnCard }
        : null,
    observedStockDraw:
      state.phase === "turn_must_discard" &&
      state.drawSource === "stock" &&
      state.currentSeat !== p.seat &&
      getWaitingHand(p.hand) != null &&
      state.drawnCard
        ? {
            card: { ...state.drawnCard },
            playerName: state.players[state.currentSeat]?.name ?? "Pemain",
          }
        : null,
    canDeclareWin: false,
    waitingType: getWaitingType(p.hand),
    blockedDiscardIds: getBlockedDiscardIds(state, playerId),
    discardLocks: (state.discardLocks ?? [])
      .filter((lock) => lock.ownerId === playerId)
      .map((lock) => ({
        cardId: lock.cardId,
        takerName: state.players.find((x) => x.id === lock.takerId)?.name ?? "Pemain",
      })),
  };
}

export { HAND_SIZE, isWinningHand, isCekiHand, TURN_TIMEOUT_MS as TURN_MS };
