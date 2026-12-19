import { rankOf, RANK_TIERS, type RankTierId } from "@ceki/shared";

/**
 * Avatar frames.
 * - "rank": follows the player's current tier (default for every account).
 * - "none": no frame.
 * - "season-<id>-<tier>" / "season-<id>-top10" / "season-<id>-juara": season rewards, kept forever.
 */
export type FrameCode = string;

const SEASON_FRAME = /^season-(\d+)-(kepeng|slaka|mas|mirah|gelungan|raja|top10|juara)$/;

/** CSS classes for an avatar wearing this frame; empty when there is nothing to draw. */
export function frameClassName(frame: FrameCode | null | undefined, rankRp: number | null | undefined): string {
  if (!frame || frame === "none") return "";
  if (frame === "rank") return rankRp == null ? "" : `has-frame frame-${rankOf(rankRp).tier}`;
  const match = SEASON_FRAME.exec(frame);
  return match ? `has-frame frame-season frame-${match[2]}` : "";
}

export function tierName(tier: string): string {
  return RANK_TIERS.find((item) => item.id === tier)?.name ?? tier;
}

/** "Bingkai Mas", "Top 10", "Juara Kabupaten". */
export function frameLabel(frame: FrameCode): string {
  if (frame === "rank") return "Ikuti rank";
  if (frame === "none") return "Tanpa bingkai";
  const match = SEASON_FRAME.exec(frame);
  if (!match) return frame;
  const kind = match[2]!;
  if (kind === "top10") return "Top 10";
  if (kind === "juara") return "Juara Kabupaten";
  return tierName(kind as RankTierId);
}
