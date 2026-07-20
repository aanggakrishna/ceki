import { buildFullDeck, createRng, shuffle } from "./deck.js";
import { findAllMeldPartition, isCekiHand, isWinningHand } from "./groups.js";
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
/** Idle (no activity) timeout per turn phase before auto-play. */
export const TURN_TIMEOUT_MS = 20_000;
export const TURN_TIMEOUT_SEC = TURN_TIMEOUT_MS / 1000;

function cloneState(state: FullGameState): FullGameState {
  return {
    ...state,
    players: state.players.map((p) => ({
      ...p,
      hand: p.hand.map((c) => ({ ...c })),
    })),
    stock: state.stock.map((c) => ({ ...c })),
    discard: state.discard.map((c) => ({ ...c })),
    drawnCard: state.drawnCard ? { ...state.drawnCard } : null,
    winningCard: state.winningCard ? { ...state.winningCard } : null,
  };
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
    discard: [],
    drawnCard: null,
    winnerId: null,
    lastAction: null,
    maxPlayers: opts.maxPlayers ?? 5,
    ownerId: opts.ownerId,
    roomCode: opts.roomCode,
    roomName: opts.roomName?.trim() || opts.ownerName,
    visibility: opts.visibility ?? "private",
    rngSeed: opts.seed ?? Date.now(),
    turnDeadlineAt: null,
    winningCard: null,
  };
}

export function addPlayer(
  state: FullGameState,
  player: { id: string; name: string; kind?: PlayerKind }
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
  });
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
  if (s.ownerId === playerId && s.players[0]) {
    s.ownerId = s.players[0].id;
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
  s.stock = deck;
  s.discard = [];
  s.drawnCard = null;
  s.winnerId = null;
  s.currentSeat = 0;
  s.phase = "turn_choose_source";
  s.lastAction = "Game started";
  s.turnDeadlineAt = Date.now() + TURN_TIMEOUT_MS;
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
  s.phase = "turn_choose_source";
  s.turnDeadlineAt = now + TURN_TIMEOUT_MS;
}

export function applyAction(
  state: FullGameState,
  action: GameAction
): ActionResult {
  const s = cloneState(state);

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
      action.order.some((id) => !ids.has(id))
    ) {
      return { ok: false, error: "Invalid hand order", state: s };
    }
    const map = new Map(actor.hand.map((c) => [c.instanceId, c]));
    actor.hand = action.order.map((id) => map.get(id)!);
    // Idle timer: only reset when current player is rearranging (still "active")
    if (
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

  switch (action.type) {
    case "DRAW": {
      if (s.phase !== "turn_choose_source") {
        return { ok: false, error: "Cannot draw now", state: s };
      }
      if (action.source === "discard") {
        if (s.discard.length === 0) {
          return { ok: false, error: "Discard pile empty", state: s };
        }
        const card = s.discard.pop()!;
        s.drawnCard = card;
        actor.hand.push(card);
        s.lastAction = `${actor.name} took discard`;
      } else {
        if (s.stock.length === 0) {
          if (s.discard.length <= 1) {
            return { ok: false, error: "No cards left", state: s };
          }
          const top = s.discard.pop()!;
          const rng = createRng(
            s.rngSeed + s.stock.length + s.discard.length
          );
          s.stock = shuffle(s.discard, rng);
          s.discard = [top];
        }
        const card = s.stock.pop()!;
        s.drawnCard = card;
        actor.hand.push(card);
        s.lastAction = `${actor.name} drew from stock`;
      }
      s.phase = "turn_must_discard";
      // New 20s window to discard (or auto-win below)
      s.turnDeadlineAt = Date.now() + TURN_TIMEOUT_MS;

      // Auto-win when the 12th card completes 4 groups
      if (isWinningHand(actor.hand)) {
        s.winningCard = s.drawnCard ? { ...s.drawnCard } : null;
        s.phase = "ended";
        s.winnerId = actor.id;
        s.drawnCard = null;
        s.turnDeadlineAt = null;
        s.lastAction = `${actor.name} wins!`;
      }
      return { ok: true, state: s };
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
      const [card] = actor.hand.splice(idx, 1);
      s.discard.push(card!);
      s.drawnCard = null;
      s.lastAction = `${actor.name} discarded`;
      advanceTurn(s);
      return { ok: true, state: s };
    }

    case "DECLARE_WIN": {
      if (s.phase !== "turn_must_discard") {
        return {
          ok: false,
          error: "Win only after drawing (12 cards)",
          state: s,
        };
      }
      if (!isWinningHand(actor.hand)) {
        return { ok: false, error: "Hand is not a winning hand", state: s };
      }
      // Completing card = the one just drawn (2 matching + 1 new)
      s.winningCard = s.drawnCard ? { ...s.drawnCard } : null;
      s.phase = "ended";
      s.winnerId = actor.id;
      s.drawnCard = null;
      s.turnDeadlineAt = null;
      s.lastAction = `${actor.name} wins!`;
      return { ok: true, state: s };
    }

    default:
      return { ok: false, error: "Unknown action", state: s };
  }
}

function meldsForHand(
  hand: CardInstance[],
  winningCardId: string | null
): RevealedMeld[] | null {
  const part = findAllMeldPartition(hand);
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
    // Draw may auto-win (12-card complete hand)
    if (s.phase === "ended") {
      const next = cloneState(s);
      if (!next.lastAction?.includes("wins")) {
        next.lastAction = `${actor.name} auto-win (timeout)`;
      }
      return { ok: true, state: next };
    }
  }

  if (s.phase !== "turn_must_discard") {
    return { ok: false, error: "Unexpected phase after draw", state: s };
  }

  // After draw (or already must_discard): throw the card just obtained if possible
  const current = s.players[s.currentSeat]!;
  const drawnId = s.drawnCard?.instanceId;
  let discardId =
    drawnId && current.hand.some((c) => c.instanceId === drawnId)
      ? drawnId
      : current.hand[current.hand.length - 1]?.instanceId;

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
          // Put winning group last so "2 + 1 baru" is easy to spot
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
    players: state.players.map((p) => ({
      id: p.id,
      name: p.name,
      kind: p.kind,
      seat: p.seat,
      handCount: p.hand.length,
      isCeki: isCekiHand(p.hand),
      connected: p.connected,
    })),
    currentSeat: state.currentSeat,
    stockCount: state.stock.length,
    discardTop:
      state.discard.length > 0
        ? state.discard[state.discard.length - 1]!
        : null,
    discardCount: state.discard.length,
    winnerId: state.winnerId,
    lastAction: state.lastAction,
    drawnCardVisible: state.phase === "turn_must_discard",
    maxPlayers: state.maxPlayers,
    ownerId: state.ownerId,
    turnDeadlineAt: state.turnDeadlineAt ?? null,
    turnTimeoutSec: TURN_TIMEOUT_SEC,
    revealedHands,
    revealedMelds,
    winningCard: state.winningCard ? { ...state.winningCard } : null,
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
    canDeclareWin:
      state.phase === "turn_must_discard" &&
      state.currentSeat === p.seat &&
      isWinningHand(p.hand),
  };
}

export { HAND_SIZE, isWinningHand, isCekiHand, TURN_TIMEOUT_MS as TURN_MS };
