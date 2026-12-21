import { useEffect, useState } from "react";
import { RobotIcon, WifiSlashIcon, XIcon } from "@phosphor-icons/react";
import { rankOf, type PublicGameState } from "@ceki/shared";
import { supabase } from "../lib/supabase";
import { seatAvatar } from "../lib/avatars";
import { PlayerAvatar } from "./PlayerAvatar";
import { TIER_ICON } from "./RankBadge";

type SeatPlayer = PublicGameState["players"][number];
type Stats = {
  player_code: string; matches: number; wins: number; losses: number; draws: number;
  ngandang: number; ngambah: number; rank_rp: number | null;
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Player card opened from a seat during a game: rank, season RP and online stats. */
export function GamePlayerModal({ player, isSelf, isWinner, onClose }: {
  player: SeatPlayer; isSelf: boolean; isWinner: boolean; onClose: () => void;
}) {
  const hasProfile = player.kind !== "bot" && UUID.test(player.id) && supabase != null;
  const [stats, setStats] = useState<Stats | null>(null);
  const [loading, setLoading] = useState(hasProfile);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    setStats(null);
    setNotice(null);
    if (!hasProfile || !supabase) { setLoading(false); return; }
    let alive = true;
    setLoading(true);
    void supabase.rpc("get_public_player_stats", { p_player_id: player.id }).then(({ data, error }) => {
      if (!alive) return;
      if (error) setNotice("Statistik belum bisa dimuat.");
      const row = (data as Stats[] | null)?.[0] ?? null;
      setStats(row ? { ...row, matches: Number(row.matches), wins: Number(row.wins), losses: Number(row.losses), draws: Number(row.draws), ngandang: Number(row.ngandang), ngambah: Number(row.ngambah) } : null);
      setLoading(false);
    });
    return () => { alive = false; };
  }, [player.id, hasProfile]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const rp = stats?.rank_rp ?? player.rankRp ?? null;
  const rank = rp == null ? null : rankOf(rp);
  const Icon = rank ? TIER_ICON[rank.tier] : null;
  const winRate = stats && stats.matches > 0 ? Math.round((stats.wins / stats.matches) * 100) : null;
  const status = player.kind === "bot" ? "Bot" : player.connected === false ? "Terputus" : "Di meja";

  return <div className="community-modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.currentTarget === event.target) onClose(); }}>
    <section className="community-player-modal game-player-modal" role="dialog" aria-modal="true" aria-labelledby="game-player-name">
      <button className="community-modal-close" type="button" onClick={onClose} aria-label="Tutup" title="Tutup" data-tooltip="Tutup"><XIcon size={20} aria-hidden="true" /></button>
      <div className="game-player-head">
        <PlayerAvatar name={player.name} {...seatAvatar(player)} className="game-player-avatar" />
        <div>
          <h2 id="game-player-name">{player.name}{isSelf ? " (Anda)" : ""}</h2>
          <small>
            {player.kind === "bot" && <RobotIcon size={14} weight="duotone" aria-hidden="true" />}
            {player.connected === false && player.kind !== "bot" && <WifiSlashIcon size={14} aria-hidden="true" />}
            {status} · Kursi {player.seat + 1}{stats?.player_code ? ` · ${stats.player_code}` : ""}
          </small>
        </div>
      </div>

      {rank && Icon ? <div className={`game-player-rank tier-${rank.tier}`}>
        <span className="game-player-rank-icon"><Icon size={30} weight="fill" aria-hidden="true" /></span>
        <div>
          <span>Rank musim ini</span>
          <strong>{rank.label}</strong>
          <small>{rank.rp.toLocaleString("id-ID")} RP{rank.nextAt != null ? ` · ${(rank.nextAt - rank.rp).toLocaleString("id-ID")} RP lagi naik` : " · puncak musim"}</small>
          <i className="game-player-rank-bar" aria-hidden="true"><b style={{ width: `${Math.round(rank.progress * 100)}%` }} /></i>
        </div>
      </div> : <p className="game-player-note">{player.kind === "bot" ? "Bot latihan tidak punya rank." : "Pemain ini belum punya rank. Rank hanya untuk akun yang masuk dan bermain online."}</p>}

      <div className="community-player-stats">
        <article><span>Kartu di tangan</span><strong>{player.handCount}</strong></article>
        <article><span>Status meja</span><strong>{isWinner ? "Menang" : player.waitingType ? player.waitingType.toUpperCase() : "Main"}</strong></article>
      </div>

      {hasProfile && <>
        <h3 className="game-player-subtitle">Statistik online</h3>
        {loading ? <p className="game-player-note">Memuat statistik…</p> : stats ? <div className="community-player-stats">
          <article><span>Pertandingan</span><strong>{stats.matches}</strong></article>
          <article><span>Menang</span><strong>{stats.wins}</strong></article>
          <article><span>Kalah</span><strong>{stats.losses}</strong></article>
          <article><span>Nyapih</span><strong>{stats.draws}</strong></article>
          <article><span>Ngandang</span><strong>{stats.ngandang}</strong></article>
          <article><span>Ngambah</span><strong>{stats.ngambah}</strong></article>
          <article><span>Rasio menang</span><strong>{winRate == null ? "–" : `${winRate}%`}</strong></article>
        </div> : <p className="game-player-note">{notice ?? "Pemain tamu belum punya statistik."}</p>}
      </>}
    </section>
  </div>;
}
