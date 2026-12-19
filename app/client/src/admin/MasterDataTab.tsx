import { useEffect, useMemo, useState, type FormEvent } from "react";
import { PlusIcon, TrashIcon, UploadSimpleIcon, XIcon } from "@phosphor-icons/react";
import { CARD_DEFS, RANK_TIERS, cardImagePath } from "@ceki/shared";
import { ITEM_TYPE_LABEL, RARITY_LABEL, storeImageUrl, type ItemType, type Rarity } from "../lib/store";
import { IMAGE_LIMITS, compressImage, formatBytes } from "../lib/imageCompress";
import { formatNumber, rpc, serverRequest, uploadImage } from "./api";
import { ReactionEmojisPanel, TableActionsPanel, TableSoundsPanel } from "./SocialPanels";

type Sub = "categories" | "products" | "actions" | "sounds" | "emojis" | "bots" | "cards";
const SUBS: { id: Sub; label: string }[] = [
  { id: "categories", label: "Kategori" }, { id: "products", label: "Produk" }, { id: "actions", label: "Aksi Meja" },
  { id: "sounds", label: "Suara" }, { id: "emojis", label: "Emoji Reaksi" }, { id: "bots", label: "Nama Bot" }, { id: "cards", label: "Kartu" },
];

export function MasterDataTab() {
  const [sub, setSub] = useState<Sub>("products");
  return <section className="admin-section">
    <header className="admin-section-head"><h1>Master Data</h1></header>
    <div className="admin-chips is-tabs">{SUBS.map((item) => <button key={item.id} type="button" aria-pressed={sub === item.id} onClick={() => setSub(item.id)}>{item.label}</button>)}</div>
    {sub === "categories" && <CategoriesPanel />}
    {sub === "products" && <ProductsPanel />}
    {sub === "actions" && <TableActionsPanel />}
    {sub === "sounds" && <TableSoundsPanel />}
    {sub === "emojis" && <ReactionEmojisPanel />}
    {sub === "bots" && <BotsPanel />}
    {sub === "cards" && <CardsPanel />}
  </section>;
}

// ── Categories ──────────────────────────────────────────────
type Category = { id: string; code: string; name: string; description: string; item_type: ItemType; sort_order: number; is_active: boolean; product_count: number };
const EMPTY_CATEGORY = { id: "", code: "", name: "", description: "", item_type: "card_back" as ItemType, sort_order: 0, is_active: true };

