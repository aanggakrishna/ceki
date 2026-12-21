import { useCardName } from "../lib/cardNames";
import { useState } from "react";
import { CARD_DEFS, getCardDef, type Meld, type Wait } from "@ceki/shared";
import { CardView } from "./CardView";
import { CaretLeftIcon, CaretRightIcon } from "@phosphor-icons/react";
import { RdHeader } from "./redesign/Decor";

type CardGroup = { key: string; label: string; cards: typeof CARD_DEFS };

/** Bunga (honor cards) first, then each setepi frame 1–9. */
const CARD_GROUPS: CardGroup[] = (() => {
  const groups = new Map<string, CardGroup>();
  for (const card of CARD_DEFS) {
    const frame = getCardDef(card.id).frameIndex;
    const key = frame === null ? "bunga" : `setepi-${frame}`;
    if (!groups.has(key)) groups.set(key, { key, label: frame === null ? "Bunga" : `Setepi ${frame}`, cards: [] });
    groups.get(key)!.cards.push(card);
  }
  return [...groups.values()].sort((a, b) => a.key === "bunga" ? -1 : b.key === "bunga" ? 1 : Number(a.key.slice(7)) - Number(b.key.slice(7)));
})();

export function CardCatalog({ onClose }: { onClose: () => void }) {
  const baliName = useCardName();
  const [index, setIndex] = useState(0);
  const [touchX, setTouchX] = useState<number | null>(null);
  const move = (step: number) => setIndex((i) => (i + step + CARD_DEFS.length) % CARD_DEFS.length);
  const card = CARD_DEFS[index]!;
  const group = CARD_GROUPS.find((item) => item.cards.some((member) => member.id === card.id))!;
  const friends = group.cards.filter((member) => member.id !== card.id);
  const openCard = (id: string) => setIndex(CARD_DEFS.findIndex((item) => item.id === id));
  return <main className="rd-page rd-catalog">
    <RdHeader title="Kartu" onBack={onClose} />
    <section className="rd-catalog-stage" aria-label="Kartu pilihan">
      <button type="button" className="rd-round-arrow" onClick={() => move(-1)} aria-label="Kartu sebelumnya" title="Kartu sebelumnya" data-tooltip="Kartu sebelumnya"><CaretLeftIcon size={22} aria-hidden="true" /></button>
      <div className="rd-catalog-card" onTouchStart={(e) => setTouchX(e.touches[0]!.clientX)}
        onTouchEnd={(e) => {
          if (touchX !== null && Math.abs(e.changedTouches[0]!.clientX - touchX) > 40) {
            move(e.changedTouches[0]!.clientX < touchX ? 1 : -1);
          }
          setTouchX(null);
        }}>
        <CardView card={{ instanceId: card.id, cardId: card.id }} />
      </div>
      <button type="button" className="rd-round-arrow" onClick={() => move(1)} aria-label="Kartu berikutnya" title="Kartu berikutnya" data-tooltip="Kartu berikutnya"><CaretRightIcon size={22} aria-hidden="true" /></button>
    </section>
    <div className="rd-catalog-name">
      <h2>{baliName(card.id)}</h2>
      <span className="rd-pill">Kelompok {group.label}</span>
      <small>{index + 1} / {CARD_DEFS.length} · {card.suit === "honor" ? "Kartu bunga" : `${card.suit} ${card.rank}`}</small>
    </div>
    <section className="rd-card rd-group-strip rd-friends-strip" aria-label="Teman satu kelompok">
      <header><strong>Teman satu kelompok</strong><span>{friends.length} kartu</span></header>
      <div className="rd-group-scroll is-friends">
        {friends.map((friend) => <button type="button" key={friend.id} onClick={() => openCard(friend.id)} aria-label={`Lihat ${baliName(friend.id)}`}>
          <CardView card={{ instanceId: `friend-${friend.id}`, cardId: friend.id }} />
          <span>{baliName(friend.id)}</span>
        </button>)}
      </div>
    </section>
    <section className="rd-card rd-group-strip" aria-label="Kelompok kartu">
      <header><strong>Kelompok Kartu</strong><span>Geser untuk lihat <CaretRightIcon size={13} aria-hidden="true" /></span></header>
      <div className="rd-group-scroll">
        {CARD_GROUPS.map((item) => <button type="button" key={item.key} className={item.key === group.key ? "is-active" : ""} aria-pressed={item.key === group.key} onClick={() => openCard(item.cards[0]!.id)}>
          <CardView card={{ instanceId: `group-${item.key}`, cardId: item.key === group.key ? card.id : item.cards[0]!.id }} />
          <span>{item.label}</span>
        </button>)}
      </div>
    </section>
  </main>;
}

export function GameGuide({ melds, waiting, targets }: { melds: Meld[]; waiting?: Wait; targets: string[] }) {
  const baliName = useCardName();
  const [enabled, setEnabled] = useState(false);
  const soca = melds.filter(m => m.kind === "soca").length;
  const count = enabled ? { soca, serigat: melds.length - soca } : null;
  return <aside className="game-guide">
    <button className="secondary" aria-pressed={enabled} onClick={() => setEnabled(!enabled)}>Bantuan {enabled ? "ON" : "OFF"}</button>
    {count && <div role="status">
      <strong>Mecari · Soca {count.soca}/1 · Serigat {count.serigat}/2<br />Nyaga · Soca {count.soca}/2+ · Serigat sisanya</strong>
      <p>Mecari: tepat satu soca dan sepasang kartu kembar. Nyaga: dua atau tiga soca dan dua kartu setepi. Keduanya menang lewat bukaan kocokan.</p>
      <p>{waiting ? "Tunggu " + targets.map(id => baliName(id)).join(" / ") : "Susun tiga kelompok dan sisakan dua kartu tunggu."}</p>
      {waiting?.lima && <p>Pola lima: kedua pasangan kembar sama-sama ditunggu.</p>}
    </div>}
  </aside>;
}
