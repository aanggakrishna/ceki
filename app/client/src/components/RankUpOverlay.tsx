import { useEffect, useState } from "react";
import { promotionOf, rankOf, type RankMatchResult } from "@ceki/shared";
import { RankEmblem } from "./RankBadge";
import { getBrowserValue, setBrowserValue } from "../lib/browserStorage";

const SHOWN_KEY = "ceki-rank-up-shown";
/** Old emblem spins in the rings, then the new one bursts in, then the dialog. */
const SWAP_AT_MS = 1400;
const DIALOG_AT_MS = 3000;

/** True when this result is a promotion that has not been celebrated yet. */
export function shouldCelebrate(result: RankMatchResult | null | undefined): boolean {
  if (!result?.ranked || !promotionOf(result.rpBefore, result.rpAfter)) return false;
  return !result.matchId || getBrowserValue(SHOWN_KEY, "session") !== result.matchId;
}

/**
 * Full-screen celebration after a tier or division promotion:
 * spinning rings, the old rank turning into the new one, then a dialog.
 * The game result stays underneath until the player taps OK.
 */
export function RankUpOverlay({ result, onClose }: { result: RankMatchResult; onClose: () => void }) {
  const reduceMotion = typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
  const [phase, setPhase] = useState<"spin" | "swap" | "dialog">(reduceMotion ? "dialog" : "spin");
  const kind = promotionOf(result.rpBefore, result.rpAfter) ?? "division";
  const before = rankOf(result.rpBefore ?? 0);
  const after = rankOf(result.rpAfter ?? 0);

  useEffect(() => {
    if (result.matchId) setBrowserValue(SHOWN_KEY, result.matchId, "session");
    if (reduceMotion) return;
    const swap = window.setTimeout(() => setPhase("swap"), SWAP_AT_MS);
    const dialog = window.setTimeout(() => setPhase("dialog"), DIALOG_AT_MS);
    return () => { window.clearTimeout(swap); window.clearTimeout(dialog); };
  }, [result.matchId, reduceMotion]);
  // Escape also continues, so a keyboard player is never stuck behind the overlay.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const title = kind === "tier" ? "Naik Tier!" : "Naik Divisi!";
  return <div className={`rank-up-overlay is-${phase} tier-${after.tier}`} role="dialog" aria-modal="true" aria-labelledby="rank-up-title">
    <div className="rank-up-stage" aria-hidden="true">
      <span className="rank-up-ring ring-a" />
      <span className="rank-up-ring ring-b" />
      <span className="rank-up-ring ring-c" />
      <span className="rank-up-burst">{Array.from({ length: 14 }, (_, i) => <i key={i} style={{ transform: `rotate(${i * (360 / 14)}deg)` }} />)}</span>
      <RankEmblem rp={before.rp} className={`rank-up-old tier-${before.tier}`} />
      <RankEmblem rp={after.rp} className="rank-up-new" />
    </div>
    <div className="rank-up-side">
    <span className="rank-up-kicker" aria-hidden="true">{title}</span>

    {phase === "dialog" && <div className="rank-up-dialog">
      <span className="win-modal-kicker">{kind === "tier" ? "TIER BARU" : "DIVISI BARU"}</span>
      <h2 id="rank-up-title">Selamat, kamu naik ke {after.label}!</h2>
      <p>
        Dari {before.label} ke {after.label} dengan {after.rp.toLocaleString("id-ID")} RP.
        {after.nextAt != null ? ` ${(after.nextAt - after.rp).toLocaleString("id-ID")} RP lagi ke ${rankOf(after.nextAt).label}.` : " Kamu sudah di puncak musim ini."}
      </p>
      <button type="button" className="win-play-again-btn" onClick={onClose} autoFocus>OK</button>
    </div>}
    </div>
  </div>;
}
