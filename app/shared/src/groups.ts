import { getCardDef } from "./deck.js";
import type { CardInstance } from "./types.js";

const HONOR_IDS = new Set(["old_thousand", "red_flower", "white_flower"]);

export type MeldKind = "frame" | "honor_exact" | "honor_rainbow";

export interface Meld {
  kind: MeldKind;
  cards: CardInstance[];
  key: string;
}

/**
 * Frame group: 3 cards with the same frameIndex/rank (any suits ban/sok/tong).
 * Honor exact: 3 copies of the same honor.
 * Honor rainbow: one of each honor type.
 */
export function canFormMeld(cards: CardInstance[]): Meld | null {
  if (cards.length !== 3) return null;
  const defs = cards.map((c) => getCardDef(c.cardId));

  if (defs.every((d) => d.kind === "honor")) {
    const ids = defs.map((d) => d.id);
    if (ids[0] === ids[1] && ids[1] === ids[2]) {
      return { kind: "honor_exact", cards, key: ids[0]! };
    }
    const set = new Set(ids);
    if (set.size === 3 && [...HONOR_IDS].every((id) => set.has(id))) {
      return { kind: "honor_rainbow", cards, key: "rainbow" };
    }
    return null;
  }

  if (defs.some((d) => d.kind === "honor")) return null;

  const frames = defs.map((d) => d.frameIndex);
  if (
    frames[0] != null &&
    frames[0] === frames[1] &&
    frames[1] === frames[2]
  ) {
    return { kind: "frame", cards, key: String(frames[0]) };
  }
  return null;
}

/** Try to partition hand into only complete melds of 3. */
export function findAllMeldPartition(hand: CardInstance[]): Meld[] | null {
  if (hand.length === 0) return [];
  if (hand.length % 3 !== 0) return null;

  const used = new Array(hand.length).fill(false);

  function dfs(): Meld[] | null {
    let start = -1;
    for (let i = 0; i < hand.length; i++) {
      if (!used[i]) {
        start = i;
        break;
      }
    }
    if (start === -1) return [];

    for (let j = start + 1; j < hand.length; j++) {
      if (used[j]) continue;
      for (let k = j + 1; k < hand.length; k++) {
        if (used[k]) continue;
        const trio = [hand[start]!, hand[j]!, hand[k]!];
        const meld = canFormMeld(trio);
        if (!meld) continue;
        used[start] = used[j] = used[k] = true;
        const rest = dfs();
        if (rest) {
          return [meld, ...rest];
        }
        used[start] = used[j] = used[k] = false;
      }
    }
    return null;
  }

  return dfs();
}

/** True if all cards form complete melds (win with 12 cards = 4 melds). */
export function isWinningHand(hand: CardInstance[]): boolean {
  if (hand.length !== 12) return false;
  return findAllMeldPartition(hand) != null;
}

/**
 * "Ceki" warning: 11 cards with 3 complete melds + 2 leftover.
 */
export function isCekiHand(hand: CardInstance[]): boolean {
  if (hand.length !== 11) return false;
  for (let i = 0; i < hand.length; i++) {
    for (let j = i + 1; j < hand.length; j++) {
      const rest = hand.filter((_, idx) => idx !== i && idx !== j);
      if (findAllMeldPartition(rest) != null) return true;
    }
  }
  return false;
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
