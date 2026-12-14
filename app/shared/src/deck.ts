import type { CardDef, CardInstance } from "./types.js";

const LOCAL_BALI_NAMES: Record<string, string> = {
  ban_1: "Cina", ban_2: "Bug Dua", ban_3: "Bug Telu", ban_4: "Bug Belah",
  ban_5: "Pau", ban_6: "Pis Nem", ban_7: "Pis Tu", ban_8: "Pis Tus", ban_9: "Sanga",
  sok_1: "Kunci", sok_2: "Sengkek", sok_3: "Gunung", sok_4: "Sangkap",
  sok_5: "Sumpul", sok_6: "Mer", sok_7: "Merenying", sok_8: "Manis", sok_9: "Gesar",
  tong_1: "Raja", tong_2: "Plik", tong_3: "Caling", tong_4: "Gendot",
  tong_5: "Bongkar", tong_6: "Leteng", tong_7: "Ringgit", tong_8: "Manak", tong_9: "Kau",
  old_thousand: "Likas", red_flower: "Lojor", white_flower: "Cakra",
};

/** Minimal card catalog so shared works without JSON load. */
export const CARD_DEFS: CardDef[] = [
  ...([1, 2, 3, 4, 5, 6, 7, 8, 9] as const).flatMap((rank) =>
    (["ban", "sok", "tong"] as const).map((suit) => ({
      id: `${suit}_${rank}`,
      suit,
      rank,
      kind: "number" as const,
      frameIndex: suit === "ban" && rank === 1 ? null : rank,
      combinationKey: `${suit}_${rank}`,
      names: {
        international: {
          primary: `${suit[0]!.toUpperCase()}${suit.slice(1)} ${rank}`,
          aliases: [],
        },
        local_bali: {
          primary: LOCAL_BALI_NAMES[`${suit}_${rank}`]!,
          aliases: [],
        },
        other: {},
      },
    }))
  ),
  {
    id: "old_thousand",
    suit: "honor",
    rank: null,
    kind: "honor",
    frameIndex: null,
    combinationKey: "old_thousand",
    names: {
      international: { primary: "Old Thousand", aliases: [] },
      local_bali: { primary: "Likas", aliases: [] },
      other: {},
    },
  },
  {
    id: "red_flower",
    suit: "honor",
    rank: null,
    kind: "honor",
    frameIndex: null,
    combinationKey: "red_flower",
    names: {
      international: { primary: "Red Flower", aliases: [] },
      local_bali: { primary: "Lojor", aliases: [] },
      other: {},
    },
  },
  {
    id: "white_flower",
    suit: "honor",
    rank: null,
    kind: "honor",
    frameIndex: 1,
    combinationKey: "white_flower",
    names: {
      international: { primary: "White Flower", aliases: [] },
      local_bali: { primary: "Cakra", aliases: [] },
      other: {},
    },
  },
];

const defById = new Map(CARD_DEFS.map((c) => [c.id, c]));

export function getCardDef(cardId: string): CardDef {
  const def = defById.get(cardId);
  if (!def) throw new Error(`Unknown card id: ${cardId}`);
  return def;
}

export function cardImagePath(cardId: string): string {
  // Ban 1 and White Flower artwork is intentionally mapped to the opposite IDs.
  if (cardId === "ban_1") return "/cards/honor/white_flower.jpg";
  if (cardId === "white_flower") return "/cards/suit/ban/ban_1.jpg";
  const def = getCardDef(cardId);
  if (def.suit === "honor") return `/cards/honor/${cardId}.jpg`;
  return `/cards/suit/${def.suit}/${cardId}.jpg`;
}

/** 30 unique × 4 copies = 120 cards */
export function buildFullDeck(copies = 4): CardInstance[] {
  const deck: CardInstance[] = [];
  let n = 0;
  for (const def of CARD_DEFS) {
    for (let i = 0; i < copies; i++) {
      deck.push({
        instanceId: `${def.id}#${i}-${n}`,
        cardId: def.id,
      });
      n++;
    }
  }
  return deck;
}

/** Mulberry32 PRNG for deterministic shuffle in tests */
export function createRng(seed: number): () => number {
  let t = seed >>> 0;
  return () => {
    t += 0x6d2b79f5;
    let r = Math.imul(t ^ (t >>> 15), 1 | t);
    r ^= r + Math.imul(r ^ (r >>> 7), 61 | r);
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
  };
}

export function shuffle<T>(arr: T[], rng: () => number = Math.random): T[] {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [a[i], a[j]] = [a[j]!, a[i]!];
  }
  return a;
}
