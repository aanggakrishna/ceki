import { useEffect, useState, type FormEvent } from "react";
import { MagnifyingGlassIcon, XIcon } from "@phosphor-icons/react";
import { rankOf } from "@ceki/shared";
import { PlayerAvatar } from "../components/PlayerAvatar";
import { RankBadge } from "../components/RankBadge";
import { formatDate, formatNumber, rpc } from "./api";

type UserRow = {
  user_id: string; display_name: string | null; player_code: string | null; email: string | null; is_guest: boolean; is_admin: boolean;
  avatar_style: string | null; avatar_seed: string | null; frame_code: string | null; rank_rp: number | null; coins: number;
  matches: number; wins: number; last_played: string | null; created_at: string; last_sign_in_at: string | null; total_count: number;
};
type Detail = {
  stats: { matches: number; wins: number; losses: number; draws: number; ngandang: number; ngambah: number; ranked: number };
  season: { rp: number; peak_rp: number; matches: number; wins: number } | null;
  streak: { current: number; best: number; last_claim_day: string | null } | null;
  recent_matches: { played_at: string; outcome: string; room_code: string | null; opponents: string[]; ranked: boolean }[];
  coin_ledger: { created_at: string; delta: number; balance_after: number; reason: string; ref: string | null }[];
  items: string[];
  seasons: { name: string; final_rp: number; peak_tier: string; global_place: number }[];
};
const PAGE = 50;
const KINDS = [{ id: "all", label: "Semua" }, { id: "google", label: "Akun Google" }, { id: "guest", label: "Tamu" }] as const;
const REASON: Record<string, string> = { checkin: "Check-in", challenge: "Tantangan", season_reward: "Hadiah musim", migration: "Migrasi poin", purchase: "Beli koin", refund: "Refund", spend: "Belanja store", admin: "Admin" };

export function UsersTab() {
  const [rows, setRows] = useState<UserRow[]>([]);
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState("");
  const [kind, setKind] = useState<(typeof KINDS)[number]["id"]>("google");
  const [page, setPage] = useState(0);
  const [loading, setLoading] = useState(true);
  const [message, setMessage] = useState("");
  const [selected, setSelected] = useState<UserRow | null>(null);

  const load = async () => {
    setLoading(true);
    try {
      setRows(await rpc<UserRow[]>("admin_list_users", { p_search: query || null, p_kind: kind, p_limit: PAGE, p_offset: page * PAGE }));
      setMessage("");
    } catch (error) { setMessage(error instanceof Error ? error.message : "Gagal memuat pengguna."); }
    setLoading(false);
  };
  useEffect(() => { void load(); }, [query, kind, page]);
  useEffect(() => {
    const timer = window.setTimeout(() => { setPage(0); setQuery(search.trim()); }, 300);
    return () => window.clearTimeout(timer);
  }, [search]);

  const total = Number(rows[0]?.total_count ?? 0);
  return <section className="admin-section">
    <header className="admin-section-head"><h1>Pengguna</h1><span className="admin-muted">{formatNumber(total)} akun</span></header>
    <div className="admin-toolbar">
      <label className="admin-search"><MagnifyingGlassIcon size={17} aria-hidden="true" />
        <input type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Cari nama, kode CEKI, atau email" />
      </label>
      <div className="admin-chips">{KINDS.map((item) => <button key={item.id} type="button" aria-pressed={kind === item.id}
        onClick={() => { setKind(item.id); setPage(0); }}>{item.label}</button>)}</div>
    </div>
    {message && <p className="admin-error" role="status">{message}</p>}
    <div className="admin-table-wrap">
      <table className="admin-table">
        <thead><tr><th>Pemain</th><th>Rank</th><th>Main / Menang</th><th>Koin</th><th>Terakhir main</th><th>Daftar</th></tr></thead>
        <tbody>
          {loading ? <tr><td colSpan={6}>Memuat…</td></tr> : rows.length === 0 ? <tr><td colSpan={6}>Tidak ada pengguna.</td></tr>
            : rows.map((row) => <tr key={row.user_id} onClick={() => setSelected(row)} className="is-clickable">
              <td><div className="admin-person">
                <PlayerAvatar name={row.display_name || "Pemain"} avatar_style={row.avatar_style} avatar_seed={row.avatar_seed} frame={row.frame_code} rank_rp={row.rank_rp} className="admin-avatar" />
                <span><strong>{row.display_name || "Pemain"}{row.is_admin && <em className="admin-tag">admin</em>}{row.is_guest && <em className="admin-tag is-muted">tamu</em>}</strong>
                  <small>{row.player_code ?? "—"}{row.email ? ` · ${row.email}` : ""}</small></span>
              </div></td>
              <td>{row.rank_rp != null ? <RankBadge rp={row.rank_rp} compact /> : "—"}<small className="admin-sub">{row.rank_rp != null ? `${formatNumber(row.rank_rp)} RP` : ""}</small></td>
              <td>{formatNumber(row.matches)} / {formatNumber(row.wins)}</td>
              <td>{formatNumber(row.coins)}</td>
              <td>{formatDate(row.last_played)}</td>
              <td>{formatDate(row.created_at, false)}</td>
            </tr>)}
        </tbody>
      </table>
    </div>
    <footer className="admin-pager">
      <button type="button" className="secondary" disabled={page === 0 || loading} onClick={() => setPage((p) => p - 1)}>Sebelumnya</button>
      <span>Halaman {page + 1} dari {Math.max(1, Math.ceil(total / PAGE))}</span>
      <button type="button" className="secondary" disabled={(page + 1) * PAGE >= total || loading} onClick={() => setPage((p) => p + 1)}>Berikutnya</button>
    </footer>
    {selected && <UserDetail user={selected} onClose={() => setSelected(null)} onChanged={() => void load()} />}
  </section>;
}

