/** House banner shown in the left rail. The page picks its own layout from the
 * frame's shape and opens its link in a new tab. */
const LEFT_RAIL_BANNER_URL = "https://roascopilot.com/promo/banner.html";

/** Reserved, non-interactive ad inventory. Replace the placeholder with an ad
 * provider only after the site is approved and the placement is configured. */
export function AdSpace({
  placement,
  side,
}: {
  placement: "top" | "rail";
  side?: "left" | "right";
}) {
  const className = `ad-space ad-space-${placement}${side ? ` ad-space-${side}` : ""}`;
  if (placement === "rail" && side === "left") {
    return (
      <aside className={`${className} ad-space-filled`} aria-label="Iklan">
        <iframe
          className="ad-space-frame"
          src={LEFT_RAIL_BANNER_URL}
          title="Iklan ROAS Copilot"
          loading="lazy"
          // No scripts needed; popups let the banner's target="_blank" link open normally.
          sandbox="allow-popups allow-popups-to-escape-sandbox"
          referrerPolicy="strict-origin-when-cross-origin"
        />
      </aside>
    );
  }
  return (
    <aside className={className} aria-label="Ruang iklan">
      <span className="ad-space-label">IKLAN</span>
      <span className="ad-space-note">Ruang iklan responsif</span>
    </aside>
  );
}
