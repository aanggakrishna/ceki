import { useEffect, useState } from "react";
import { PlayerAvatar } from "../components/PlayerAvatar";
import { RankBadge } from "../components/RankBadge";
import { formatDate, formatNumber, rpc } from "./api";

type Season = { id: number; name: string; starts_at: string; ends_at: string; status: "active" | "closed"; players: number; ranked_matches: number };
type TopRow = { place: number; user_id: string; display_name: string | null; player_code: string | null; avatar_style: string | null; avatar_seed: string | null; rp: number; peak_rp: number; matches: number; wins: number };

export function SeasonsTab() {
  const [seasons, setSeasons] = useState<Season[]>([]);
  const [selected, setSelected] = useState<number | null>(null);
  const [top, setTop] = useState<TopRow[]>([]);
  const [message, setMessage] = useState("");
  useEffect(() => {
    void rpc<Season[]>("admin_list_seasons").then((rows) => { setSeasons(rows); setSelected(rows[0]?.id ?? null); })
      .catch((error: unknown) => setMessage(error instanceof Error ? error.message : "Musim gagal dimuat."));
  }, []);
  useEffect(() => {
    if (selected == null) return;
    void rpc<TopRow[]>("admin_season_top", { p_season_id: selected, p_limit: 20 }).then(setTop)
      .catch((error: unknown) => setMessage(error instanceof Error ? error.message : "Peringkat gagal dimuat."));
  }, [selected]);

  return <section className="admin-section">
    <header className="admin-section-head"><h1>Musim</h1></header>
    {message && <p className="admin-error" role="status">{message}</p>}
    <div className="admin-split">
      <nav className="admin-side" aria-label="Daftar musim">
        {seasons.map((s) => <button key={s.id} type="button" aria-pressed={s.id === selected} onClick={() => setSelected(s.id)}>
          <span>{s.name}</span><small>{s.status === "active" ? "aktif" : "selesai"}</small>
        </button>)}
      </nav>
      <div>
        {seasons.filter((s) => s.id === selected).map((s) => <div key={s.id} className="admin-metrics is-compact">
          <article><span>Periode</span><strong className="is-small">{formatDate(s.starts_at, false)} – {formatDate(new Date(new Date(s.ends_at).getTime() - 1).toISOString(), false)}</strong></article>
          <article><span>Pemain ber-rank</span><strong>{formatNumber(s.players)}</strong></article>
          <article><span>Pertandingan ber-rank</span><strong>{formatNumber(s.ranked_matches)}</strong></article>
        </div>)}
        <h2>20 teratas</h2>
        {top.length === 0 ? <p className="admin-muted">Belum ada pemain ber-rank.</p> : <div className="admin-table-wrap"><table className="admin-table">
          <thead><tr><th>#</th><th>Pemain</th><th>Rank</th><th>RP</th><th>Tertinggi</th><th>Main / Menang</th></tr></thead>
          <tbody>{top.map((row) => <tr key={row.user_id}>
            <td>{row.place}</td>
            <td><div className="admin-person"><PlayerAvatar name={row.display_name || "Pemain"} avatar_style={row.avatar_style} avatar_seed={row.avatar_seed} frame="rank" rank_rp={row.rp} className="admin-avatar" />
              <span><strong>{row.display_name || "Pemain"}</strong><small>{row.player_code}</small></span></div></td>
            <td><RankBadge rp={row.rp} place={row.place} compact /></td>
            <td>{formatNumber(row.rp)}</td><td>{formatNumber(row.peak_rp)}</td><td>{row.matches} / {row.wins}</td>
          </tr>)}</tbody>
        </table></div>}
      </div>
    </div>
  </section>;
}
