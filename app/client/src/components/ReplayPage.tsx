import { useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import { buildReplayFrames, getWaitingType, type ReplayData, type ReplayFrame } from "@ceki/shared";
import type { LiveGameInfo, LiveGamesResult, LiveWatchResult } from "../hooks/useOnlineGame";
import { CaretLeftIcon, CaretRightIcon, CrownIcon, EyeIcon, FilmStripIcon, LightningIcon, PauseIcon, PlayIcon, SkipBackIcon, UsersThreeIcon } from "@phosphor-icons/react";
import { supabase } from "../lib/supabase";
import { useCardName } from "../lib/cardNames";
import { seatAvatar } from "../lib/avatars";
import { CardView } from "./CardView";
import { PlayerAvatar } from "./PlayerAvatar";
import { RdHeader } from "./redesign/Decor";

type ReplaySummary = {
  id: string; room_name: string; visibility: "public" | "quick"; player_names: string[]; winner_name: string | null;
  result: string | null; started_at: string; ended_at: string; move_count: number;
};
type ReplayDetail = Omit<ReplaySummary, "visibility" | "move_count"> & { data: ReplayData };

function formatWhen(value: string) {
  return new Intl.DateTimeFormat("id-ID", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Asia/Makassar" }).format(new Date(value));
}
function formatDuration(from: string, to: string) {
  const minutes = Math.max(1, Math.round((new Date(to).getTime() - new Date(from).getTime()) / 60_000));
  return `${minutes} mnt`;
}

/** List of finished public and Ceki Kilat games. */
export function ReplayList({ onOpen }: { onOpen: (id: string) => void }) {
  const [items, setItems] = useState<ReplaySummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState("");
  const [refresh, setRefresh] = useState(0);
  useEffect(() => {
    if (!supabase) { setLoading(false); setNotice("Replay perlu koneksi ke server Ceki."); return; }
    let alive = true;
    setLoading(true);
    void supabase.rpc("get_public_replays", { p_limit: 30 }).then(({ data, error }) => {
      if (!alive) return;
      setLoading(false);
      if (error) setNotice(error.code === "PGRST202" || error.code === "42883" ? "Replay publik aktif setelah migrasi 0010_seasons_push_replays.sql diterapkan." : error.message);
      else setItems((data ?? []) as ReplaySummary[]);
    });
    return () => { alive = false; };
  }, [refresh]);

  if (loading) return <div className="rd-empty-card">Memuat replay…</div>;
  return <>
    {notice && <p className="rd-notice" role="status">{notice}</p>}
    {items.length ? <ul className="rd-room-list">
      {items.map((item) => <li key={item.id} className="rd-room-item rd-replay-item">
        <span className="rd-icon-circle">{item.visibility === "quick" ? <LightningIcon size={20} weight="fill" aria-hidden="true" /> : <UsersThreeIcon size={20} aria-hidden="true" />}</span>
        <div className="rd-room-info">
          <strong>{item.room_name}</strong>
          <small>{item.player_names.join(", ")}</small>
          <small>{item.winner_name ? `${item.winner_name} menang ${item.result}` : "Nyapih (seri)"} · {formatWhen(item.ended_at)} · {formatDuration(item.started_at, item.ended_at)}</small>
        </div>
        <div className="rd-room-side">
          <span className="rd-room-count">{item.move_count} langkah</span>
          <button type="button" className="rd-btn rd-btn-primary rd-btn-sm" onClick={() => onOpen(item.id)}><PlayIcon size={14} weight="fill" aria-hidden="true" />Tonton</button>
        </div>
      </li>)}
    </ul> : !notice && <div className="rd-empty-card">
      <FilmStripIcon size={30} aria-hidden="true" />
      <strong>Belum ada replay publik.</strong>
      <span>Pertandingan di meja publik dan Ceki Kilat muncul di sini setelah selesai.</span>
    </div>}
    <button type="button" className="rd-btn rd-btn-outline rd-btn-block" onClick={() => setRefresh((value) => value + 1)}>Muat ulang replay</button>
  </>;
}

function describe(frame: ReplayFrame, names: Map<string, string>, baliName: (id: string) => string) {
  const action = frame.action;
  if (!action) return "Kartu dibagikan. Pemain sedang menyusun kartu.";
  const who = names.get(action.playerId) ?? "Pemain";
  if (action.type === "DRAW") {
    if (frame.state.phase === "ended" && frame.state.winningCard) return `${who} membuka ${baliName(frame.state.winningCard.cardId)} dari deck.`;
    return action.source === "stock" ? `${who} mengambil kartu dari deck.` : `${who} mengambil buangan ${names.get(action.discardPlayerId ?? "") ?? "pemain sebelumnya"}.`;
  }
  if (action.type === "DISCARD") {
    const pile = frame.state.discardPiles[action.playerId] ?? [];
    const card = pile.find((item) => item.instanceId === action.instanceId);
    return `${who} membuang ${card ? baliName(card.cardId) : "kartu"}.`;
  }
  return `${who} menyusun kartu.`;
}

const SPEEDS = [1, 2, 4];

/** Spectator view: every hand face up, step by step. */
export function ReplayViewer({ replayId, onClose }: { replayId: string; onClose: () => void }) {
  const [detail, setDetail] = useState<ReplayDetail | null>(null);
  const [notice, setNotice] = useState("");
  const [index, setIndex] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(1);

  useEffect(() => {
    if (!supabase) { setNotice("Replay perlu koneksi ke server Ceki."); return; }
    let alive = true;
    void supabase.rpc("get_public_replay", { p_id: replayId }).then(({ data, error }) => {
      if (!alive) return;
      const row = (data as ReplayDetail[] | null)?.[0];
      if (error || !row) { setNotice(error?.message ?? "Replay tidak ditemukan atau sudah lebih dari 30 hari."); return; }
      setDetail(row);
      setIndex(0);
      setPlaying(true);
    });
    return () => { alive = false; };
  }, [replayId]);

  const frames = useMemo(() => {
    if (!detail) return [];
    try { return buildReplayFrames(detail.data); } catch { return []; }
  }, [detail]);
  const last = Math.max(0, frames.length - 1);

  useEffect(() => {
    if (!playing || !frames.length) return;
    if (index >= last) { setPlaying(false); return; }
    const timer = window.setTimeout(() => setIndex((value) => Math.min(last, value + 1)), 1100 / speed);
    return () => window.clearTimeout(timer);
  }, [playing, index, last, speed, frames.length]);

  const frame = frames[Math.min(index, last)];
  const header = <RdHeader title={detail?.room_name ?? "Replay"} subtitle={detail ? detail.player_names.join(" · ") : undefined} onBack={onClose} backLabel="Kembali ke daftar replay" />;
  if (!frame) return <main className="rd-page rd-replay">{header}<div className="rd-empty-card">{notice || "Memuat replay…"}</div></main>;

  return <main className="rd-page rd-replay">
    {header}
    <ReplayStage frame={frame} stepLabel={`Langkah ${index} / ${last}`} />
    <section className="rd-replay-controls" aria-label="Kontrol replay">
      <input type="range" min={0} max={last} value={index} onChange={(event) => { setPlaying(false); setIndex(Number(event.target.value)); }} aria-label="Posisi replay" />
      <div className="rd-replay-buttons">
        <button type="button" className="rd-icon-square" onClick={() => { setPlaying(false); setIndex(0); }} aria-label="Ulang dari awal" title="Ulang dari awal"><SkipBackIcon size={18} aria-hidden="true" /></button>
        <button type="button" className="rd-icon-square" onClick={() => { setPlaying(false); setIndex((value) => Math.max(0, value - 1)); }} disabled={index === 0} aria-label="Langkah sebelumnya" title="Langkah sebelumnya"><CaretLeftIcon size={18} aria-hidden="true" /></button>
        <button type="button" className="rd-btn rd-btn-primary" onClick={() => { if (index >= last) setIndex(0); setPlaying((value) => !value); }}>
          {playing ? <><PauseIcon size={18} weight="fill" aria-hidden="true" />Jeda</> : <><PlayIcon size={18} weight="fill" aria-hidden="true" />{index >= last ? "Putar ulang" : "Putar"}</>}
        </button>
        <button type="button" className="rd-icon-square" onClick={() => { setPlaying(false); setIndex((value) => Math.min(last, value + 1)); }} disabled={index >= last} aria-label="Langkah berikutnya" title="Langkah berikutnya"><CaretRightIcon size={18} aria-hidden="true" /></button>
        <button type="button" className="rd-btn rd-btn-outline rd-btn-sm" onClick={() => setSpeed((value) => SPEEDS[(SPEEDS.indexOf(value) + 1) % SPEEDS.length]!)} aria-label={`Kecepatan ${speed} kali`}>{speed}×</button>
      </div>
    </section>
  </main>;
}

/** Table as a spectator sees it: every hand face up, plus what just happened. */
function ReplayStage({ frame, stepLabel, badge }: { frame: ReplayFrame; stepLabel: string; badge?: ReactNode }) {
  const baliName = useCardName();
  const state = frame.state;
  const names = useMemo(() => new Map(state.players.map((player) => [player.id, player.name])), [state.players]);
  const ended = state.phase === "ended";
  const winner = state.players.find((player) => player.id === state.winnerId);
  const actorId = frame.action?.playerId;
  return <>
    <section className="rd-card rd-replay-status" aria-live="polite">
      {badge}
      <span className="rd-replay-step">{stepLabel}</span>
      <strong>{describe(frame, names, baliName)}</strong>
      <small>Sisa deck {state.stock.length} kartu</small>
    </section>
    {ended && <section className="rd-card rd-replay-result">
      <CrownIcon size={24} weight="fill" aria-hidden="true" />
      <div>
        <strong>{winner ? `${winner.name} menang ${state.result}` : "Nyapih · kocokan habis"}</strong>
        {state.winningCard && <small>Kartu penentu: {baliName(state.winningCard.cardId)}</small>}
      </div>
      {state.winningCard && <CardView card={state.winningCard} className="mini reveal" />}
    </section>}
    <ul className="rd-replay-seats">
      {state.players.map((player) => {
        const waiting = !ended ? getWaitingType(player.hand.length === 11 ? player.hand : []) : null;
        const pile = state.discardPiles[player.id] ?? [];
        const turn = !ended && state.currentSeat === player.seat;
        return <li key={player.id} className={`rd-replay-seat ${turn ? "is-turn" : ""} ${player.id === actorId ? "is-actor" : ""} ${player.id === state.winnerId ? "is-winner" : ""}`}>
          <div className="rd-replay-seat-head">
            <PlayerAvatar name={player.name} {...seatAvatar(player)} className="rd-list-avatar" />
            <strong>{player.name}</strong>
            {turn && <span className="rd-pill">Giliran</span>}
            {waiting && <span className="rd-pill is-gold">{waiting.toUpperCase()}</span>}
            {player.id === state.winnerId && <CrownIcon size={16} weight="fill" aria-label="Pemenang" />}
          </div>
          <div className="rd-replay-hand" aria-label={`Kartu ${player.name}`}>
            {player.hand.map((card) => <CardView key={card.instanceId} card={card}
              className={`mini reveal ${state.drawnCard?.instanceId === card.instanceId || state.winningCard?.instanceId === card.instanceId ? "win-card-glow" : ""}`} />)}
          </div>
          {pile.length > 0 && <div className="rd-replay-pile" aria-label={`Buangan ${player.name}`}>
            <small>Buangan</small>
            {pile.slice(-6).map((card) => <CardView key={card.instanceId} card={card} className="mini reveal" />)}
          </div>}
        </li>;
      })}
    </ul>
  </>;
}

/** Live games list: watch public tables and Ceki Kilat with a one-minute delay. */
export function LiveGameList({ connected, listLiveGames, onWatch }: {
  connected: boolean;
  listLiveGames: () => Promise<LiveGamesResult>;
  onWatch: (code: string) => void;
}) {
  const [games, setGames] = useState<LiveGameInfo[]>([]);
  const [offset, setOffset] = useState(0);
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState("");
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!connected) { setLoading(false); setNotice("Menghubungkan ke server…"); return; }
    let alive = true;
    const load = () => void listLiveGames().then((result) => {
      if (!alive) return;
      setLoading(false);
      if (!result.ok) { setNotice(result.error ?? "Daftar permainan tidak dapat dimuat."); return; }
      setNotice("");
      setGames(result.games ?? []);
      if (result.serverNow) setOffset(Date.now() - result.serverNow);
    });
    load();
    const refresh = window.setInterval(load, 15_000);
    const tick = window.setInterval(() => setNow(Date.now()), 1000);
    return () => { alive = false; window.clearInterval(refresh); window.clearInterval(tick); };
  }, [connected, listLiveGames]);

  return <section className="rd-group" aria-label="Permainan berlangsung">
    <h2 className="rd-section-label"><i className="is-online" />Sedang berlangsung <em>tertunda 1 menit</em></h2>
    {loading ? <p className="rd-hint">Mencari permainan…</p> : notice ? <p className="rd-hint">{notice}</p> : games.length ? <ul className="rd-room-list">
      {games.map((game) => {
        const waitMs = game.watchableAt + offset - now;
        return <li key={game.code} className="rd-room-item rd-replay-item">
          <span className="rd-icon-circle">{game.kind === "quick" ? <LightningIcon size={20} weight="fill" aria-hidden="true" /> : <UsersThreeIcon size={20} aria-hidden="true" />}</span>
          <div className="rd-room-info">
            <strong>{game.roomName}</strong>
            <small>{game.playerNames.join(", ")}</small>
          </div>
          <div className="rd-room-side">
            <span className="rd-live-badge"><i />LIVE</span>
            <button type="button" className="rd-btn rd-btn-primary rd-btn-sm" disabled={waitMs > 0} onClick={() => onWatch(game.code)}>
              <EyeIcon size={14} aria-hidden="true" />{waitMs > 0 ? `${Math.ceil(waitMs / 1000)} dtk` : "Tonton"}
            </button>
          </div>
        </li>;
      })}
    </ul> : <p className="rd-hint">Belum ada permainan publik yang sedang berjalan.</p>}
  </section>;
}

