import { useEffect, useState } from "react";
import { createPlayerAvatar, type PlayerAvatarOptions } from "../lib/avatars";
import { frameClassName } from "../lib/frames";

export function PlayerAvatar({ name, avatar_style, avatar_seed, frame, rank_rp, className = "" }: PlayerAvatarOptions & { name: string; className?: string }) {
  const [src, setSrc] = useState("");
  useEffect(() => {
    let alive = true;
    void createPlayerAvatar(avatar_style, avatar_seed).then((value) => { if (alive) setSrc(value); }).catch(() => undefined);
    return () => { alive = false; };
  }, [avatar_style, avatar_seed]);
  return <span className={`player-avatar ${frameClassName(frame, rank_rp)} ${className}`} aria-label={`Avatar ${name}`}>
    {src ? <img src={src} alt="" loading="lazy" decoding="async" /> : <span aria-hidden="true">{name.trim().charAt(0).toUpperCase() || "C"}</span>}
  </span>;
}
