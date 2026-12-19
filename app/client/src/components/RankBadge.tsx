import { CoinIcon, CrownIcon, CrownSimpleIcon, DiamondIcon } from "@phosphor-icons/react";
import { rankOf, type RankTierId } from "@ceki/shared";

const TIER_ICON: Record<RankTierId, typeof CoinIcon> = {
  kepeng: CoinIcon,
  slaka: CoinIcon,
  mas: CoinIcon,
  mirah: DiamondIcon,
  gelungan: CrownSimpleIcon,
  raja: CrownIcon,
};

/** Tier pill shown next to a player's name, e.g. "Mas II". Renders nothing for guests and bots. */
export function RankBadge({ rp, place, compact = false, className = "" }: {
  rp: number | null | undefined;
  /** Leaderboard place, shown for Raja Ceki ("Raja Ceki #12"). */
  place?: number | null;
  compact?: boolean;
  className?: string;
}) {
  if (rp == null) return null;
  const rank = rankOf(rp);
  const Icon = TIER_ICON[rank.tier];
  const label = rank.tier === "raja" && place ? `${rank.label} #${place}` : rank.label;
  return <span className={`rank-badge tier-${rank.tier} ${compact ? "is-compact" : ""} ${className}`} title={`${label} · ${rank.rp.toLocaleString("id-ID")} RP`}>
    <Icon size={compact ? 11 : 13} weight="fill" aria-hidden="true" />
    <span>{label}</span>
  </span>;
}
