import { useCardName } from "../lib/cardNames";
import { useState } from "react";
import { CARD_DEFS, type Meld, type Wait } from "@ceki/shared";
import { CardView } from "./CardView";

export function CardCatalog({ onClose }: { onClose: () => void }) {
  const baliName = useCardName();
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
      <h2>{baliName(card.id)}</h2>
      <p>{index + 1} / {CARD_DEFS.length}</p>
    </section>
    <div className="row"><button onClick={() => move(-1)}>← Sebelumnya</button><button onClick={() => move(1)}>Berikutnya →</button></div>
  </main>;
}

export function GameGuide({ melds, waiting }: { melds: Meld[]; waiting?: Wait }) {
  const baliName = useCardName();
  const [enabled, setEnabled] = useState(false);
  const soca = melds.filter(m => m.kind === "soca").length;
  const count = enabled ? { soca, serigat: melds.length - soca } : null;
  return <aside className="game-guide">
    <button className="secondary" aria-pressed={enabled} onClick={() => setEnabled(!enabled)}>Bantuan {enabled ? "ON" : "OFF"}</button>
    {count && <div role="status">
      <strong>Mecari · Soca {count.soca}/1 · Serigat {count.serigat}/2<br />Nyaga · Soca {count.soca}/2 · Serigat {count.serigat}/1</strong>
      <p>Mecari perlu satu pasangan kembar. Nyaga cukup dua kartu setepi. Keduanya menang lewat bukaan kocokan.</p>
      <p>{waiting ? "Tunggu " + waiting.targets.map(id => baliName(id)).join(" / ") : "Susun tiga kelompok dan sisakan dua kartu tunggu."}</p>
      {waiting?.lima && <p>Pilih salah satu pasangan di bawah meja. Pasangan terdepan menjadi carian atau jagaan.</p>}
    </div>}
  </aside>;
}
