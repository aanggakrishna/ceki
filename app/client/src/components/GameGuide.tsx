import { useCardName } from "../lib/cardNames";
import { useState } from "react";
import { CARD_DEFS, getCardDef, type Meld, type Wait } from "@ceki/shared";
import { CardView } from "./CardView";
import { PageBackButton } from "./PageBackButton";
import { ArrowLeftIcon, ArrowRightIcon } from "@phosphor-icons/react";

export function CardCatalog({ onClose }: { onClose: () => void }) {
  const baliName = useCardName();
  const [index, setIndex] = useState(0);
  const [touchX, setTouchX] = useState<number | null>(null);
  const move = (step: number) => setIndex((i) => (i + step + CARD_DEFS.length) % CARD_DEFS.length);
  const card = CARD_DEFS[index]!;
  const definition = getCardDef(card.id);
  const friends = CARD_DEFS.filter((candidate) => candidate.id !== card.id &&
    (definition.frameIndex === null
      ? getCardDef(candidate.id).frameIndex === null
      : getCardDef(candidate.id).frameIndex === definition.frameIndex));
  return <main className="app-shell catalog">
    <header className="catalog-header">
      <PageBackButton onClick={onClose} />
      <h1>Kenali kartu Ceki</h1>
    </header>
    <section className="catalog-slide" aria-label="Kartu pilihan">
      <div className="catalog-current" onTouchStart={(e) => setTouchX(e.touches[0]!.clientX)}
        onTouchEnd={(e) => {
          if (touchX !== null && Math.abs(e.changedTouches[0]!.clientX - touchX) > 40) {
            move(e.changedTouches[0]!.clientX < touchX ? 1 : -1);
          }
          setTouchX(null);
        }}>
      <CardView card={{ instanceId: card.id, cardId: card.id }} />
      <h2>{baliName(card.id)}</h2>
      <p>{index + 1} / {CARD_DEFS.length}<span className="catalog-swipe-hint"> · Geser kiri/kanan</span></p>
      </div>
      <section className="catalog-friends" aria-label="Kartu teman satu group">
        <h3>Teman satu group <span>{definition.frameIndex === null ? "Bunga" : `Setepi ${definition.frameIndex}`}</span></h3>
        <div className="catalog-friend-list">
          {friends.map((friend) => {
            const friendIndex = CARD_DEFS.findIndex((item) => item.id === friend.id);
            return <button type="button" className="catalog-friend" key={friend.id}
              onClick={() => setIndex(friendIndex)} aria-label={`Lihat ${baliName(friend.id)}`}>
              <CardView card={{ instanceId: `friend-${friend.id}`, cardId: friend.id }} />
              <strong>{baliName(friend.id)}</strong>
              <small>{friend.suit === "honor" ? "Kartu bunga" : `${friend.suit} ${friend.rank}`}</small>
            </button>;
          })}
          {friends.length === 0 && <p>Kartu ini tidak memiliki teman satu group.</p>}
        </div>
      </section>
    </section>
    <div className="row catalog-controls"><button onClick={() => move(-1)}><ArrowLeftIcon size={18} aria-hidden="true" /> Sebelumnya</button><button onClick={() => move(1)}>Berikutnya <ArrowRightIcon size={18} aria-hidden="true" /></button></div>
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
