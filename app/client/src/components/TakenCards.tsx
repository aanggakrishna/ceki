import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import type { CardInstance } from "@ceki/shared";
import { useCardName } from "../lib/cardNames";
import { CardView } from "./CardView";
import { XIcon } from "@phosphor-icons/react";

/** Cards an opponent has taken from another player's discard pile. */
export function TakenCards({ cards, playerName }: { cards: CardInstance[]; playerName: string }) {
  const baliName = useCardName();
  const [isOpen, setIsOpen] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setIsOpen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isOpen]);

  if (!cards.length) return null;

  return (
    <>
      <div className="taken-cards" aria-label={`Kartu yang diambil ${playerName} dari buangan`}>
        <span className="taken-cards-label">Diambil</span>
        <div className="taken-cards-row">
          {cards.map((card) => (
            <button
              type="button"
              key={card.instanceId}
              className="taken-card"
              aria-label={`Lihat semua kartu buangan yang diambil ${playerName}, termasuk ${baliName(card.cardId)}`}
              onClick={() => setIsOpen(true)}
            >
              <CardView card={card} className="mini" title={baliName(card.cardId)} />
            </button>
          ))}
        </div>
        <button type="button" className="taken-cards-open" onClick={() => setIsOpen(true)}>
          Lihat {cards.length} kartu
        </button>
      </div>

      {isOpen && createPortal(
        <div className="taken-cards-modal-backdrop" onMouseDown={(event) => {
          if (event.target === event.currentTarget) setIsOpen(false);
        }}>
          <section className="taken-cards-modal" role="dialog" aria-modal="true" aria-labelledby="taken-cards-title">
            <header>
              <div>
                <span>KARTU DARI BUANGAN</span>
                <h2 id="taken-cards-title">Diambil oleh {playerName}</h2>
                <p>{cards.length} kartu · terbaru lebih dulu</p>
              </div>
              <button type="button" className="taken-cards-close" onClick={() => setIsOpen(false)} aria-label="Tutup" title="Tutup" data-tooltip="Tutup"><XIcon size={20} aria-hidden="true" /></button>
            </header>
            <div className="taken-cards-modal-list">
              {[...cards].reverse().map((card) => (
                <article className="taken-cards-modal-card" key={card.instanceId}>
                  <CardView card={card} className="taken-cards-large-card" />
                  <strong>{baliName(card.cardId)}</strong>
                  <small>Diambil dari buangan</small>
                </article>
              ))}
            </div>
            <footer><button type="button" className="secondary" onClick={() => setIsOpen(false)}>Tutup</button></footer>
          </section>
        </div>,
        document.body
      )}
    </>
  );
}
