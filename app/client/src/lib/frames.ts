import { rankOf, RANK_TIERS, type RankTierId } from "@ceki/shared";

/**
 * Avatar frames.
 * - "rank": follows the player's current tier (default for every account).
 * - "none": no frame.
 * - "season-<id>-<tier>" / "season-<id>-top10" / "season-<id>-juara": season rewards, kept forever.
 */
export type FrameCode = string;
type FrameLook = RankTierId | "top10" | "juara";

const SEASON_FRAME = /^season-(\d+)-(kepeng|slaka|mas|mirah|gelungan|raja|top10|juara)$/;

/** Same colours as the --tier variables in redesign.css, for drawing on canvas. */
export const FRAME_COLORS: Record<FrameLook, string> = {
  kepeng: "#c58a52",
  slaka: "#dfe5ea",
  mas: "#f2c14e",
  mirah: "#ef5a72",
  gelungan: "#ffa24a",
  raja: "#ffe58a",
  top10: "#ffd76a",
  juara: "#ff6a4d",
};

/** Which frame to draw, or null when there is none. */
export function frameLook(frame: FrameCode | null | undefined, rankRp: number | null | undefined): { look: FrameLook; season: boolean } | null {
  if (!frame || frame === "none") return null;
  if (frame === "rank") return rankRp == null ? null : { look: rankOf(rankRp).tier, season: false };
  const match = SEASON_FRAME.exec(frame);
  return match ? { look: match[2] as FrameLook, season: true } : null;
}

/** CSS classes for an avatar wearing this frame; empty when there is nothing to draw. */
export function frameClassName(frame: FrameCode | null | undefined, rankRp: number | null | undefined): string {
  const found = frameLook(frame, rankRp);
  if (!found) return "";
  return `has-frame ${found.season ? "frame-season " : ""}frame-${found.look}`;
}

export function tierName(tier: string): string {
  return RANK_TIERS.find((item) => item.id === tier)?.name ?? tier;
}

/** "Bingkai Mas", "Top 10", "Juara Kabupaten". */
export function frameLabel(frame: FrameCode): string {
  if (frame === "rank") return "Ikuti rank";
  if (frame === "none") return "Tanpa bingkai";
  if (frame.startsWith("shop-")) return "Bingkai Store";
  const match = SEASON_FRAME.exec(frame);
  if (!match) return frame;
  const kind = match[2]!;
  if (kind === "top10") return "Top 10";
  if (kind === "juara") return "Juara Kabupaten";
  return tierName(kind as RankTierId);
}
