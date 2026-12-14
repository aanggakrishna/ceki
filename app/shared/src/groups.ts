import { getCardDef } from "./deck.js";
import type { CardInstance, WaitingType } from "./types.js";

export type MeldKind = "soca" | "serigat";

export interface Meld {
  kind: MeldKind;
  cards: CardInstance[];
  key: string;
}

/**
 * Soca: three copies of the exact same card.
 * Serigat: three non-identical cards sharing the same frame/rank.
 */
export function canFormMeld(cards: CardInstance[]): Meld | null {
  if (cards.length !== 3) return null;
  const defs = cards.map((c) => getCardDef(c.cardId));

  if (cards.every((c) => c.cardId === cards[0]!.cardId)) {
    return { kind: "soca", cards, key: cards[0]!.cardId };
  }

  if (defs.some((d) => d.kind === "honor")) return null;

  const frames = defs.map((d) => d.frameIndex);
  if (
    frames[0] != null &&
    frames[0] === frames[1] &&
    frames[1] === frames[2]
  ) {
    return { kind: "serigat", cards, key: String(frames[0]) };
  }
  return null;
}

function findMeldPartition(
  hand: CardInstance[],
  accept: (melds: Meld[]) => boolean
): Meld[] | null {
  if (hand.length === 0) return [];
  if (hand.length % 3 !== 0) return null;

  const used = new Array(hand.length).fill(false);

  function dfs(melds: Meld[]): Meld[] | null {
    let start = -1;
    for (let i = 0; i < hand.length; i++) {
      if (!used[i]) {
        start = i;
        break;
      }
    }
    if (start === -1) return accept(melds) ? [...melds] : null;

    for (let j = start + 1; j < hand.length; j++) {
      if (used[j]) continue;
      for (let k = j + 1; k < hand.length; k++) {
        if (used[k]) continue;
        const trio = [hand[start]!, hand[j]!, hand[k]!];
        const meld = canFormMeld(trio);
        if (!meld) continue;
        used[start] = used[j] = used[k] = true;
        const rest = dfs([...melds, meld]);
        if (rest) {
          return rest;
        }
        used[start] = used[j] = used[k] = false;
      }
    }
    return null;
  }

  return dfs([]);
}

/** Find any complete partition of a hand into groups of three. */
export function findAllMeldPartition(hand: CardInstance[]): Meld[] | null {
  return findMeldPartition(hand, () => true);
}

/**
 * Find a traditional 11-card waiting hand:
 * mecari = 1 soca + 2 serigat + one identical pair;
 * nyaga = 2 soca + 1 serigat + one identical pair.
 */
export function getWaitingHand(
  hand: CardInstance[]
): { type: WaitingType; pairCardId: string } | null {
  if (hand.length !== 11) return null;
  for (let i = 0; i < hand.length; i++) {
    for (let j = i + 1; j < hand.length; j++) {
      if (hand[i]!.cardId !== hand[j]!.cardId) continue;
      const rest = hand.filter((_, idx) => idx !== i && idx !== j);
      let waitingType: WaitingType | null = null;
      const melds = findMeldPartition(rest, (candidate) => {
        const socaCount = candidate.filter((meld) => meld.kind === "soca").length;
        const serigatCount = candidate.filter((meld) => meld.kind === "serigat").length;
        if (socaCount === 1 && serigatCount === 2) waitingType = "mecari";
        else if (socaCount === 2 && serigatCount === 1) waitingType = "nyaga";
        return waitingType !== null;
      });
      if (melds && waitingType) {
        return { type: waitingType, pairCardId: hand[i]!.cardId };
      }
    }
  }
  return null;
}

export function getWaitingType(hand: CardInstance[]): WaitingType | null {
  return getWaitingHand(hand)?.type ?? null;
}

/** Compatibility helper for public opponent status. */
export function isCekiHand(hand: CardInstance[]): boolean {
  return getWaitingHand(hand) !== null;
}

/**
 * A 12-card win is four complete melds. The winning patterns are the
 * completed forms of mecari (2 soca + 2 serigat) and nyaga (3 soca +
 * 1 serigat). Checking the complete hand also handles every valid meld
 * partition, even when a hand has more than one possible grouping.
 */
export function isWinningHand(hand: CardInstance[]): boolean {
  if (hand.length !== 12) return false;
  return (
    findMeldPartition(hand, (melds) => {
      const socaCount = melds.filter((meld) => meld.kind === "soca").length;
      const serigatCount = melds.filter((meld) => meld.kind === "serigat").length;
      return (
        (socaCount === 2 && serigatCount === 2) ||
        (socaCount === 3 && serigatCount === 1)
      );
    }) !== null
  );
}

/** How many cards of each frame/honor key (for bot heuristics). */
export function countKeys(hand: CardInstance[]): Map<string, number> {
  const m = new Map<string, number>();
  for (const c of hand) {
    const d = getCardDef(c.cardId);
    const key =
      d.kind === "honor" ? `honor:${d.id}` : `frame:${d.frameIndex}`;
    m.set(key, (m.get(key) ?? 0) + 1);
  }
  return m;
}
