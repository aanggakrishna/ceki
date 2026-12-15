import { getCardDef } from "./deck.js";
import { countKeys, getWaitingHand } from "./groups.js";
import { applyAction, getBlockedDiscardIds } from "./engine.js";
import type { FullGameState, GameAction } from "./types.js";

function scoreDiscardKeep(handCardIds: string[]): number {
  const keys = countKeys(
    handCardIds.map((cardId, i) => ({
      instanceId: String(i),
      cardId,
    }))
  );
  let score = 0;
  for (const n of keys.values()) {
    if (n >= 3) score += 10;
    else if (n === 2) score += 4;
    else score += 1;
  }
  return score;
}

/** Simple heuristic bot for Ceki frame-group rules. */
export function botChooseAction(
  state: FullGameState,
  playerId: string
): GameAction | null {
  const player = state.players.find((p) => p.id === playerId);
  if (!player || player.seat !== state.currentSeat) return null;
  if (state.phase === "ended" || state.phase === "waiting") return null;

  if (state.phase === "turn_choose_source") {
    const ownerId = state.players[(player.seat + state.players.length - 1) % state.players.length]!.id;
    const top = state.discardPiles[ownerId]?.at(-1);
    if (top && top.instanceId === state.discardOrder.at(-1) && !getWaitingHand(player.hand)) {
      const edge = getCardDef(top.cardId).frameIndex;
      const matches = player.hand.filter(c => getCardDef(c.cardId).frameIndex === edge);
      if (matches.length === 2 || matches.some(c => c.cardId === top.cardId)) {
        return { type: "DRAW", source: "discard", playerId, discardPlayerId: ownerId };
      }
    }
    return { type: "DRAW", source: "stock", playerId };
  }

  if (state.phase === "turn_must_discard") {
    const blocked = new Set(getBlockedDiscardIds(state, playerId));
    let bestId = player.hand.find((c) => !blocked.has(c.instanceId))!.instanceId;
    let bestScore = -Infinity;
    for (const card of player.hand) {
      if (blocked.has(card.instanceId)) continue;
      const remaining = player.hand
        .filter((c) => c.instanceId !== card.instanceId)
        .map((c) => c.cardId);
      const score = scoreDiscardKeep(remaining) + (getWaitingHand(player.hand.filter(c => c !== card)) ? 100 : 0);
      const def = getCardDef(card.cardId);
      const counts = countKeys(player.hand);
      const key = `frame:${def.frameIndex ?? "honor"}`;
      const n = counts.get(key) ?? 0;
      const adjusted = score - (n === 1 ? -0.5 : 0) + (n >= 3 ? -2 : 0);
      if (adjusted > bestScore) {
        bestScore = adjusted;
        bestId = card.instanceId;
      }
    }
    return { type: "DISCARD", instanceId: bestId, playerId };
  }

  return null;
}

/** Apply bot turns until human seat or game end. */
export function runBotsUntilHuman(
  state: FullGameState,
  humanId: string,
  maxSteps = 50
): FullGameState {
  let s = state;
  for (let i = 0; i < maxSteps; i++) {
    if (s.phase === "ended" || s.phase === "waiting") break;
    const cur = s.players[s.currentSeat]!;
    if (cur.id === humanId || cur.kind === "human") break;
    const action = botChooseAction(s, cur.id);
    if (!action) break;
    const result = applyAction(s, action);
    if (!result.ok) break;
    s = result.state;
  }
  return s;
}
