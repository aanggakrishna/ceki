import { useCallback, useEffect, useMemo, useState } from "react";
import { CheckIcon, CoinsIcon, LockSimpleIcon, StorefrontIcon, XIcon } from "@phosphor-icons/react";
import { rankOf, RANK_TIERS } from "@ceki/shared";
import { supabase } from "../lib/supabase";
import { COSMETICS_CHANGED_EVENT, RARITY_LABEL, loadShopFrameStyles, storeImageUrl, type ItemType, type Rarity } from "../lib/store";
import { usePublicSettings } from "../lib/publicSettings";
import { AVATAR_CHANGED_EVENT, useMyAvatar } from "../hooks/useMyAvatar";
import { RdHeader } from "./redesign/Decor";
import { PlayerAvatar } from "./PlayerAvatar";
import { RankBadge } from "./RankBadge";

type Category = { id: string; code: string; name: string; description: string; item_type: ItemType };
type Product = {
  id: string; category_id: string; code: string; item_code: string; name: string; description: string;
  price_coins: number; stock_total: number | null; stock_left: number | null; rarity: Rarity; image_path: string | null;
  accent_color: string | null; frame_style: string | null; min_tier: string | null; available_until: string | null;
  is_featured: boolean; owned: boolean; equipped: boolean;
};

const tierFloor = (tier: string | null) => RANK_TIERS.find((item) => item.id === tier)?.floor ?? 0;
const tierName = (tier: string | null) => RANK_TIERS.find((item) => item.id === tier)?.name ?? "";

