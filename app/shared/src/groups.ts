import { CARD_DEFS, getCardDef } from "./deck.js";
import type { CardInstance, WaitingType } from "./types.js";

export type MeldKind = "soca" | "serigat" | "serigat-dua";

export interface Meld {
  kind: MeldKind;
  cards: CardInstance[];
  key: string;
}

/**
 * Soca: three copies of the exact same card.
 * Serigat telu: three different faces with the same edge.
 * Serigat dua: a matching pair plus a third face with that same edge.
 */
export function canFormMeld(cards: CardInstance[]): Meld | null {
  if (cards.length !== 3) return null;
  const defs = cards.map((c) => getCardDef(c.cardId));

  if (cards.every((c) => c.cardId === cards[0]!.cardId)) {
    return { kind: "soca", cards, key: cards[0]!.cardId };
  }



  const frames = defs.map((d) => d.frameIndex ?? "honor");
  const sameFrame =
    frames[0] != null &&
    frames[0] === frames[1] &&
    frames[1] === frames[2];
  if (sameFrame) {
    const uniqueFaces = new Set(cards.map((card) => card.cardId)).size;
    return {
      kind: uniqueFaces === 2 ? "serigat-dua" : "serigat",
      cards,
      key: String(frames[0]),
    };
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

export interface Wait {
  type: WaitingType;
  pairCardId: string;
  pair: CardInstance[];
  melds: Meld[];
  lima: boolean;
  targets: string[];
}

// A lima consists of A A B B C in one family. The first selected pair
// determines the wait. Reordering it to the front also works online.
export function getWaits(hand: CardInstance[]): Wait[] {
  if (hand.length !== 11) return [];
  const options: Wait[] = [];
  const seen = new Set<string>();
  for (let i = 0; i < hand.length; i++) {
    const first = hand[i]!;
    const edge = getCardDef(first.cardId).frameIndex;
    for (let j = i + 1; j < hand.length; j++) {
      const second = hand[j]!;
      if (getCardDef(second.cardId).frameIndex !== edge) continue;
      const identical = first.cardId === second.cardId;
      const key = [first.cardId, second.cardId].sort().join("/");
      if (seen.has(key)) continue;
      seen.add(key);
      const rest = hand.filter((_, idx) => idx !== i && idx !== j);
      for (const type of ["nyaga", "mecari"] as const) {
        if (type === "mecari" && !identical) continue;
        const melds = findMeldPartition(rest, ms =>
          ms.filter(m => m.kind === "soca").length === (type === "nyaga" ? 2 : 1));
        if (!melds) continue;
        const lima = identical && melds.some(m => m.kind === "serigat-dua" &&
          m.cards.every(c => c.cardId !== first.cardId && getCardDef(c.cardId).frameIndex === edge));
        const targets = type === "mecari" || lima ? [first.cardId] :
          CARD_DEFS.filter(d => d.frameIndex === edge).map(d => d.id);
        options.push({ type, pairCardId: first.cardId, pair: [first, second], melds, lima, targets });
      }
    }
  }
  const strongest = options.some(o => o.type === "nyaga") ? "nyaga" : "mecari";
  const waits = options.filter(o => o.type === strongest);
  return waits.some(o => o.lima) ? waits.filter(o => o.lima) : waits;
}

export function getWaitingHand(hand: CardInstance[]): Wait | null {
  return getWaits(hand)[0] ?? null;
}

export function completeWait(hand: CardInstance[], card: CardInstance) {
  const wait = getWaitingHand(hand);
  if (!wait?.targets.includes(card.cardId)) return null;
  const last = canFormMeld([...wait.pair, card]);
  return last ? { wait, last, melds: [...wait.melds, last] } : null;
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
      const serigatCount = melds.filter((meld) => meld.kind !== "soca").length;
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
      `frame:${d.frameIndex ?? "honor"}`;
    m.set(key, (m.get(key) ?? 0) + 1);
  }
  return m;
}
