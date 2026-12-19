import { useEffect, useState } from "react";
import { CardsThreeIcon, CoinsIcon, FrameCornersIcon, PaletteIcon, StorefrontIcon } from "@phosphor-icons/react";
import { supabase } from "../lib/supabase";
import { RdHeader } from "./redesign/Decor";

const COMING_SOON = [
  { title: "Bingkai avatar", detail: "Bingkai baru di luar hadiah musim.", Icon: FrameCornersIcon },
  { title: "Motif punggung kartu", detail: "Endek, poleng, prada, dan lainnya.", Icon: CardsThreeIcon },
  { title: "Tema meja", detail: "Ganti warna dan latar meja Ceki.", Icon: PaletteIcon },
];

/** Store: shows the coin balance; items arrive in a later release. */
export function StorePage({ onClose }: { onClose: () => void }) {
  const [coins, setCoins] = useState<number | null>(null);
  const [signedIn, setSignedIn] = useState(true);

  useEffect(() => {
    if (!supabase) { setSignedIn(false); return; }
    let alive = true;
    void supabase.auth.getUser().then(async ({ data }) => {
      const user = data.user;
      const guest = !user || (user.is_anonymous && !user.email && !user.identities?.length);
      if (!alive) return;
      if (guest) { setSignedIn(false); return; }
      const { data: rewards } = await supabase!.rpc("get_my_daily_rewards");
      if (alive) setCoins(Number(rewards?.[0]?.points ?? 0));
    });
    return () => { alive = false; };
  }, []);

  return <main className="rd-page rd-store">
    <RdHeader icon={<StorefrontIcon size={26} />} title="Store" subtitle="Tukar koin dengan kosmetik untuk profil dan meja." onBack={onClose} />
    <section className="rd-card rd-store-balance" aria-label="Saldo koin">
      <CoinsIcon size={30} weight="fill" aria-hidden="true" />
      <div>
        <span className="rd-label">Koin kamu</span>
        <strong>{signedIn ? (coins == null ? "…" : coins.toLocaleString("id-ID")) : "—"}</strong>
      </div>
    </section>
    <p className="rd-hint">{signedIn
      ? "Koin didapat dari login harian, tantangan, dan hadiah akhir musim. Koin tidak hangus."
      : "Masuk dengan akun Google untuk mengumpulkan dan memakai koin."}</p>

    <h2 className="rd-section-label">Segera hadir</h2>
    <div className="rd-list">{COMING_SOON.map(({ title, detail, Icon }) => <article key={title} className="rd-list-item">
      <span className="rd-icon-circle"><Icon size={20} aria-hidden="true" /></span>
      <div className="rd-list-text"><strong>{title}</strong><small>{detail}</small></div>
    </article>)}</div>
    <p className="rd-hint">Koin hanya untuk kosmetik. Koin tidak bisa ditukar uang, dipindahkan ke pemain lain, atau dipakai bertaruh.</p>
  </main>;
}
