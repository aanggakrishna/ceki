import { useMemo, useState } from "react";
import { CARD_DEFS, canFormMeld, getWaitingHand, getCardDef, type CardInstance } from "@ceki/shared";
import { CardView } from "./CardView";

export function CardCatalog({ onClose }: { onClose: () => void }) {
  const [index, setIndex] = useState(0);
  const [touchX, setTouchX] = useState<number | null>(null);
  const move = (step: number) => setIndex((i) => (i + step + CARD_DEFS.length) % CARD_DEFS.length);
  const card = CARD_DEFS[index]!;
  return <main className="app-shell catalog">
    <button className="secondary" onClick={onClose}>Kembali</button>
    <h1>Kenali kartu Ceki</h1>
    <section onTouchStart={(e) => setTouchX(e.touches[0]!.clientX)}
      onTouchEnd={(e) => {
        if (touchX !== null && Math.abs(e.changedTouches[0]!.clientX - touchX) > 40) {
          move(e.changedTouches[0]!.clientX < touchX ? 1 : -1);
        }
        setTouchX(null);
      }}>
      <CardView card={{ instanceId: card.id, cardId: card.id }} />
      <h2>{card.names.local_bali.primary}</h2>
      <p>{index + 1} / {CARD_DEFS.length}</p>
    </section>
    <div className="row"><button onClick={() => move(-1)}>← Sebelumnya</button><button onClick={() => move(1)}>Berikutnya →</button></div>
  </main>;
}

export function GameGuide({ hand }: { hand: CardInstance[] }) {
  const [enabled, setEnabled] = useState(false);
  const waiting = getWaitingHand(hand);
  // Find the largest collection of disjoint melds in the current hand.
  function groups(cards: CardInstance[]): { soca: number; serigat: number } {
    if (cards.length < 3) return { soca: 0, serigat: 0 };
    let best = groups(cards.slice(1));
    for (let j = 1; j < cards.length; j++) {
      for (let k = j + 1; k < cards.length; k++) {
        const meld = canFormMeld([cards[0]!, cards[j]!, cards[k]!]);
        if (!meld) continue;
        const rest = groups(cards.filter((_, i) => i !== 0 && i !== j && i !== k));
        rest[meld.kind]++;
        if (rest.soca + rest.serigat > best.soca + best.serigat) best = rest;
      }
    }
    return best;
  }
  const count = useMemo(() => enabled ? groups(hand) : null, [enabled, hand]);
  return <aside className="game-guide">
    <button className="secondary" aria-pressed={enabled} onClick={() => setEnabled(!enabled)}>Bantuan {enabled ? "ON" : "OFF"}</button>
    {count && <div role="status">
      <strong>Mecari · Soca {count.soca}/1 · Serigat {count.serigat}/2<br />Nyaga · Soca {count.soca}/2 · Serigat {count.serigat}/1</strong>
      <p>Target mecari: 1 soca + 2 serigat + 1 pasangan. Target nyaga: 2 soca + 1 serigat + 1 pasangan.</p>
      <p>{waiting ? waiting.type.toUpperCase() + " — tunggu " + getCardDef(waiting.pairCardId).names.local_bali.primary + " untuk menang." : "Susun tiga kelompok dan satu pasangan kembar, lalu lengkapi pasangan itu untuk menang."}</p>
    </div>}
  </aside>;
}
