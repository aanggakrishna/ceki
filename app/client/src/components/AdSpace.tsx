/** Reserved, non-interactive ad inventory. Replace the placeholder with an ad
 * provider only after the site is approved and the placement is configured. */
export function AdSpace({
  placement,
  side,
}: {
  placement: "top" | "rail";
  side?: "left" | "right";
}) {
  return (
    <aside className={`ad-space ad-space-${placement}${side ? ` ad-space-${side}` : ""}`} aria-label="Ruang iklan">
      <span className="ad-space-label">IKLAN</span>
      <span className="ad-space-note">Ruang iklan responsif</span>
    </aside>
  );
}
