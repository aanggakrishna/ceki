import { buildFullDeck, createRng, shuffle } from "./deck.js";
import {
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
  s.discardPiles = Object.fromEntries(s.players.map((p) => [p.id, []]));
  s.discardOrder = [];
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
        const ownerId = action.discardPlayerId ?? Object.entries(s.discardPiles).find(([, pile]) => pile.at(-1)?.instanceId === globalTopId)?.[0];
        const pile = ownerId ? s.discardPiles[ownerId] : undefined;
        if (!pile?.length) {
          return { ok: false, error: "Discard pile empty", state: s };
        }
        const card = pile.pop()!;
        s.discardOrder = s.discardOrder.filter((id) => id !== card.instanceId);
        s.drawnCard = card;
        s.drawSource = "discard";
        actor.hand.push(card);
        s.lastAction = `${actor.name} took discard`;
      } else {
        if (s.stock.length === 0) {
          const latestId = s.discardOrder.at(-1);
          const allDiscarded = Object.values(s.discardPiles).flat();
          const latestCard = allDiscarded.find((card) => card.instanceId === latestId);
          const recyclable = allDiscarded.filter((card) => card.instanceId !== latestId);
          if (recyclable.length === 0) {
            return { ok: false, error: "No cards left", state: s };
          }
          const rng = createRng(s.rngSeed + s.stock.length + recyclable.length);
          s.stock = shuffle(recyclable, rng);
          for (const [ownerId, pile] of Object.entries(s.discardPiles)) {
            s.discardPiles[ownerId] = pile.filter((card) => card.instanceId === latestCard?.instanceId);
          }
          s.discardOrder = latestCard ? [latestCard.instanceId] : [];
        }
        const card = s.stock.pop()!;
        s.drawnCard = card;
        s.drawSource = "stock";

        // Nyaga players secretly observe opponents' stock draws and can cut in
        // when the card completes their matching pair. Resolve clockwise from
        // the drawer so simultaneous waits have deterministic turn priority.
        const cutInWinner = s.players
          .filter((player) => player.id !== actor.id)
          .sort((a, b) => {
            const clockwise = (seat: number) => (seat - actor.seat + s.players.length) % s.players.length;
            return clockwise(a.seat) - clockwise(b.seat);
          })
          .find((player) => {
            const waiting = getWaitingHand(player.hand);
            return waiting?.type === "nyaga" && waiting.pairCardId === card.cardId;
          });

        if (cutInWinner) {
          cutInWinner.hand.push(card);
          s.winningCard = { ...card };
          s.phase = "ended";
          s.winnerId = cutInWinner.id;
          s.drawnCard = null;
          s.turnDeadlineAt = null;
          s.lastAction = `${cutInWinner.name} wins by nyaga cut-in!`;
          return { ok: true, state: s };
        }

        actor.hand.push(card);
        s.lastAction = `${actor.name} drew from stock`;
      }
      if (isWinningHand(actor.hand)) {
        s.winningCard = s.drawnCard ? { ...s.drawnCard } : null;
        s.phase = "ended";
        s.winnerId = actor.id;
        s.drawnCard = null;
        s.turnDeadlineAt = null;
        s.lastAction = `${actor.name} wins!`;
        return { ok: true, state: s };
      }
      s.phase = "turn_must_discard";
      // New 20s window to discard or declare the completed hand.
      s.turnDeadlineAt = Date.now() + TURN_TIMEOUT_MS;
      return { ok: true, state: s };
    }

    case "DISCARD": {
      if (s.phase !== "turn_must_discard") {
        return { ok: false, error: "Must draw first", state: s };
      }
      if (isWinningHand(actor.hand)) {
        return {
          ok: false,
          error: "Declare the winning hand before discarding",
          state: s,
        };
      }
      const idx = actor.hand.findIndex(
        (c) => c.instanceId === action.instanceId
      );
      if (idx === -1) {
        return { ok: false, error: "Card not in hand", state: s };
      }
      const [card] = actor.hand.splice(idx, 1);
      (s.discardPiles[actor.id] ??= []).push(card!);
      s.discardOrder.push(card!.instanceId);
      s.drawnCard = null;
      s.drawSource = null;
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
      s.drawSource = null;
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
  }

  if (s.phase === "ended") return { ok: true, state: s };
  if (s.phase !== "turn_must_discard") {
    return { ok: false, error: "Unexpected phase after draw", state: s };
  }

  // After draw (or already must_discard): throw the card just obtained if possible
  const current = s.players[s.currentSeat]!;
  if (isWinningHand(current.hand)) {
    const win = applyAction(s, {
      type: "DECLARE_WIN",
      playerId: current.id,
    });
    if (!win.ok) return win;
    const next = cloneState(win.state);
    next.lastAction = `${actor.name} auto-win (timeout)`;
    return { ok: true, state: next };
  }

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
    players: state.players.map((p) => ({
      id: p.id,
      name: p.name,
      kind: p.kind,
      seat: p.seat,
      handCount: p.hand.length,
      waitingType: getWaitingType(p.hand),
      connected: p.connected,
    })),
    currentSeat: state.currentSeat,
    stockCount: state.stock.length,
    discardPiles: Object.fromEntries(Object.entries(discardPiles).map(([id, cards]) => [id, (cards ?? []).map((c) => ({ ...c }))])),
    discardOrder: [...(state.discardOrder ?? Object.values(discardPiles).flatMap((cards) => (cards ?? []).map((card) => card.instanceId)))],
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
    observedStockDraw:
      state.phase === "turn_must_discard" &&
      state.drawSource === "stock" &&
      state.currentSeat !== p.seat &&
      getWaitingHand(p.hand)?.type === "nyaga" &&
      state.drawnCard
        ? {
            card: { ...state.drawnCard },
            playerName: state.players[state.currentSeat]?.name ?? "Pemain",
          }
        : null,
    canDeclareWin:
      state.phase === "turn_must_discard" &&
      state.currentSeat === p.seat &&
      isWinningHand(p.hand),
    waitingType: getWaitingType(p.hand),
  };
}

export { HAND_SIZE, isWinningHand, isCekiHand, TURN_TIMEOUT_MS as TURN_MS };