function UserDetail({ user, onClose, onChanged }: { user: UserRow; onClose: () => void; onChanged: () => void }) {
  const [detail, setDetail] = useState<Detail | null>(null);
  const [message, setMessage] = useState("");
  const [amount, setAmount] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const load = async () => {
    try { setDetail(await rpc<Detail>("admin_user_detail", { p_user: user.user_id })); }
    catch (error) { setMessage(error instanceof Error ? error.message : "Detail gagal dimuat."); }
  };
  useEffect(() => { void load(); }, [user.user_id]);

  const adjust = async (event: FormEvent) => {
    event.preventDefault();
    const delta = Number(amount);
    if (!Number.isInteger(delta) || delta === 0) { setMessage("Isi jumlah koin, boleh negatif untuk mengurangi."); return; }
    setBusy(true);
    try {
      const balance = await rpc<number>("admin_adjust_coins", { p_user: user.user_id, p_delta: delta, p_note: note });
      setMessage(`Koin diperbarui. Saldo sekarang ${formatNumber(balance)}.`);
      setAmount(""); setNote("");
      onChanged(); await load();
    } catch (error) { setMessage(error instanceof Error ? error.message : "Gagal mengubah koin."); }
    setBusy(false);
  };

  const s = detail?.stats;
  return <div className="admin-drawer-backdrop" role="presentation" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
    <aside className="admin-drawer" role="dialog" aria-modal="true" aria-label={`Detail ${user.display_name ?? "pemain"}`}>
      <button type="button" className="admin-close" onClick={onClose} aria-label="Tutup"><XIcon size={18} aria-hidden="true" /></button>
      <div className="admin-person is-large">
        <PlayerAvatar name={user.display_name || "Pemain"} avatar_style={user.avatar_style} avatar_seed={user.avatar_seed} frame={user.frame_code} rank_rp={user.rank_rp} className="admin-avatar" />
        <span><strong>{user.display_name || "Pemain"} <RankBadge rp={user.rank_rp} /></strong>
          <small>{user.player_code} · {user.is_guest ? "Tamu" : user.email}</small>
          <small>Daftar {formatDate(user.created_at)} · login terakhir {formatDate(user.last_sign_in_at)}</small></span>
      </div>
      {message && <p className="admin-error" role="status">{message}</p>}
      {!detail ? <p>Memuat…</p> : <>
        <div className="admin-metrics is-compact">
          {([["Main", s?.matches], ["Menang", s?.wins], ["Kalah", s?.losses], ["Nyapih", s?.draws], ["Ngandang", s?.ngandang], ["Ber-rank", s?.ranked],
            ["Koin", user.coins], ["Streak", detail.streak?.current], ["Streak terbaik", detail.streak?.best]] as [string, number | undefined][])
            .map(([label, value]) => <article key={label}><span>{label}</span><strong>{formatNumber(value)}</strong></article>)}
        </div>
        {detail.season && <p className="admin-muted">Musim ini: {rankOf(detail.season.rp).label}, {formatNumber(detail.season.rp)} RP (tertinggi {formatNumber(detail.season.peak_rp)}), {detail.season.matches} main, {detail.season.wins} menang.</p>}

        {!user.is_guest && <form className="admin-card admin-inline-form" onSubmit={adjust}>
          <h2>Ubah koin</h2>
          <label>Jumlah<input type="number" step={1} value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="mis. 100 atau -50" /></label>
          <label>Alasan<input value={note} maxLength={80} onChange={(e) => setNote(e.target.value)} placeholder="mis. kompensasi gangguan server" required /></label>
          <button disabled={busy}>Simpan</button>
        </form>}

        <h2>Pertandingan terakhir</h2>
        {detail.recent_matches.length === 0 ? <p className="admin-muted">Belum ada.</p> : <ul className="admin-list-plain">
          {detail.recent_matches.map((m, i) => <li key={i}><b>{m.outcome}</b>{m.ranked ? " · ranked" : ""} · vs {m.opponents.join(", ") || "—"}<small>{formatDate(m.played_at)}</small></li>)}
        </ul>}
        <h2>Riwayat koin</h2>
        {detail.coin_ledger.length === 0 ? <p className="admin-muted">Belum ada.</p> : <ul className="admin-list-plain">
          {detail.coin_ledger.map((c, i) => <li key={i}><b className={c.delta > 0 ? "is-up" : "is-down"}>{c.delta > 0 ? "+" : ""}{formatNumber(c.delta)}</b> {REASON[c.reason] ?? c.reason}
            {c.reason === "admin" && c.ref ? ` · ${c.ref.split(" · ")[0]}` : ""}<small>saldo {formatNumber(c.balance_after)} · {formatDate(c.created_at)}</small></li>)}
        </ul>}
        <h2>Item</h2>
        <p className="admin-muted">{detail.items.length ? detail.items.join(", ") : "Belum punya item."}</p>
        {detail.seasons.length > 0 && <><h2>Musim selesai</h2><ul className="admin-list-plain">
          {detail.seasons.map((x) => <li key={x.name}><b>{x.name}</b> · #{x.global_place} · tertinggi {x.peak_tier}<small>{formatNumber(x.final_rp)} RP akhir</small></li>)}
        </ul></>}
      </>}
    </aside>
  </div>;
}
