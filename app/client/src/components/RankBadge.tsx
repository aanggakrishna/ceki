import { CoinIcon, CrownIcon, CrownSimpleIcon, DiamondIcon } from "@phosphor-icons/react";
import { rankOf, type RankTierId } from "@ceki/shared";

export const TIER_ICON: Record<RankTierId, typeof CoinIcon> = {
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
  const full = `${label} · ${rank.rp.toLocaleString("id-ID")} RP`;
  // Next to names the badge is only the tier icon (its colour shows the tier) and the division,
  // so names are not cut off on phones. The full label stays in the tooltip and for screen readers.
  const short = rank.division ?? (rank.tier === "raja" && place ? `#${place}` : "");
  return <span className={`rank-badge tier-${rank.tier} ${compact ? "is-compact" : ""} ${compact && !short ? "is-icon-only" : ""} ${className}`}
    title={full} aria-label={compact ? full : undefined} role={compact ? "img" : undefined}>
    <Icon size={compact ? 11 : 13} weight="fill" aria-hidden="true" />
    {compact ? short && <span aria-hidden="true">{short}</span> : <span>{label}</span>}
  </span>;
}

/** Large round tier emblem with its label, used by the promotion overlay. */
export function RankEmblem({ rp, className = "" }: { rp: number; className?: string }) {
  const rank = rankOf(rp);
  const Icon = TIER_ICON[rank.tier];
  return <span className={`rank-emblem tier-${rank.tier} ${className}`}>
    <span className="rank-emblem-disc"><Icon size={58} weight="fill" aria-hidden="true" /></span>
    <strong>{rank.label}</strong>
  </span>;
}