function CategoriesPanel() {
  const [rows, setRows] = useState<Category[]>([]);
  const [editing, setEditing] = useState<typeof EMPTY_CATEGORY | null>(null);
  const [message, setMessage] = useState("");
  const load = () => rpc<Category[]>("admin_list_categories").then(setRows).catch((e: unknown) => setMessage(String((e as Error).message)));
  useEffect(() => { void load(); }, []);
  const save = async (event: FormEvent) => {
    event.preventDefault();
    if (!editing) return;
    try { await rpc("admin_save_category", { p: editing }); setEditing(null); setMessage("Kategori disimpan."); await load(); }
    catch (e) { setMessage((e as Error).message); }
  };
  const remove = async (row: Category) => {
    if (!confirm(`Hapus kategori ${row.name}?`)) return;
    try { await rpc("admin_delete_category", { p_id: row.id }); setMessage("Kategori dihapus."); await load(); }
    catch (e) { setMessage((e as Error).message); }
  };
  return <>
    <div className="admin-toolbar"><p className="admin-muted">Urutan menentukan urutan tab di Store. Jenis menentukan cara item dipakai.</p>
      <button type="button" onClick={() => setEditing({ ...EMPTY_CATEGORY, sort_order: rows.length + 1 })}><PlusIcon size={16} aria-hidden="true" />Kategori</button></div>
    {message && <p className="admin-status" role="status">{message}</p>}
    <div className="admin-table-wrap"><table className="admin-table">
      <thead><tr><th>Urutan</th><th>Nama</th><th>Kode</th><th>Jenis</th><th>Produk</th><th>Status</th><th /></tr></thead>
      <tbody>{rows.map((row) => <tr key={row.id}>
        <td>{row.sort_order}</td><td><strong>{row.name}</strong><small className="admin-sub">{row.description}</small></td><td><code>{row.code}</code></td>
        <td>{ITEM_TYPE_LABEL[row.item_type]}</td><td>{row.product_count}</td><td>{row.is_active ? "Aktif" : "Nonaktif"}</td>
        <td className="admin-actions"><button type="button" className="secondary" onClick={() => setEditing({ ...row })}>Ubah</button>
          <button type="button" className="secondary admin-icon-btn" aria-label={`Hapus ${row.name}`} onClick={() => void remove(row)}><TrashIcon size={15} aria-hidden="true" /></button></td>
      </tr>)}</tbody>
    </table></div>
    {editing && <Modal title={editing.id ? "Ubah kategori" : "Kategori baru"} onClose={() => setEditing(null)}>
      <form className="admin-form" onSubmit={save}>
        <label>Nama<input required minLength={2} maxLength={40} value={editing.name} onChange={(e) => setEditing({ ...editing, name: e.target.value })} /></label>
        <label>Kode<input required pattern="[a-z0-9-]{2,40}" value={editing.code} onChange={(e) => setEditing({ ...editing, code: e.target.value.toLowerCase() })} placeholder="motif-kartu" /></label>
        <label>Jenis item<select value={editing.item_type} onChange={(e) => setEditing({ ...editing, item_type: e.target.value as ItemType })}>
          {(Object.keys(ITEM_TYPE_LABEL) as ItemType[]).map((type) => <option key={type} value={type}>{ITEM_TYPE_LABEL[type]}</option>)}</select></label>
        <label>Urutan<input type="number" value={editing.sort_order} onChange={(e) => setEditing({ ...editing, sort_order: Number(e.target.value) })} /></label>
        <label className="is-wide">Deskripsi<input maxLength={160} value={editing.description} onChange={(e) => setEditing({ ...editing, description: e.target.value })} /></label>
        <label className="admin-check"><input type="checkbox" checked={editing.is_active} onChange={(e) => setEditing({ ...editing, is_active: e.target.checked })} />Aktif</label>
        <footer><button type="button" className="secondary" onClick={() => setEditing(null)}>Batal</button><button>Simpan</button></footer>
      </form>
    </Modal>}
  </>;
}

// ── Products ────────────────────────────────────────────────
type Product = {
  id: string; category_id: string; category_name: string; item_type: ItemType; code: string; name: string; description: string;
  price_coins: number; stock_total: number | null; sold_count: number; rarity: Rarity; image_path: string | null; accent_color: string | null;
  frame_style: string | null; min_tier: string | null; available_from: string | null; available_until: string | null;
  is_featured: boolean; is_active: boolean; sort_order: number;
};
type ProductDraft = Omit<Product, "category_name" | "item_type" | "rarity" | "sold_count" | "stock_total" | "price_coins" | "sort_order"> & {
  price_coins: string; stock_total: string; sort_order: string; sold_count: number;
};
const toLocalInput = (value: string | null) => value ? new Date(new Date(value).getTime() - new Date().getTimezoneOffset() * 60_000).toISOString().slice(0, 16) : "";
const fromLocalInput = (value: string) => value ? new Date(value).toISOString() : "";

