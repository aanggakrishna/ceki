import { useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import { buildReplayFrames, getWaitingType, toPrivateView, toPublicState, type ReplayData, type ReplayFrame } from "@ceki/shared";
import type { LiveGameInfo, LiveGamesResult, LiveWatchResult } from "../hooks/useOnlineGame";
import { CaretLeftIcon, CaretRightIcon, CrownIcon, EyeIcon, FilmStripIcon, LightningIcon, PauseIcon, PlayIcon, SkipBackIcon, UsersThreeIcon } from "@phosphor-icons/react";
import { supabase } from "../lib/supabase";
import { useCardName } from "../lib/cardNames";
import { seatAvatar } from "../lib/avatars";
import { GameTable } from "./GameTable";
import { PlayerAvatar } from "./PlayerAvatar";
import { RdBackdrop, RdHeader } from "./redesign/Decor";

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
const noop = () => undefined;

/** Loading and error screen in the app theme, before the table is ready. */
function ViewerMessage({ title, message, onClose }: { title: string; message: string; onClose: () => void }) {
  return <div className="rd-scope">
    <RdBackdrop />
    <main className="rd-page rd-replay">
      <RdHeader title={title} onBack={onClose} backLabel="Kembali ke daftar tontonan" />
      <div className="rd-empty-card">{message}</div>
    </main>
  </div>;
}

/**
 * Horizontal list of everyone at the table. Tapping a player switches the
 * view to their seat: their hand at the bottom, the others face down.
 */
function SpectatorBar({ frame, povId, onPick, badge, controls }: {
  frame: ReplayFrame;
  povId: string;
  onPick: (id: string) => void;
  badge: ReactNode;
  controls?: ReactNode;
}) {
  const baliName = useCardName();
  const state = frame.state;
  const ended = state.phase === "ended";
  const names = useMemo(() => new Map(state.players.map((player) => [player.id, player.name])), [state.players]);
  return <div className="spectator-bar">
    <div className="spectator-row">
      {badge}
      <div className="spectator-players" role="tablist" aria-label="Lihat dari sudut pandang pemain">
        {state.players.map((player) => {
          const waiting = !ended && player.hand.length === 11 ? getWaitingType(player.hand) : null;
          const turn = !ended && state.currentSeat === player.seat;
          const winner = ended && player.id === state.winnerId;
          return <button key={player.id} type="button" role="tab" aria-selected={player.id === povId}
            className={`spectator-player ${player.id === povId ? "is-pov" : ""} ${turn ? "is-turn" : ""} ${winner ? "is-winner" : ""}`}
            onClick={() => onPick(player.id)} title={`Lihat dari kursi ${player.name}`}>
            <PlayerAvatar name={player.name} {...seatAvatar(player)} className="spectator-avatar" />
            <span className="spectator-name">{player.name}</span>
            {winner ? <CrownIcon size={13} weight="fill" aria-label="Pemenang" />
              : waiting ? <em>{waiting.toUpperCase()}</em>
              : turn ? <em className="is-turn">GILIRAN</em> : null}
          </button>;
        })}
      </div>
      {controls}
    </div>
    <p className="spectator-caption" aria-live="polite">{describe(frame, names, baliName)}</p>
  </div>;
}

/** Same table as in a real game, read only, from the chosen player's seat. */
function SpectatorTable({ frame, povId, onClose, topBar }: { frame: ReplayFrame; povId: string; onClose: () => void; topBar: ReactNode }) {
  const publicState = useMemo(() => toPublicState(frame.state), [frame.state]);
  const privateView = useMemo(() => toPrivateView(frame.state, povId), [frame.state, povId]);
  return <div className="app-shell play-shell spectator-shell">
    <GameTable
      spectator
      topBar={topBar}
      publicState={publicState}
      privateView={privateView}
      playerId={povId}
      selectedId={null}
      onSelect={noop}
      onReorder={noop}
      onDraw={noop}
      onDiscard={noop}
      onLeave={onClose}
      onPlayAgain={noop}
      onPause={noop}
      onResume={noop}
    />
  </div>;
}

/** Remember the chosen seat; fall back to the first seat when it is not at this table. */
function usePov(frame: ReplayFrame | undefined) {
  const [povId, setPovId] = useState<string | null>(null);
  const players = frame?.state.players ?? [];
  const current = povId && players.some((player) => player.id === povId) ? povId : players[0]?.id ?? "";
  return [current, setPovId] as const;
}

/** Finished public game, step by step, with playback controls. */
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
  const [povId, setPovId] = usePov(frame);
  if (!frame) return <ViewerMessage title={detail?.room_name ?? "Replay"} message={notice || "Memuat replay…"} onClose={onClose} />;

  const step = (delta: number) => { setPlaying(false); setIndex((value) => Math.min(last, Math.max(0, value + delta))); };
  const controls = <div className="spectator-controls" aria-label="Kontrol replay">
    <button type="button" className="secondary btn-compact" onClick={() => { setPlaying(false); setIndex(0); }} aria-label="Ulang dari awal" title="Ulang dari awal"><SkipBackIcon size={16} aria-hidden="true" /></button>
    <button type="button" className="secondary btn-compact" onClick={() => step(-1)} disabled={index === 0} aria-label="Langkah sebelumnya" title="Langkah sebelumnya"><CaretLeftIcon size={16} aria-hidden="true" /></button>
    <button type="button" className="primary btn-compact spectator-play" onClick={() => { if (index >= last) setIndex(0); setPlaying((value) => !value); }} aria-label={playing ? "Jeda" : "Putar"}>
      {playing ? <PauseIcon size={16} weight="fill" aria-hidden="true" /> : <PlayIcon size={16} weight="fill" aria-hidden="true" />}
    </button>
    <button type="button" className="secondary btn-compact" onClick={() => step(1)} disabled={index >= last} aria-label="Langkah berikutnya" title="Langkah berikutnya"><CaretRightIcon size={16} aria-hidden="true" /></button>
    <button type="button" className="secondary btn-compact" onClick={() => setSpeed((value) => SPEEDS[(SPEEDS.indexOf(value) + 1) % SPEEDS.length]!)} aria-label={`Kecepatan ${speed} kali`} title="Kecepatan">{speed}×</button>
    <span className="spectator-step">{index}/{last}</span>
  </div>;
  const topBar = <>
    <SpectatorBar frame={frame} povId={povId} onPick={setPovId} controls={controls}
      badge={<span className="spectator-badge"><FilmStripIcon size={14} aria-hidden="true" />REPLAY</span>} />
    <input className="spectator-scrub" type="range" min={0} max={last} value={index} onChange={(event) => { setPlaying(false); setIndex(Number(event.target.value)); }} aria-label="Posisi replay" />
  </>;
  return <SpectatorTable frame={frame} povId={povId} onClose={onClose} topBar={topBar} />;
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
  const [roomName, setRoomName] = useState("Tonton Langsung");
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
      if (result.roomName) setRoomName(result.roomName);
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
  const [povId, setPovId] = usePov(frame);
  if (!frame) return <ViewerMessage title={roomName} message={notice || "Menyiapkan meja…"} onClose={onClose} />;

  const badge = finished
    ? <span className="spectator-badge is-done">SELESAI</span>
    : <span className="spectator-badge is-live" title="Langkah muncul 1 menit setelah dimainkan"><i />LIVE · −1 mnt</span>;
  const topBar = <>
    <SpectatorBar frame={frame} povId={povId} onPick={setPovId} badge={badge}
      controls={<span className="spectator-step">Langkah {frames.length - 1}</span>} />
    {notice && <p className="spectator-caption is-warning" role="status">{notice}</p>}
  </>;
  return <SpectatorTable frame={frame} povId={povId} onClose={onClose} topBar={topBar} />;
}
