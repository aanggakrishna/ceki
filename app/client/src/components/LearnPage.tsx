import { BookOpenTextIcon, CaretRightIcon, CardsThreeIcon, SparkleIcon } from "@phosphor-icons/react";
import { RdHeader } from "./redesign/Decor";

/** "Cara Bermain & Kartu": one place for the tutorial, the rules page and the card catalog. */
export function LearnPage({ onClose, onOpenTutorial, onOpenCards }: {
  onClose: () => void;
  onOpenTutorial: () => void;
  onOpenCards: () => void;
}) {
  return <main className="rd-page rd-learn">
    <RdHeader title="Cara Bermain & Kartu" subtitle="Belajar main Ceki dan kenali semua kartunya." onBack={onClose} />
    <div className="rd-home-actions">
      <button type="button" className="rd-action-card is-primary" onClick={onOpenTutorial}>
        <span className="rd-action-icon"><SparkleIcon size={26} weight="fill" aria-hidden="true" /></span>
        <span className="rd-action-text"><strong>Cara Main</strong><small>Tutorial singkat langkah demi langkah</small></span>
        <CaretRightIcon size={22} aria-hidden="true" />
      </button>
      <a className="rd-action-card" href="/cara-main.html">
        <span className="rd-action-icon"><BookOpenTextIcon size={26} aria-hidden="true" /></span>
        <span className="rd-action-text"><strong>Panduan &amp; Aturan</strong><small>Aturan lengkap Ceki Bali</small></span>
        <CaretRightIcon size={22} aria-hidden="true" />
      </a>
      <button type="button" className="rd-action-card" onClick={onOpenCards}>
        <span className="rd-action-icon"><CardsThreeIcon size={26} aria-hidden="true" /></span>
        <span className="rd-action-text"><strong>Kartu</strong><small>Lihat semua kartu dan kelompoknya</small></span>
        <CaretRightIcon size={22} aria-hidden="true" />
      </button>
    </div>
  </main>;
}
