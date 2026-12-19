import { useEffect, useState } from "react";
import { CalendarCheckIcon, CheckIcon, FrameCornersIcon, TrophyIcon } from "@phosphor-icons/react";
import { RANK_TIERS, rankOf, softResetRp } from "@ceki/shared";
import { supabase } from "../lib/supabase";
import { formatBaliDate, lastDayOf, timeLeftLabel } from "../lib/season";
import { frameLabel, tierName } from "../lib/frames";
import { PlayerAvatar } from "./PlayerAvatar";
import { RankBadge } from "./RankBadge";
import { usePublicSettings } from "../lib/publicSettings";

export type MyRank = {
  season_id: number | null; season_name: string; starts_at: string; ends_at: string;
  rp: number; peak_rp: number; matches: number; wins: number; losses: number; draws: number;
  place: number | null; eligible: boolean;
};
export type FrameRow = { frame_code: string; season_id: number | null; season_name: string | null; acquired_at: string | null; equipped: boolean };
type SeasonResult = {
  season_id: number; season_name: string; starts_at: string; ends_at: string;
  final_rp: number; peak_rp: number; final_tier: string; peak_tier: string; global_place: number;
  region: string | null; region_place: number | null; matches: number; wins: number;
  ngandang: number; ngambah: number; coins_awarded: number; frame_codes: string[];
};

export function toMyRank(row: MyRank): MyRank {
  return {
    ...row,
    rp: Number(row.rp), peak_rp: Number(row.peak_rp), matches: Number(row.matches), wins: Number(row.wins),
    losses: Number(row.losses), draws: Number(row.draws), place: row.place == null ? null : Number(row.place),
  };
}

