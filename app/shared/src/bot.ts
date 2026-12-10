import { getCardDef } from "./deck.js";
import { countKeys, isWinningHand } from "./groups.js";
import { applyAction } from "./engine.js";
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
    const discardChoices = Object.entries(state.discardPiles).flatMap(([ownerId, pile]) => {
      const top = pile.at(-1);
      return top ? [{ ownerId, top }] : [];
    });
    for (const { ownerId, top } of discardChoices) {
      const trialHand = [...player.hand, top];
      if (isWinningHand(trialHand)) {
        return { type: "DRAW", source: "discard", playerId, discardPlayerId: ownerId };
      }
      const def = getCardDef(top.cardId);
      const key =
        def.kind === "honor"
          ? `honor:${def.id}`
          : `frame:${def.frameIndex}`;
      const counts = countKeys(player.hand);
      const n = counts.get(key) ?? 0;
      let take = n >= 1;
      if (def.kind === "honor") {
        const honors = player.hand.filter(
          (c) => getCardDef(c.cardId).kind === "honor"
        );
        const honorIds = new Set(honors.map((c) => c.cardId));
        if (honorIds.size >= 1 && !honorIds.has(def.id)) take = true;
        if (n >= 1) take = true;
      }
      if (take && n < 3) {
        return { type: "DRAW", source: "discard", playerId, discardPlayerId: ownerId };
      }
    }
    return { type: "DRAW", source: "stock", playerId };
  }

  if (state.phase === "turn_must_discard") {
    // Declare a completed mecari/nyaga hand before discarding.
    if (isWinningHand(player.hand)) {
      return { type: "DECLARE_WIN", playerId };
    }
    let bestId = player.hand[0]!.instanceId;
    let bestScore = -Infinity;
    for (const card of player.hand) {
      const remaining = player.hand
        .filter((c) => c.instanceId !== card.instanceId)
        .map((c) => c.cardId);
      const score = scoreDiscardKeep(remaining);
      const def = getCardDef(card.cardId);
      const counts = countKeys(player.hand);
      const key =
        def.kind === "honor"
          ? `honor:${def.id}`
          : `frame:${def.frameIndex}`;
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