function ProductsPanel() {
  const [products, setProducts] = useState<Product[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [filter, setFilter] = useState<string>("all");
  const [editing, setEditing] = useState<ProductDraft | null>(null);
  const [rarityMax, setRarityMax] = useState({ legendary: 10, epic: 50, rare: 200 });
  const [message, setMessage] = useState("");
  const [uploading, setUploading] = useState(false);

  const load = async () => {
    try {
      const [p, c, s] = await Promise.all([rpc<Product[]>("admin_list_products"), rpc<Category[]>("admin_list_categories"),
        rpc<{ key: string; value: number }[]>("get_public_settings")]);
      setProducts(p); setCategories(c);
      const get = (key: string, fallback: number) => Number(s.find((row) => row.key === key)?.value ?? fallback);
      setRarityMax({ legendary: get("rarity_legendary_max", 10), epic: get("rarity_epic_max", 50), rare: get("rarity_rare_max", 200) });
    } catch (e) { setMessage((e as Error).message); }
  };
  useEffect(() => { void load(); }, []);

  const rarityOf = (stock: string): Rarity => {
    const n = stock.trim() === "" ? null : Number(stock);
    if (n == null || !Number.isFinite(n)) return "common";
    return n <= rarityMax.legendary ? "legendary" : n <= rarityMax.epic ? "epic" : n <= rarityMax.rare ? "rare" : "common";
  };
  const shown = filter === "all" ? products : products.filter((p) => p.category_id === filter);
  const category = useMemo(() => categories.find((c) => c.id === editing?.category_id), [categories, editing?.category_id]);

  const startNew = () => setEditing({
    id: "", category_id: filter !== "all" ? filter : categories[0]?.id ?? "", code: "", name: "", description: "", price_coins: "100",
    stock_total: "", sold_count: 0, image_path: null, accent_color: "#f2c14e", frame_style: "solid", min_tier: null,
    available_from: null, available_until: null, is_featured: false, is_active: true, sort_order: String(shown.length + 1),
  });
  const startEdit = (p: Product) => setEditing({ ...p, price_coins: String(p.price_coins), stock_total: p.stock_total == null ? "" : String(p.stock_total), sort_order: String(p.sort_order) });

  // Compress in the browser (resize + WebP), then save on the server's storage folder.
  const upload = async (file: File) => {
    if (!editing) return;
    if (file.size > 25 * 1024 * 1024) { setMessage("File asli terlalu besar (maks 25 MB)."); return; }
    setUploading(true);
    try {
      const compressed = await compressImage(file, IMAGE_LIMITS[category?.item_type ?? "frame"]);
      const saved = await uploadImage(compressed.blob, "store", editing.code || editing.name || "produk");
      setEditing((current) => current && { ...current, image_path: saved.path });
      setMessage(`Gambar diunggah: ${formatBytes(compressed.originalBytes)} → ${formatBytes(saved.bytes)} (${compressed.width}×${compressed.height}). Jangan lupa simpan produk.`);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Unggah gagal.");
    }
    setUploading(false);
  };

  const save = async (event: FormEvent) => {
    event.preventDefault();
    if (!editing) return;
    const isFrame = category?.item_type === "frame";
    const payload = {
      ...editing,
      price_coins: Number(editing.price_coins), stock_total: editing.stock_total.trim(), sort_order: Number(editing.sort_order || 0),
      accent_color: isFrame ? editing.accent_color ?? "" : "", frame_style: isFrame ? editing.frame_style ?? "solid" : "",
      min_tier: editing.min_tier ?? "", image_path: editing.image_path ?? "",
      available_from: editing.available_from ?? "", available_until: editing.available_until ?? "",
    };
    try { await rpc("admin_save_product", { p: payload }); setEditing(null); setMessage("Produk disimpan."); await load(); }
    catch (e) { setMessage((e as Error).message); }
  };
  const remove = async (p: Product) => {
    if (!confirm(`Hapus ${p.name}? Produk yang sudah terjual hanya dinonaktifkan.`)) return;
    try { const result = await rpc<string>("admin_delete_product", { p_id: p.id }); setMessage(result === "deleted" ? "Produk dihapus." : "Produk sudah terjual, jadi dinonaktifkan."); await load(); }
    catch (e) { setMessage((e as Error).message); }
  };

  return <>
    <div className="admin-toolbar">
      <div className="admin-chips">
        <button type="button" aria-pressed={filter === "all"} onClick={() => setFilter("all")}>Semua</button>
        {categories.map((c) => <button key={c.id} type="button" aria-pressed={filter === c.id} onClick={() => setFilter(c.id)}>{c.name}</button>)}
      </div>
      <button type="button" disabled={!categories.length} onClick={startNew}><PlusIcon size={16} aria-hidden="true" />Produk</button>
    </div>
    {message && <p className="admin-status" role="status">{message}</p>}
    <div className="admin-products">{shown.map((p) => {
      const image = storeImageUrl(p.image_path);
      return <article key={p.id} className={`admin-product rarity-${p.rarity} ${p.is_active ? "" : "is-off"}`}>
        <div className="admin-product-art">{p.item_type === "frame" && p.accent_color
          ? <span className="admin-frame-swatch" style={{ borderColor: p.accent_color, borderStyle: p.frame_style === "double" ? "double" : "solid", boxShadow: p.frame_style === "glow" ? `0 0 14px ${p.accent_color}` : undefined }} />
          : image ? <img src={image} alt="" /> : <span className="admin-muted">Tanpa gambar</span>}</div>
        <div className="admin-product-body">
          <strong>{p.name}</strong>
          <small>{p.category_name} · <code>{p.code}</code></small>
          <small><b>{formatNumber(p.price_coins)}</b> koin · {p.stock_total == null ? `${formatNumber(p.sold_count)} terjual · tanpa batas` : `${formatNumber(p.sold_count)}/${formatNumber(p.stock_total)} terjual`}</small>
          <span className={`admin-rarity rarity-${p.rarity}`}>{RARITY_LABEL[p.rarity]}</span>
          {!p.is_active && <span className="admin-tag is-muted">nonaktif</span>}{p.is_featured && <span className="admin-tag">unggulan</span>}
          {p.min_tier && <span className="admin-tag is-muted">min {p.min_tier}</span>}
        </div>
        <div className="admin-actions"><button type="button" className="secondary" onClick={() => startEdit(p)}>Ubah</button>
          <button type="button" className="secondary admin-icon-btn" aria-label={`Hapus ${p.name}`} onClick={() => void remove(p)}><TrashIcon size={15} aria-hidden="true" /></button></div>
      </article>;
    })}</div>

    {editing && <Modal title={editing.id ? "Ubah produk" : "Produk baru"} onClose={() => setEditing(null)} wide>
      <form className="admin-form" onSubmit={save}>
        <label>Kategori<select required value={editing.category_id} onChange={(e) => setEditing({ ...editing, category_id: e.target.value })}>
          {categories.map((c) => <option key={c.id} value={c.id}>{c.name} ({ITEM_TYPE_LABEL[c.item_type]})</option>)}</select></label>
        <label>Nama<input required minLength={2} maxLength={60} value={editing.name} onChange={(e) => setEditing({ ...editing, name: e.target.value })} /></label>
        <label>Kode<input required pattern="[a-z0-9-]{2,58}" value={editing.code} disabled={Boolean(editing.id && editing.sold_count > 0)}
          onChange={(e) => setEditing({ ...editing, code: e.target.value.toLowerCase() })} placeholder="kartu-endek" />
          <small>{editing.id && editing.sold_count > 0 ? "Tidak bisa diganti setelah terjual." : "Huruf kecil, angka, dan tanda minus."}</small></label>
        <label>Harga (koin)<input required type="number" min={0} step={1} value={editing.price_coins} onChange={(e) => setEditing({ ...editing, price_coins: e.target.value })} /></label>
        <label>Jumlah stok<input type="number" min={Math.max(1, editing.sold_count)} step={1} value={editing.stock_total} onChange={(e) => setEditing({ ...editing, stock_total: e.target.value })} placeholder="Kosong = tanpa batas" />
          <small>Kelangkaan otomatis: <b className={`admin-rarity rarity-${rarityOf(editing.stock_total)}`}>{RARITY_LABEL[rarityOf(editing.stock_total)]}</b>
            {" "}(Legendaris ≤ {rarityMax.legendary}, Epik ≤ {rarityMax.epic}, Langka ≤ {rarityMax.rare})</small></label>
        <label>Urutan<input type="number" value={editing.sort_order} onChange={(e) => setEditing({ ...editing, sort_order: e.target.value })} /></label>
        <label className="is-wide">Deskripsi<textarea maxLength={500} rows={3} value={editing.description} onChange={(e) => setEditing({ ...editing, description: e.target.value })} /></label>

        <div className="is-wide admin-image-field">
          <span>Foto</span>
          <div className="admin-image-row">
            <div className={`admin-image-preview type-${category?.item_type}`}>{storeImageUrl(editing.image_path)
              ? <img src={storeImageUrl(editing.image_path)!} alt="" /> : <span className="admin-muted">Belum ada</span>}</div>
            <div>
              <label className="admin-upload"><UploadSimpleIcon size={16} aria-hidden="true" />{uploading ? "Mengunggah…" : "Unggah gambar"}
                <input type="file" accept="image/png,image/jpeg,image/webp,image/svg+xml" disabled={uploading}
                  onChange={(e) => { const file = e.target.files?.[0]; if (file) void upload(file); e.target.value = ""; }} /></label>
              <small>PNG, JPG, WebP, atau SVG. Otomatis diperkecil ke maks {IMAGE_LIMITS[category?.item_type ?? "frame"].maxWidth}×{IMAGE_LIMITS[category?.item_type ?? "frame"].maxHeight} px dan dikompres ke WebP. {category?.item_type === "card_back" ? "Rasio kartu 1 : 2,16." : category?.item_type === "table" ? "Rasio meja 16 : 10." : "Untuk bingkai, foto hanya pratinjau."}</small>
              <input value={editing.image_path ?? ""} onChange={(e) => setEditing({ ...editing, image_path: e.target.value })} placeholder="atau path, mis. /store/kartu.svg atau /storage/…" />
            </div>
          </div>
        </div>

        {category?.item_type === "frame" && <>
          <label>Warna bingkai<input type="color" value={editing.accent_color ?? "#f2c14e"} onChange={(e) => setEditing({ ...editing, accent_color: e.target.value })} /></label>
          <label>Gaya bingkai<select value={editing.frame_style ?? "solid"} onChange={(e) => setEditing({ ...editing, frame_style: e.target.value })}>
            <option value="solid">Polos</option><option value="double">Ganda</option><option value="glow">Bersinar</option></select></label>
          <div className="admin-frame-live"><span>Pratinjau</span><span className="admin-frame-swatch is-live" style={{ borderColor: editing.accent_color ?? "#f2c14e", borderStyle: editing.frame_style === "double" ? "double" : "solid", boxShadow: editing.frame_style === "glow" ? `0 0 16px ${editing.accent_color}` : undefined }} /></div>
        </>}

        <label>Rank minimal<select value={editing.min_tier ?? ""} onChange={(e) => setEditing({ ...editing, min_tier: e.target.value || null })}>
          <option value="">Semua rank</option>{RANK_TIERS.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select></label>
        <label>Mulai dijual<input type="datetime-local" value={toLocalInput(editing.available_from)} onChange={(e) => setEditing({ ...editing, available_from: fromLocalInput(e.target.value) || null })} /></label>
        <label>Berhenti dijual<input type="datetime-local" value={toLocalInput(editing.available_until)} onChange={(e) => setEditing({ ...editing, available_until: fromLocalInput(e.target.value) || null })} /></label>
        <label className="admin-check"><input type="checkbox" checked={editing.is_active} onChange={(e) => setEditing({ ...editing, is_active: e.target.checked })} />Aktif (tampil di Store)</label>
        <label className="admin-check"><input type="checkbox" checked={editing.is_featured} onChange={(e) => setEditing({ ...editing, is_featured: e.target.checked })} />Unggulan (tampil paling depan)</label>
        <footer><button type="button" className="secondary" onClick={() => setEditing(null)}>Batal</button><button disabled={uploading}>Simpan</button></footer>
      </form>
    </Modal>}
  </>;
}

// ── Bot names ───────────────────────────────────────────────
type Bot = { name: string; is_active: boolean; sort_order: number };
function BotsPanel() {
  const [rows, setRows] = useState<Bot[]>([]);
  const [name, setName] = useState("");
  const [message, setMessage] = useState("");
  const load = () => rpc<Bot[]>("admin_list_bot_names").then(setRows).catch((e: unknown) => setMessage((e as Error).message));
  useEffect(() => { void load(); }, []);
  const save = async (oldName: string | null, next: Bot) => {
    try { await rpc("admin_save_bot_name", { p_old_name: oldName, p_name: next.name, p_active: next.is_active, p_sort: next.sort_order }); await load(); }
    catch (e) { setMessage((e as Error).message); }
  };
  return <>
    <p className="admin-muted">Nama bot pengisi kursi Ceki Kilat. Server memuat ulang setiap menit.</p>
    {message && <p className="admin-status" role="status">{message}</p>}
    <form className="admin-toolbar" onSubmit={(e) => { e.preventDefault(); void save(null, { name, is_active: true, sort_order: rows.length + 1 }).then(() => setName("")); }}>
      <input value={name} onChange={(e) => setName(e.target.value)} minLength={2} maxLength={20} placeholder="Nama bot baru" required />
      <button><PlusIcon size={16} aria-hidden="true" />Tambah</button>
    </form>
    <div className="admin-bots">{rows.map((row) => <div key={row.name} className={`admin-bot ${row.is_active ? "" : "is-off"}`}>
      <input defaultValue={row.name} maxLength={20} onBlur={(e) => { const next = e.target.value.trim(); if (next && next !== row.name) void save(row.name, { ...row, name: next }); }} />
      <label className="admin-check"><input type="checkbox" checked={row.is_active} onChange={(e) => void save(row.name, { ...row, is_active: e.target.checked })} />Aktif</label>
      <button type="button" className="secondary admin-icon-btn" aria-label={`Hapus ${row.name}`}
        onClick={() => void rpc("admin_delete_bot_name", { p_name: row.name }).then(load).catch((e: unknown) => setMessage((e as Error).message))}><TrashIcon size={15} aria-hidden="true" /></button>
    </div>)}</div>
  </>;
}

// ── Card names (game server) ────────────────────────────────
type Catalog = { names: Record<string, string>; revision: number };
function CardsPanel() {
  const [data, setData] = useState<Catalog | null>(null);
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    void serverRequest<Catalog>("dashboard").then((result) => { setData(result); setDraft(result.names); })
      .catch((e: unknown) => setMessage((e as Error).message));
  }, []);
  if (!data) return <p className="admin-muted">{message || "Memuat kartu…"}</p>;
  const changed = CARD_DEFS.filter((c) => (draft[c.id] ?? "").trim() !== data.names[c.id]).length;
  const save = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    try {
      const result = await serverRequest<Catalog>("cards", "PUT", { names: draft, revision: data.revision });
      setData(result); setDraft(result.names); setMessage("Nama kartu tersimpan untuk semua pemain.");
    } catch (e) { setMessage((e as Error).message); }
    setBusy(false);
  };
  return <form onSubmit={save}>
    <p className="admin-muted">Kartu sudah tetap; hanya nama Bali yang bisa diubah.</p>
    <div className="admin-card-names">{CARD_DEFS.map((c) => <label key={c.id}>
      <img src={cardImagePath(c.id)} alt="" width="32" height="69" />
      <span>{c.names.international.primary}
        <input required maxLength={32} pattern=".*\S.*" value={draft[c.id] ?? ""} disabled={busy}
          onChange={(e) => { setDraft({ ...draft, [c.id]: e.target.value }); setMessage(""); }} /></span>
    </label>)}</div>
    <footer className="admin-sticky"><span role="status">{message || `${changed} perubahan`}</span><button disabled={busy || !changed}>Simpan semua</button></footer>
  </form>;
}

function Modal({ title, onClose, wide = false, children }: { title: string; onClose: () => void; wide?: boolean; children: React.ReactNode }) {
  return <div className="admin-drawer-backdrop is-center" role="presentation" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
    <section className={`admin-modal ${wide ? "is-wide" : ""}`} role="dialog" aria-modal="true" aria-label={title}>
      <header><h2>{title}</h2><button type="button" className="admin-close" onClick={onClose} aria-label="Tutup"><XIcon size={18} aria-hidden="true" /></button></header>
      {children}
    </section>
  </div>;
}