const LIVE_POLL_MS = 4000;

/** Follows a game in progress. Moves arrive one minute after they were played. */
export function LiveViewer({ code, connected, watchLiveGame, onClose }: {
  code: string;
  connected: boolean;
  watchLiveGame: (code: string, from: number) => Promise<LiveWatchResult>;
  onClose: () => void;
}) {
  const [data, setData] = useState<ReplayData | null>(null);
  const [meta, setMeta] = useState<{ roomName: string; playerNames: string[] } | null>(null);
  const [finished, setFinished] = useState(false);
  const [notice, setNotice] = useState("");
  const countRef = useRef(0);

  useEffect(() => {
    if (!connected) { setNotice("Menghubungkan ke server…"); return; }
    let alive = true;
    let timer = 0;
    const poll = async () => {
      const result = await watchLiveGame(code, countRef.current);
      if (!alive) return;
      if (!result.ok) {
        setNotice(result.error ?? "Permainan tidak bisa ditonton.");
        if (result.watchableAt) timer = window.setTimeout(() => void poll(), LIVE_POLL_MS);
        return;
      }
      setNotice("");
      if (result.roomName) setMeta({ roomName: result.roomName, playerNames: result.playerNames ?? [] });
      const fresh = result.actions ?? [];
      if (result.initial) {
        countRef.current = fresh.length;
        setData({ initial: result.initial, actions: fresh });
      } else if (fresh.length) {
        countRef.current += fresh.length;
        setData((current) => current ? { ...current, actions: [...current.actions, ...fresh] } : current);
      }
      setFinished(Boolean(result.finished));
      if (!result.finished) timer = window.setTimeout(() => void poll(), LIVE_POLL_MS);
    };
    countRef.current = 0;
    void poll();
    return () => { alive = false; window.clearTimeout(timer); };
  }, [code, connected, watchLiveGame]);

  const frames = useMemo(() => {
    if (!data) return [];
    try { return buildReplayFrames(data); } catch { return []; }
  }, [data]);
  const frame = frames.at(-1);
  const header = <RdHeader title={meta?.roomName ?? "Tonton Langsung"} subtitle={meta?.playerNames.join(" · ")} onBack={onClose} backLabel="Kembali ke daftar" />;
  if (!frame) return <main className="rd-page rd-replay">{header}<div className="rd-empty-card">{notice || "Menyiapkan meja…"}</div></main>;
  return <main className="rd-page rd-replay">
    {header}
    <ReplayStage frame={frame} stepLabel={`Langkah ${frames.length - 1}`}
      badge={finished ? <span className="rd-live-badge is-done">SELESAI</span> : <span className="rd-live-badge"><i />LIVE · tertunda 1 menit</span>} />
    {notice && <p className="rd-notice" role="status">{notice}</p>}
    <p className="rd-hint rd-center">Kartu semua pemain terlihat, tetapi setiap langkah baru muncul 1 menit setelah dimainkan agar tidak membantu pemain di meja.</p>
  </main>;
}
