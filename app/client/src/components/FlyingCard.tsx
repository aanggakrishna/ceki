import { useEffect, useState } from "react";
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
  const [phase, setPhase] = useState<"from" | "to">("from");

  useEffect(() => {
    if (!fly) {
      setPhase("from");
      return;
    }
    setPhase("from");
    // next frame → animate to destination
    const raf = requestAnimationFrame(() => {
      requestAnimationFrame(() => setPhase("to"));
    });
    const t = window.setTimeout(
      () => onDone(fly.id),
      fly.durationMs ?? 750
    );
    return () => {
      cancelAnimationFrame(raf);
      window.clearTimeout(t);
    };
  }, [fly, onDone]);

  if (!fly) return null;

  const duration = fly.durationMs ?? 750;
  const rect = phase === "from" ? fly.from : fly.to;
  const scale = phase === "from" ? 1 : 0.92;
  const rotate = phase === "from" ? 0 : (fly.spin ?? 8);

  return (
    <div
      className={`fly-card ${fly.faceDown || !fly.card ? "back" : ""}`}
      style={{
        left: rect.left,
        top: rect.top,
        width: rect.width,
        height: rect.height,
        transform: `scale(${scale}) rotate(${rotate}deg)`,
        transition: `left ${duration}ms cubic-bezier(.22,.68,.35,1), top ${duration}ms cubic-bezier(.22,.68,.35,1), transform ${duration}ms cubic-bezier(.22,.68,.35,1), opacity ${duration}ms ease`,
        opacity: phase === "to" && rect.width < 2 ? 0 : 1,
      }}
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
  // Aim at center-bottom of hand area
  return new DOMRect(r.left + r.width / 2 - 30, r.top + r.height / 2 - 50, 60, 130);
}

export function seatTargetRect(seatEl: Element | null): DOMRect {
  const r = rectOf(seatEl);
  return new DOMRect(r.left + r.width / 2 - 18, r.top + r.height / 2 - 30, 36, 78);
}
