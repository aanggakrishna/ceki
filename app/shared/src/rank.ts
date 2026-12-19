/**
 * Poin Rank (RP) tiers. The database computes RP (migration 0011,
 * record_online_match); this file only turns an RP value into a tier label.
 */
export type RankTierId = "kepeng" | "slaka" | "mas" | "mirah" | "gelungan" | "raja";
export type RankDivision = "III" | "II" | "I";

export const RANK_TIERS: ReadonlyArray<{ id: RankTierId; name: string; floor: number; meaning: string }> = [
  { id: "kepeng", name: "Kepeng", floor: 0, meaning: "Uang kepeng / pis bolong" },
  { id: "slaka", name: "Slaka", floor: 200, meaning: "Perak" },
  { id: "mas", name: "Mas", floor: 500, meaning: "Emas" },
  { id: "mirah", name: "Mirah", floor: 900, meaning: "Batu mirah" },
  { id: "gelungan", name: "Gelungan", floor: 1400, meaning: "Mahkota penari Bali" },
  { id: "raja", name: "Raja Ceki", floor: 2000, meaning: "Puncak musim" },
];

export type RankInfo = {
  tier: RankTierId;
  tierName: string;
  /** Null for Raja Ceki, which has no divisions. */
  division: RankDivision | null;
  /** "Mas II", "Raja Ceki". */
  label: string;
  rp: number;
  /** RP needed for the next division or tier, null at Raja Ceki. */
  nextAt: number | null;
  /** 0–1 progress inside the current division. */
  progress: number;
};

const DIVISIONS: RankDivision[] = ["III", "II", "I"];

export function rankTierOf(rp: number): RankTierId {
  let tier: RankTierId = "kepeng";
  for (const item of RANK_TIERS) if (rp >= item.floor) tier = item.id;
  return tier;
}

export function rankOf(rawRp: number | null | undefined): RankInfo {
  const rp = Math.max(0, Math.floor(Number(rawRp) || 0));
  const index = RANK_TIERS.findIndex((item) => item.id === rankTierOf(rp));
  const tier = RANK_TIERS[index]!;
  const next = RANK_TIERS[index + 1];
  if (!next) return { tier: tier.id, tierName: tier.name, division: null, label: tier.name, rp, nextAt: null, progress: 1 };
  // Division starts, e.g. Kepeng: 0, 67, 133, then Slaka at 200.
  const step = (next.floor - tier.floor) / 3;
  const bounds = [tier.floor, tier.floor + Math.round(step), tier.floor + Math.round(step * 2), next.floor];
  const slot = rp >= bounds[2]! ? 2 : rp >= bounds[1]! ? 1 : 0;
  const start = bounds[slot]!;
  const end = bounds[slot + 1]!;
  const division = DIVISIONS[slot]!;
  return {
    tier: tier.id,
    tierName: tier.name,
    division,
    label: `${tier.name} ${division}`,
    rp,
    nextAt: end,
    progress: Math.min(1, Math.max(0, (rp - start) / Math.max(1, end - start))),
  };
}

/** Position on the ladder: Kepeng III = 0, Kepeng II = 1, … Raja Ceki = 15. */
export function rankStep(rp: number | null | undefined): number {
  const info = rankOf(rp);
  const tierIndex = RANK_TIERS.findIndex((item) => item.id === info.tier);
  return tierIndex * 3 + (info.division ? DIVISIONS.indexOf(info.division) : 0);
}

/** "tier" when the tier changed (Slaka → Mas), "division" for Mas III → Mas II, null when not promoted. */
export function promotionOf(rpBefore: number | null | undefined, rpAfter: number | null | undefined): "tier" | "division" | null {
  if (rpBefore == null || rpAfter == null || rankStep(rpAfter) <= rankStep(rpBefore)) return null;
  return rankOf(rpBefore).tier === rankOf(rpAfter).tier ? "division" : "tier";
}

/** Starting RP next season: half the final RP, rounded down to that tier's floor. */
export function softResetRp(rp: number): number {
  const half = Math.floor(Math.max(0, rp) / 2);
  return RANK_TIERS.find((item) => item.id === rankTierOf(half))!.floor;
}

/** Result of one finished online match for one player, sent by the server. */
export type RankMatchResult = {
  /** Match this result belongs to, so a promotion is celebrated only once. */
  matchId?: string | null;
  ranked: boolean;
  outcome: "Ngandang" | "Ngambah" | "Kalah" | "Nyapih";
  delta: number;
  rpBefore: number | null;
  rpAfter: number | null;
  /** ngandang, ngambah, first_win, nyapih, loss, loss_protected, mecari, nyaga, repeat_opponents, left, guest, no_ranked_opponents, legacy */
  reasons: string[];
};