/** Profil → Musim: current rank, rules, avatar frames and the archive of past seasons. */
export function SeasonPanel({ rank, frames, avatar, name, onFrameChange, onNotice }: {
  rank: MyRank | null;
  frames: FrameRow[];
  avatar: { style: string; seed: string };
  name: string;
  onFrameChange: (code: string) => Promise<void>;
  onNotice: (message: string) => void;
}) {
  const [history, setHistory] = useState<SeasonResult[] | null>(null);
  const rules = usePublicSettings();
  const [saving, setSaving] = useState<string | null>(null);

  useEffect(() => {
    if (!supabase) { setHistory([]); return; }
    let alive = true;
    void supabase.rpc("get_my_season_history").then(({ data, error }) => {
      if (!alive) return;
      if (error) {
        setHistory([]);
        onNotice(error.code === "PGRST202" || error.code === "42883"
          ? "Riwayat musim tersedia setelah migrasi 0011_ranked_seasons.sql diterapkan."
          : error.message);
        return;
      }
      setHistory(((data ?? []) as SeasonResult[]).map((row) => ({ ...row, final_rp: Number(row.final_rp), peak_rp: Number(row.peak_rp) })));
    });
    return () => { alive = false; };
  }, []);

  const info = rankOf(rank?.rp ?? 0);
  const ends = rank ? new Date(rank.ends_at) : null;
  const choose = async (code: string) => {
    setSaving(code);
    await onFrameChange(code);
    setSaving(null);
  };

  return <>
    <section className="rd-card rank-card" aria-label="Rank musim ini">
      {rank ? <>
        <div className="rank-card-top">
          <div>
            <span className="rd-label">{rank.season_name}</span>
            <RankBadge rp={rank.eligible ? rank.rp : null} place={rank.place} className="is-large" />
            {!rank.eligible && <strong>Belum ada rank</strong>}
          </div>
          <div className="rank-card-rp"><strong>{rank.rp.toLocaleString("id-ID")}</strong><span>RP</span></div>
        </div>
        {rank.eligible && <>
          <span className="rd-progress" aria-label={`Kemajuan ${Math.round(info.progress * 100)} persen`}><i style={{ width: `${Math.round(info.progress * 100)}%` }} /></span>
          <p className="rd-hint">
            {info.nextAt != null ? `${(info.nextAt - info.rp).toLocaleString("id-ID")} RP lagi ke ${rankOf(info.nextAt).label}.` : "Kamu di puncak musim ini."}
            {rank.place ? ` Peringkat #${rank.place}.` : ""} Rekor musim ini {rankOf(rank.peak_rp).label}.
          </p>
          <div className="rd-mini-stats">
            <span>Main <strong>{rank.matches}</strong></span>
            <span>Menang <strong>{rank.wins}</strong></span>
            <span>Kalah <strong>{rank.losses}</strong></span>
          </div>
        </>}
        {!rank.eligible && <p className="rd-hint">Masuk dengan akun Google agar pertandingan online dihitung untuk Poin Rank.</p>}
        {ends && <p className="rd-hint"><CalendarCheckIcon size={15} aria-hidden="true" /> Musim berakhir {formatBaliDate(lastDayOf(ends))} ({timeLeftLabel(ends)}). Musim depan kamu mulai dari {rankOf(softResetRp(rank.rp)).label}.</p>}
      </> : <p className="rd-hint">Rank musim belum tersedia.</p>}
    </section>

    <details className="rd-card rank-rules">
      <summary>Cara menghitung Poin Rank</summary>
      <ul>
        <li>Menang Ngambah: +{rules.rp_win_per_opponent} RP per lawan manusia. Ngandang: +{rules.rp_ngandang_per_opponent} RP per lawan.</li>
        {rules.rp_first_win_multiplier > 1 && <li>Menang pertama setiap hari: RP dikali {rules.rp_first_win_multiplier}.</li>}
        <li>Nyapih (seri): +{rules.rp_draw} RP.</li>
        <li>Kalah: −{rules.rp_loss} RP. Di bawah {rankOf(rules.rp_loss_protected_below).label} kalah tidak mengurangi RP. Sempat Mecari: +{rules.rp_mecari_bonus}, Nyaga: +{rules.rp_nyaga_bonus}.</li>
        <li>Keluar atau terputus lebih dari {Math.round(rules.leave_penalty_after_sec / 60)} menit selama pertandingan: −{rules.rp_leave_penalty} RP. Putus sinyal sebentar tidak dihitung.</li>
        <li>Lawan bot dan akun tamu tidak dihitung. Lebih dari {rules.rp_repeat_limit}× melawan kelompok yang sama dalam sehari: RP dibagi dua.</li>
        <li>Akhir musim: hasil disimpan, hadiah koin dan bingkai diberikan menurut rank tertinggi, lalu RP turun ke separuh.</li>
      </ul>
      <div className="rank-tier-list">{RANK_TIERS.map((tier) => <span key={tier.id}><RankBadge rp={tier.floor} /><small>{tier.floor.toLocaleString("id-ID")}+ RP · {tier.meaning}</small></span>)}</div>
    </details>

    <h2 className="rd-section-label"><FrameCornersIcon size={16} aria-hidden="true" />Bingkai avatar <em>{frames.length} pilihan</em></h2>
    <div className="frame-grid">{frames.map((frame) => <button key={frame.frame_code} type="button"
      className={`frame-choice ${frame.equipped ? "is-active" : ""}`} disabled={saving !== null || !rank?.eligible}
      onClick={() => void choose(frame.frame_code)} aria-pressed={frame.equipped}>
      <PlayerAvatar name={name} avatar_style={avatar.style} avatar_seed={avatar.seed} frame={frame.frame_code} rank_rp={rank?.rp ?? 0} className="frame-choice-avatar" />
      <strong>{frameLabel(frame.frame_code)}</strong>
      <small>{frame.season_name ?? (frame.frame_code === "rank" ? "Berubah sesuai rank" : frame.frame_code.startsWith("shop-") ? "Dari Store" : "Polos")}</small>
      {frame.equipped && <CheckIcon className="frame-choice-check" size={16} weight="bold" aria-label="Dipakai" />}
    </button>)}</div>
    <p className="rd-hint">Bingkai musim didapat dari hadiah akhir musim dan tetap jadi milikmu.</p>

    <h2 className="rd-section-label"><TrophyIcon size={16} aria-hidden="true" />Riwayat musim</h2>
    {history == null ? <div className="rd-empty-card">Memuat riwayat musim…</div> : history.length === 0
      ? <div className="rd-empty-card"><TrophyIcon size={28} aria-hidden="true" /><strong>Belum ada musim yang selesai.</strong><span>Hasil akhir setiap musim akan tersimpan di sini.</span></div>
      : <div className="rd-list">{history.map((season) => <article key={season.season_id} className="rd-list-item season-history-item">
        <div className="rd-list-text">
          <strong>{season.season_name}</strong>
          <small>Akhir {rankOf(season.final_rp).label} · tertinggi {tierName(season.peak_tier)} · #{season.global_place}{season.region && season.region_place ? ` · #${season.region_place} ${season.region}` : ""}</small>
          <small>{season.matches} main · {season.wins} menang · +{season.coins_awarded} koin{season.frame_codes.length ? ` · bingkai ${season.frame_codes.map(frameLabel).join(", ")}` : ""}</small>
        </div>
        <RankBadge rp={season.peak_rp} />
      </article>)}</div>}
  </>;
}
