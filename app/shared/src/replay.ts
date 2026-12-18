import { applyAction } from "./engine.js";
import type { FullGameState, GameAction, ReplayAction, ReplayData } from "./types.js";

function remapKeys<T>(record: Record<string, T> | undefined, map: Map<string, string>): Record<string, T> {
  return Object.fromEntries(Object.entries(record ?? {}).map(([id, value]) => [map.get(id) ?? id, value]));
}

/**
 * Replace account ids with seat ids (p0, p1, …) so a public replay never
 * exposes who owns which account beyond the display names on the table.
 */
export function anonymizeReplay(initial: FullGameState, actions: ReplayAction[]): ReplayData {
  const map = new Map(initial.players.map((player, seat) => [player.id, `p${seat}`]));
  const state: FullGameState = {
    ...initial,
    players: initial.players.map((player) => ({ ...player, id: map.get(player.id)!, connected: true })),
    ownerId: initial.ownerId ? map.get(initial.ownerId) ?? null : null,
    discardPiles: remapKeys(initial.discardPiles, map),
    takenFromDiscard: remapKeys(initial.takenFromDiscard, map),
    challengeModes: remapKeys(initial.challengeModes, map),
    discardLocks: (initial.discardLocks ?? []).map((lock) => ({
      ...lock, ownerId: map.get(lock.ownerId) ?? lock.ownerId, takerId: map.get(lock.takerId) ?? lock.takerId,
    })),
    winnerId: null,
    pausedById: null,
    pauseDeadlineAt: null,
    pauseRemainingTurnMs: null,
    turnDeadlineAt: null,
    profileGameKey: undefined,
  };
  return {
    initial: state,
    actions: actions.map((action) => {
      const playerId = map.get(action.playerId) ?? action.playerId;
      if (action.type === "DRAW") {
        return { ...action, playerId, discardPlayerId: action.discardPlayerId ? map.get(action.discardPlayerId) ?? action.discardPlayerId : undefined };
      }
      return { ...action, playerId };
    }),
  };
}

export type ReplayFrame = { state: FullGameState; action: ReplayAction | null };

/** Rebuild every table state of a replay by running the recorded moves through the engine. */
export function buildReplayFrames(data: ReplayData): ReplayFrame[] {
  let state: FullGameState = { ...data.initial, readyAt: 0, dealStartedAt: 0, pausedById: null, turnDeadlineAt: null };
  const frames: ReplayFrame[] = [{ state, action: null }];
  for (const action of data.actions) {
    const { at: _at, ...move } = action;
    const result = applyAction(state, move as GameAction);
    if (!result.ok) continue;
    state = result.state;
    // Reorders only matter for which pair a lima waits on; keep them out of the timeline.
    if (action.type !== "REORDER_HAND") frames.push({ state, action });
    else frames[frames.length - 1] = { state, action: frames[frames.length - 1]!.action };
    if (state.phase === "ended") break;
  }
  return frames;
}