/** Store: one tab per category (card backs first), buy with coins, then wear the item. */
export function StorePage({ onClose }: { onClose: () => void }) {
  const settings = usePublicSettings();
  const avatar = useMyAvatar();
  const [categories, setCategories] = useState<Category[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [active, setActive] = useState<string | null>(null);
  const [view, setView] = useState<"shop" | "collection">("shop");
  const [coins, setCoins] = useState<number | null>(null);
  const [signedIn, setSignedIn] = useState(false);
  const [rp, setRp] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<Product | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    if (!supabase) { setLoading(false); setNotice("Store belum tersedia."); return; }
    const { data: auth } = await supabase.auth.getUser();
    const user = auth.user;
    const member = Boolean(user && !(user.is_anonymous && !user.email && !user.identities?.length));
    setSignedIn(member);
    const [cats, items, rewards, rank] = await Promise.all([
      supabase.rpc("get_store_categories"),
      supabase.rpc("get_store_products"),
      member ? supabase.rpc("get_my_daily_rewards") : Promise.resolve({ data: null, error: null }),
      member ? supabase.rpc("get_my_rank") : Promise.resolve({ data: null, error: null }),
    ]);
    setLoading(false);
    if (cats.error || items.error) {
      const missing = [cats.error?.code, items.error?.code].some((code) => code === "PGRST202" || code === "42883");
      setNotice(missing ? "Store tersedia setelah migrasi 0013_admin_settings_store.sql diterapkan." : (cats.error ?? items.error)!.message);
      return;
    }
    const nextCategories = (cats.data ?? []) as Category[];
    setCategories(nextCategories);
    setProducts(((items.data ?? []) as Product[]).map((item) => ({ ...item, price_coins: Number(item.price_coins) })));
    setActive((current) => current && nextCategories.some((c) => c.id === current) ? current : nextCategories[0]?.id ?? null);
    setCoins(member ? Number((rewards.data as Array<{ points: number }> | null)?.[0]?.points ?? 0) : null);
    const rankRow = (rank.data as Array<{ rp: number; eligible: boolean }> | null)?.[0];
    setRp(rankRow?.eligible ? Number(rankRow.rp) : null);
  }, []);
  useEffect(() => { void load(); void loadShopFrameStyles(); }, [load]);

  const category = categories.find((item) => item.id === active) ?? null;
  const shown = useMemo(() => products.filter((item) => item.category_id === active && (view === "shop" || item.owned)), [products, active, view]);

  const buy = async (product: Product) => {
    if (!supabase) return;
    setBusy(true);
    const { data, error } = await supabase.rpc("buy_store_product", { p_product_id: product.id });
    setBusy(false);
    setConfirm(null);
    if (error) { setNotice(error.message); return; }
    const row = (data as Array<{ balance: number }> | null)?.[0];
    if (row) setCoins(Number(row.balance));
    setNotice(`${product.name} sudah jadi milikmu. Buka Koleksi untuk memakainya.`);
    setView("collection");
    await load();
  };

  const wear = async (product: Product, on: boolean) => {
    if (!supabase || !category) return;
    setBusy(true);
    const result = category.item_type === "frame"
      ? await supabase.rpc("set_my_frame", { p_code: on ? product.item_code : "rank" })
      : await supabase.rpc("set_my_cosmetic", { p_kind: category.item_type, p_code: on ? product.item_code : null });
    setBusy(false);
    if (result.error) { setNotice(result.error.message); return; }
    if (category.item_type === "frame") window.dispatchEvent(new CustomEvent(AVATAR_CHANGED_EVENT, { detail: { frame: on ? product.item_code : "rank" } }));
    else window.dispatchEvent(new Event(COSMETICS_CHANGED_EVENT));
    setNotice(on ? `${product.name} dipakai.` : `${product.name} dilepas.`);
    setProducts((items) => items.map((item) => item.category_id !== product.category_id ? item
      : { ...item, equipped: on && item.id === product.id }));
  };

  const action = (product: Product) => {
    if (product.owned) {
      return product.equipped
        ? <button type="button" className="rd-btn rd-btn-outline rd-btn-sm" disabled={busy} onClick={() => void wear(product, false)}><CheckIcon size={14} aria-hidden="true" />Dipakai</button>
        : <button type="button" className="rd-btn rd-btn-primary rd-btn-sm" disabled={busy} onClick={() => void wear(product, true)}>Pakai</button>;
    }
    if (!signedIn) return <span className="store-lock">Masuk untuk membeli</span>;
    if (!settings.store_enabled) return <span className="store-lock">Store ditutup</span>;
    if (product.stock_left != null && product.stock_left <= 0) return <span className="store-lock">Habis</span>;
    if (product.min_tier && (rp ?? 0) < tierFloor(product.min_tier)) return <span className="store-lock"><LockSimpleIcon size={13} aria-hidden="true" />Butuh {tierName(product.min_tier)}</span>;
    const short = coins != null && coins < product.price_coins;
    return <button type="button" className="rd-btn rd-btn-primary rd-btn-sm" disabled={busy || short} onClick={() => setConfirm(product)}>
      {short ? "Koin kurang" : "Beli"}
    </button>;
  };

  return <main className="rd-page rd-store">
    <RdHeader icon={<StorefrontIcon size={26} />} title="Store" subtitle="Tukar koin dengan kosmetik untuk profil dan meja." onBack={onClose} />
    <section className="rd-card rd-store-balance" aria-label="Saldo koin">
      <CoinsIcon size={30} weight="fill" aria-hidden="true" />
      <div>
        <span className="rd-label">Koin kamu</span>
        <strong>{signedIn ? (coins == null ? "…" : coins.toLocaleString("id-ID")) : "—"}</strong>
      </div>
      {rp != null && <RankBadge rp={rp} className="store-balance-rank" />}
    </section>
    <nav className="store-view-tabs" role="tablist" aria-label="Belanja atau koleksi">
      <button type="button" role="tab" aria-selected={view === "shop"} className={view === "shop" ? "is-active" : ""} onClick={() => setView("shop")}>Belanja</button>
      <button type="button" role="tab" aria-selected={view === "collection"} className={view === "collection" ? "is-active" : ""} onClick={() => setView("collection")}>Koleksi{products.some((product) => product.owned) ? <small>{products.filter((product) => product.owned).length}</small> : null}</button>
    </nav>
    {!settings.store_enabled && <p className="rd-notice" role="status">Store sedang ditutup sementara.</p>}
    {notice && <p className="rd-notice" role="status">{notice}<button type="button" onClick={() => setNotice(null)} aria-label="Tutup pemberitahuan"><XIcon size={16} aria-hidden="true" /></button></p>}

    {categories.length > 0 && <nav className="store-tabs" role="tablist" aria-label={view === "collection" ? "Kategori koleksi" : "Kategori store"}>
      {categories.map((item) => <button key={item.id} type="button" role="tab" aria-selected={item.id === active}
        className={item.id === active ? "is-active" : ""} onClick={() => setActive(item.id)}>{item.name}</button>)}
    </nav>}
    {category?.description && <p className="rd-hint">{view === "collection" ? `Item ${category.name.toLowerCase()} yang kamu miliki.` : category.description}</p>}

    {loading ? <div className="rd-empty-card">Memuat store…</div> : shown.length === 0
      ? <div className="rd-empty-card"><StorefrontIcon size={28} aria-hidden="true" /><strong>{view === "collection" ? "Belum ada koleksi di kategori ini." : "Belum ada produk di kategori ini."}</strong>{view === "collection" && <><span>Lihat item di Belanja, lalu pakai skin yang sudah kamu miliki.</span><button type="button" className="rd-btn rd-btn-outline rd-btn-sm" onClick={() => setView("shop")}>Jelajahi Store</button></>}</div>
      : <div className="store-grid">{shown.map((product) => {
        const image = storeImageUrl(product.image_path);
        return <article key={product.id} className={`store-item rarity-${product.rarity} ${product.equipped ? "is-equipped" : ""}`}>
          <div className={`store-item-art type-${category?.item_type}`}>
            {category?.item_type === "frame"
              ? <PlayerAvatar name="Kamu" avatar_style={avatar.style} avatar_seed={avatar.seed} frame={product.item_code} className="store-frame-preview" />
              : image ? <img src={image} alt="" loading="lazy" /> : <StorefrontIcon size={34} aria-hidden="true" />}
            <span className={`store-rarity rarity-${product.rarity}`}>{RARITY_LABEL[product.rarity]}</span>
            {product.is_featured && <span className="store-featured">Unggulan</span>}
          </div>
          <div className="store-item-body">
            <strong>{product.name}</strong>
            {product.description && <small>{product.description}</small>}
            <div className="store-item-meta">
              <span className="store-price"><CoinsIcon size={15} weight="fill" aria-hidden="true" />{product.price_coins.toLocaleString("id-ID")}</span>
              <span>{product.stock_left == null ? "Tanpa batas" : `Sisa ${product.stock_left.toLocaleString("id-ID")}`}</span>
            </div>
            {product.min_tier && <span className="store-min-tier">Min. <RankBadge rp={tierFloor(product.min_tier)} /></span>}
            {product.available_until && <small className="store-until">Dijual sampai {new Date(product.available_until).toLocaleDateString("id-ID", { day: "numeric", month: "short", year: "numeric" })}</small>}
            <div className="store-item-action">{action(product)}</div>
          </div>
        </article>;
      })}</div>}
    <p className="rd-hint">Kelangkaan mengikuti jumlah stok: makin sedikit, makin langka. Semua hadiah Koin masuk ke saldo belanja ini. Koin hanya untuk kosmetik dan tidak bisa ditukar uang, dipindahkan, atau dipakai bertaruh.</p>

    {confirm && <div className="community-modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setConfirm(null); }}>
      <section className="community-player-modal store-confirm" role="dialog" aria-modal="true" aria-labelledby="store-confirm-title">
        <span className="home-eyebrow">KONFIRMASI</span>
        <h2 id="store-confirm-title">Beli {confirm.name}?</h2>
        <p>Harga {confirm.price_coins.toLocaleString("id-ID")} koin. Sisa koinmu nanti {Math.max(0, (coins ?? 0) - confirm.price_coins).toLocaleString("id-ID")}.</p>
        {rp != null && confirm.min_tier && <p>Rank kamu {rankOf(rp).label}.</p>}
        <div className="community-modal-actions">
          <button type="button" className="secondary" onClick={() => setConfirm(null)} disabled={busy}>Batal</button>
          <button type="button" onClick={() => void buy(confirm)} disabled={busy}>{busy ? "Membeli…" : "Beli"}</button>
        </div>
      </section>
    </div>}
  </main>;
}
