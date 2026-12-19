import { useEffect, useState } from "react";
import { ArrowClockwiseIcon } from "@phosphor-icons/react";
import { RANK_TIERS } from "@ceki/shared";
import { RankBadge } from "../components/RankBadge";
import { formatNumber, rpc, serverRequest } from "./api";

type Stats = {
  users_total: number; users_google: number; users_guest: number; users_new_7d: number;
  players_today: number; matches_today: number; matches_7d: number;
  season_name: string | null; season_players: number; coins_in_wallets: number;
  store_purchases: number; store_coins_spent: number; tiers: Record<string, number>;
};
type ServerTotals = { totals: Record<string, number> };

export function DashboardTab() {
  const [stats, setStats] = useState<Stats | null>(null);
  const [server, setServer] = useState<Record<string, number> | null>(null);
  const [message, setMessage] = useState("");
  const load = async () => {
    setMessage("");
    const [db, live] = await Promise.allSettled([rpc<Stats>("admin_dashboard_stats"), serverRequest<ServerTotals>("dashboard")]);
    if (db.status === "fulfilled") setStats(db.value); else setMessage(db.reason instanceof Error ? db.reason.message : "Statistik gagal dimuat.");
    if (live.status === "fulfilled") setServer(live.value.totals);
  };
  useEffect(() => { void load(); }, []);

  const tierTotal = stats ? Object.values(stats.tiers).reduce((sum, n) => sum + Number(n), 0) : 0;
  const cards: [string, number | undefined, string?][] = stats ? [
    ["Akun Google", stats.users_google, `${formatNumber(stats.users_new_7d)} baru 7 hari`],
    ["Akun tamu", stats.users_guest],
    ["Main hari ini", stats.players_today, "pemain"],
    ["Pertandingan hari ini", stats.matches_today, `${formatNumber(stats.matches_7d)} dalam 7 hari`],
    ["Pemain ber-rank musim ini", stats.season_players, stats.season_name ?? undefined],
    ["Koin di dompet pemain", stats.coins_in_wallets],
    ["Pembelian store", stats.store_purchases, `${formatNumber(stats.store_coins_spent)} koin terpakai`],
  ] : [];

  return <section className="admin-section">
    <header className="admin-section-head">
      <h1>Dashboard</h1>
      <button type="button" className="secondary" onClick={() => void load()}><ArrowClockwiseIcon size={16} aria-hidden="true" />Perbarui</button>
    </header>
    {message && <p className="admin-error" role="status">{message}</p>}
    <div className="admin-metrics">{cards.map(([label, value, hint]) => <article key={label}>
      <span>{label}</span><strong>{formatNumber(value)}</strong>{hint && <small>{hint}</small>}
    </article>)}</div>

    {stats && <article className="admin-card">
      <h2>Sebaran tier {stats.season_name ? `· ${stats.season_name}` : ""}</h2>
      {tierTotal === 0 ? <p>Belum ada pertandingan ber-rank musim ini.</p> : <div className="admin-tier-bars">
        {RANK_TIERS.map((tier) => {
          const n = Number(stats.tiers[tier.id] ?? 0);
          return <div key={tier.id}>
            <RankBadge rp={tier.floor} compact />
            <span className="admin-bar"><i style={{ width: `${tierTotal ? (n / tierTotal) * 100 : 0}%` }} /></span>
            <b>{formatNumber(n)}</b>
          </div>;
        })}
      </div>}
    </article>}

    {server && <article className="admin-card">
      <h2>Aktivitas server</h2>
      <div className="admin-metrics is-compact">
        {([["Meja sedang bermain", server.active], ["Meja online dibuat", server.rooms], ["Main online dimulai", server.online],
          ["Latihan lawan bot", server.offline], ["Ronde online selesai", server.finished], ["Perangkat unik", server.unique]] as [string, number][])
          .map(([label, value]) => <article key={label}><span>{label}</span><strong>{formatNumber(value)}</strong></article>)}
      </div>
    </article>}
  </section>;
}
