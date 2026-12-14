import { useLayoutEffect, useRef } from "react";
import { cardImagePath, type CardInstance } from "@ceki/shared";

export interface FlyPayload {
  id: string;
  from: DOMRect;
  to: DOMRect;
  card?: CardInstance | null;
  faceDown?: boolean;
  durationMs?: number;
  /** Degrees of slight rotation mid-flight */
  spin?: number;
}

interface Props {
  fly: FlyPayload | null;
  onDone: (id: string) => void;
}

export function FlyingCard({ fly, onDone }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (!fly || !ref.current) return;
    const { from, to, spin = 9 } = fly;
    const dx = to.left + to.width / 2 - from.left - from.width / 2;
    const dy = to.top + to.height / 2 - from.top - from.height / 2;
    const scale = to.width / Math.max(1, from.width);
    const lift = Math.min(48, Math.hypot(dx, dy) * .18, Math.max(0, from.top));
    const duration = matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : fly.durationMs ?? 380;
    const motion = ref.current.animate([
      { transform: "translate3d(0,0,0)" },
      { transform: `translate3d(${dx*.48}px,${dy*.48-lift}px,0) rotate(${spin}deg) scale(${(1+scale)*.56})`, offset: .48 },
      { transform: `translate3d(${dx}px,${dy}px,0) scale(${scale})` },
    ], { duration, easing: "cubic-bezier(.24,.55,.26,1)", fill: "forwards" });
    const fallback = window.setTimeout(() => onDone(fly.id), duration + 100);
    motion.onfinish = () => onDone(fly.id);
    return () => {
      clearTimeout(fallback);
      motion.cancel();
    };
  }, [fly, onDone]);

  if (!fly) return null;
  const rect = fly.from;
  return (
    <div ref={ref}
      className={`fly-card ${fly.faceDown || !fly.card ? "back" : ""}`}
      style={{ left: rect.left, top: rect.top, width: rect.width, height: rect.height }}
    >
      {fly.card && !fly.faceDown ? (
        <img
          src={cardImagePath(fly.card.cardId)}
          alt=""
          draggable={false}
        />
      ) : null}
    </div>
  );
}

export function rectOf(el: Element | null): DOMRect {
  if (!el) {
    return new DOMRect(
      window.innerWidth / 2 - 30,
      window.innerHeight / 2 - 60,
      60,
      130
    );
  }
  return el.getBoundingClientRect();
}

export function handTargetRect(handEl: Element | null): DOMRect {
  const r = rectOf(handEl);
  const card = handEl?.querySelector(".hand-card-wrap .card")?.getBoundingClientRect();
  const w = card?.width ?? 50;
  const h = card?.height ?? 108;
  return new DOMRect(r.left + (r.width-w)/2, r.top + (r.height-h)/2, w, h);
}

export function seatTargetRect(seatEl: Element | null): DOMRect {
  const r = rectOf(seatEl);
  return new DOMRect(r.left + r.width / 2 - 18, r.top + r.height / 2 - 30, 36, 78);
}
