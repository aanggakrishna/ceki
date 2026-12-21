import { useEffect, useState, type CSSProperties } from "react";
import { createPlayerAvatar, type PlayerAvatarOptions } from "../lib/avatars";
import { frameClassName } from "../lib/frames";
import { storeImageUrl, useShopFrameStyle } from "../lib/store";

export function PlayerAvatar({ name, avatar_style, avatar_seed, frame, rank_rp, className = "" }: PlayerAvatarOptions & { name: string; className?: string }) {
  const [src, setSrc] = useState("");
  const shopFrame = useShopFrameStyle(frame);
  useEffect(() => {
    let alive = true;
    void createPlayerAvatar(avatar_style, avatar_seed).then((value) => { if (alive) setSrc(value); }).catch(() => undefined);
    return () => { alive = false; };
  }, [avatar_style, avatar_seed]);
  // Store frames carry their own colour; tier and season frames use classes from redesign.css.
  const frameClass = shopFrame ? `has-frame frame-shop frame-style-${shopFrame.style}` : frameClassName(frame, rank_rp);
  const style = shopFrame ? { "--tier": shopFrame.color, "--tier-glow": `${shopFrame.color}99` } as CSSProperties : undefined;
  const frameImage = storeImageUrl(shopFrame?.imagePath);
  return <span className={`player-avatar ${frameClass} ${frameImage ? "has-frame-art" : ""} ${className}`} style={style} aria-label={`Avatar ${name}`}>
    {src ? <img src={src} alt="" loading="lazy" decoding="async" /> : <span aria-hidden="true">{name.trim().charAt(0).toUpperCase() || "C"}</span>}
    {frameImage && <img className="player-avatar-frame-art" src={frameImage} alt="" aria-hidden="true" loading="lazy" decoding="async" />}
  </span>;
}
