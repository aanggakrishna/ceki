import type { CardDef, CardInstance } from "./types.js";

const LOCAL_BALI_NAMES: Record<string, string> = {
  ban_1: "Cakra",
  ban_2: "Plik",
  ban_3: "Caling",
  ban_4: "Gendot",
  ban_5: "Bongkar",
  ban_6: "Lateng",
  ban_7: "Ringgit",
  ban_8: "Manak",
  ban_9: "Kau",
  sok_1: "Lojor",
  sok_2: "Sengkek",
  sok_3: "Gunung",
  sok_4: "Sangkap",
  sok_5: "Sumpul",
  sok_6: "Mer",
  sok_7: "Merenying",
  sok_8: "Manis",
  sok_9: "Gesar",
  tong_1: "Likas",
  tong_2: "Bug Dua",
  tong_3: "Bug Telu",
  tong_4: "Bug Belah",
  tong_5: "Pau",
  tong_6: "Pis Nem",
  tong_7: "Pis Tu",
  tong_8: "Pis Nem",
  tong_9: "Sanga",
  old_thousand: "Kobar",
  red_flower: "Kunci",
  white_flower: "Cina"
};

/** Minimal card catalog so shared works without JSON load. */
export const CARD_DEFS: CardDef[] = [
  ...([1, 2, 3, 4, 5, 6, 7, 8, 9] as const).flatMap((rank) =>
    (["ban", "sok", "tong"] as const).map((suit) => ({
      id: `${suit}_${rank}`,
      suit,
      rank,
      kind: "number" as const,
      frameIndex: rank,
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
      local_bali: { primary: "Kobar", aliases: [] },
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
      local_bali: { primary: "Kunci", aliases: [] },
      other: {},
    },
  },
  {
    id: "white_flower",
    suit: "honor",
    rank: null,
    kind: "honor",
    frameIndex: null,
    combinationKey: "white_flower",
    names: {
      international: { primary: "White Flower", aliases: [] },
      local_bali: { primary: "Cina", aliases: [] },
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

/**
 * Card images are cached for a year (server and Cloudflare send `immutable`),
 * so a redesigned image needs a new URL. Bump the number here when you replace
 * a card file; keys are image paths, not card ids.
 */
const CARD_ART_REVISION: Record<string, number> = {
  "/cards/honor/old_thousand.jpg": 3, // Kobar with the updated Ceki Bali wordmark
};

function cardArtFile(cardId: string): string {
  if (cardId === "ban_1") return "/cards/honor/white_flower.jpg";
  if (cardId === "white_flower") return "/cards/suit/ban/ban_1.jpg";
  const def = getCardDef(cardId);
  if (def.suit === "honor") return `/cards/honor/${cardId}.jpg`;
  return `/cards/suit/${def.suit}/${cardId}.jpg`;
}

export function cardImagePath(cardId: string): string {
  const file = cardArtFile(cardId);
  const revision = CARD_ART_REVISION[file];
  return revision ? `${file}?v=${revision}` : file;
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
