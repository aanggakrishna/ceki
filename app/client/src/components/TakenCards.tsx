import { useState } from "react";
import { createPortal } from "react-dom";
import type { CardInstance } from "@ceki/shared";
import { useCardName } from "../lib/cardNames";
import { CardView } from "./CardView";

type Preview = { card: CardInstance; left: number; top: number; below: boolean };

/**
 * Cards an opponent took from a discard pile and still holds. Hover, focus or
 * tap a card to enlarge it. The preview is portalled to <body> because seats
 * clip their overflow.
 */
export function TakenCards({ cards, playerName }: { cards: CardInstance[]; playerName: string }) {
  const baliName = useCardName();
  const [preview, setPreview] = useState<Preview | null>(null);
  if (!cards.length) return null;

  const show = (card: CardInstance, el: HTMLElement) => {
    const r = el.getBoundingClientRect();
    // Open below the card when it is near the top of the screen.
    const below = r.top < 200;
    setPreview({ card, left: r.left + r.width / 2, top: below ? r.bottom + 8 : r.top - 8, below });
  };
  const hide = () => setPreview(null);

  return (
    <div className="taken-cards" aria-label={`Kartu yang diambil ${playerName} dari buangan`}>
      <span className="taken-cards-label">Diambil</span>
      <div className="taken-cards-row">
        {cards.map((card) => (
          <button
            type="button"
            key={card.instanceId}
            className="taken-card"
            aria-label={`${playerName} mengambil ${baliName(card.cardId)}`}
            onPointerEnter={(e) => e.pointerType === "mouse" && show(card, e.currentTarget)}
            onPointerLeave={(e) => e.pointerType === "mouse" && hide()}
            onFocus={(e) => show(card, e.currentTarget)}
            onBlur={hide}
            onClick={(e) => (preview?.card.instanceId === card.instanceId ? hide() : show(card, e.currentTarget))}
          >
            <CardView card={card} className="mini" title={baliName(card.cardId)} />
          </button>
        ))}
      </div>
      {preview && cards.some((c) => c.instanceId === preview.card.instanceId) && createPortal(
        <div
          className={`taken-card-preview ${preview.below ? "is-below" : ""}`}
          style={{ left: preview.left, top: preview.top }}
          role="tooltip"
        >
          <CardView card={preview.card} />
          <strong>{baliName(preview.card.cardId)}</strong>
          <small>Diambil {playerName} dari buangan</small>
        </div>,
        document.body
      )}
    </div>
  );
}
