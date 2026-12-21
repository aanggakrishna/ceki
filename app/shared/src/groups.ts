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

/** Soca among the three finished groups: mecari has exactly one, nyaga two or more. */
const socaFits = (type: WaitingType, soca: number) => type === "nyaga" ? soca >= 2 : soca === 1;

// A lima consists of A A B B C in one family. Either pair can be the wait
// (A A + B B C waits for A, B B + A A C waits for B), so both count at once.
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
          socaFits(type, ms.filter(m => m.kind === "soca").length));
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

/**
 * Does this card finish the hand? Every wait counts, not just the first one,
 * so both pairs of a lima win. A completion that makes a soca is preferred,
 * because a self-drawn soca is Ngandang.
 */
export function completeWait(hand: CardInstance[], card: CardInstance) {
  let found: { wait: Wait; last: Meld; melds: Meld[] } | null = null;
  for (const wait of getWaits(hand)) {
    if (!wait.targets.includes(card.cardId)) continue;
    const last = canFormMeld([...wait.pair, card]);
    if (!last) continue;
    if (last.kind === "soca") return { wait, last, melds: [...wait.melds, last] };
    found ??= { wait, last, melds: [...wait.melds, last] };
  }
  return found;
}

export function getWaitingType(hand: CardInstance[]): WaitingType | null {
  return getWaitingHand(hand)?.type ?? null;
}

/** Compatibility helper for public opponent status. */
export function isCekiHand(hand: CardInstance[]): boolean {
  return getWaitingHand(hand) !== null;
}

/**
 * A 12-card win is four complete melds with at least two soca: completed
 * mecari (2 soca + 2 serigat) or completed nyaga (2–3 soca before the last
 * group, so 2, 3 or 4 soca in total). Checking the complete hand also handles
 * every valid meld partition, even when a hand has more than one grouping.
 */
export function isWinningHand(hand: CardInstance[]): boolean {
  if (hand.length !== 12) return false;
  return findMeldPartition(hand, (melds) => melds.filter((meld) => meld.kind === "soca").length >= 2) !== null;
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
