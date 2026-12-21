import { useCardName } from "../lib/cardNames";
import { getWaits, getWaitingType, SHUFFLE_MS, PACKET_MS, ARRANGE_MS } from "@ceki/shared";
import { handGroups } from "../lib/handGroups";
import { GameGuide } from "./GameGuide";
import { playReactionSound, playVictorySound } from "../lib/cardSound";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import {
  DndContext,
  DragOverlay,
  PointerSensor,
  TouchSensor,
  closestCenter,
  useDroppable,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragStartEvent,
} from "@dnd-kit/core";
import type {
  CardInstance,
  PrivateView,
  PublicGameState,
  RevealedMeld,
  TableActionKind,
  TableActionNotice,
  PlayerReaction,
  RankMatchResult,
  TableSoundNotice,
  WaitingType,
} from "@ceki/shared";
import { rankOf } from "@ceki/shared";
import { CardView } from "./CardView";
import { PlayerAvatar } from "./PlayerAvatar";
import { RankBadge } from "./RankBadge";
import { RankUpOverlay, shouldCelebrate } from "./RankUpOverlay";
import { GamePlayerModal } from "./GamePlayerModal";
import { usePublicSettings, type PublicSettings } from "../lib/publicSettings";
import { ActionIcon, useSocialLists } from "../lib/tableActions";
import { playTableSound, playTableSoundLoop, playVictoryFanfare, useTableSoundMuted, useTableSounds } from "../lib/tableSounds";
import { seatAvatar } from "../lib/avatars";
import { ShareSheet } from "./ShareSheet";
import { SITE_URL, type ShareStatus } from "../lib/share";
import { TakenCards } from "./TakenCards";
import { Hand, reorderCards } from "./Hand";
import { storeImageUrl } from "../lib/store";
import { supabase } from "../lib/supabase";
import {
  FlyingCard,
  handTargetRect,
  rectOf,
  seatTargetRect,
  type FlyPayload,
} from "./FlyingCard";
import type { VisibleAction } from "../hooks/useOfflineGame";
import type { RematchInvite } from "../hooks/useOnlineGame";
import type { ReactNode } from "react";
import { CaretDownIcon, CrownIcon, MicrophoneIcon, MicrophoneSlashIcon, RobotIcon, SmileyIcon, SparkleIcon, SpeakerHighIcon, SpeakerSlashIcon, XIcon } from "@phosphor-icons/react";

const DISCARD_ZONE = "discard-zone";
const ARENA_DISCARD_ZONE = "arena-discard-zone";
const FLY_MS = 380;
/** How long the "nyaga · kartu cocok" reveal stays before the result. */
const WIN_REVEAL_MS = 3000;

type SeatSlot = "left" | "top" | "top-left" | "top-right" | "right";

type PublicPlayer = PublicGameState["players"][number];

interface Props {
  publicState: PublicGameState;
  privateView: PrivateView | null;
  playerId: string;
  selectedId: string | null;
  onSelect: (id: string | null) => void;
  onReorder: (order: string[]) => void;
  onDraw: (source: "stock" | "discard", discardPlayerId?: string) => void | Promise<void>;
  onDiscard: (instanceId?: string) => void | Promise<void>;
  onLeave: () => void;
  onPlayAgain: () => void | Promise<unknown>;
  onClaimSharePoints?: (gameId: string) => Promise<{ claimed: boolean; pointsAwarded: number; dailyClaims: number; dailyLimit: number; reason?: string }>;
  rematchInvite?: RematchInvite | null;
  /** This player's Poin Rank change after an online game. */
  rankResult?: RankMatchResult | null;
  onAcceptRematch?: () => void;
  onDeclineRematch?: () => void;
  onPause: () => void;
  onResume: () => void;
  onTableAction?: (kind: TableActionKind) => boolean | Promise<boolean>;
  tableActionNotice?: TableActionNotice | null;
  tableActionCooldownUntil?: number;
  playerReaction?: PlayerReaction | null;
  onPlayerReaction?: (emoji: string) => boolean;
  /** Soundboard (online tables). Offline play plays the sound locally. */
  tableSoundNotice?: TableSoundNotice | null;
  onRefreshRoomCosmetics?: () => void;
  soundCooldownUntil?: number;
  onTableSound?: (code: string) => boolean | Promise<boolean>;
  voiceOn?: boolean;
  voiceBusy?: boolean;
  voiceError?: string;
  onToggleVoice?: () => void;
  error?: string | null;
  busy?: boolean;
  setBeforeAction?: (
    fn: ((action: VisibleAction) => Promise<void>) | null
  ) => void;
  /** Read-only table for replays and live watching: no moves, chat, pause or rematch. */
  spectator?: boolean;
  /** Shown above the table, e.g. the spectator's player strip and controls. */
  topBar?: ReactNode;
}

function DiscardDropZone({
  children,
  active,
  showHint,
}: {
  children: React.ReactNode;
  active: boolean;
  showHint: boolean;
}) {
  const { setNodeRef, isOver } = useDroppable({ id: DISCARD_ZONE });
  return (
    <div
      ref={setNodeRef}
      className={`pile pile-drop ${active ? "drop-active" : ""} ${isOver ? "drop-over" : ""} ${showHint ? "drop-show-hint" : ""}`}
    >
      {children}
      {showHint && active && <span className="discard-drop-prompt">Lepaskan di sini<br /><small>untuk membuang</small></span>}
    </div>
  );
}

function ArenaDiscardDropZone({ visible }: { visible: boolean }) {
  const { setNodeRef, isOver } = useDroppable({ id: ARENA_DISCARD_ZONE, disabled: !visible });
  if (!visible) return null;
  return (
    <div ref={setNodeRef} className={`arena-discard-drop ${isOver ? "drop-over" : ""}`}>
      <span>Lepaskan di sini</span>
      <small>untuk membuang kartu</small>
    </div>
  );
}

function TurnCornerIndicator({
  deadlineAt,
  timeoutSec,
  myTurn,
  playerName,
  waitingType,
  takeCue,
  untimed = false,
}: {
  deadlineAt: number | null | undefined;
  timeoutSec: number;
  myTurn: boolean;
  playerName: string;
  waitingType: WaitingType | null;
  takeCue: boolean;
  /** Spectators watch recorded moves, so a live countdown would be meaningless. */
  untimed?: boolean;
}) {
  const [left, setLeft] = useState(0);

  useEffect(() => {
    if (deadlineAt == null) {
      setLeft(0);
      return;
    }
    const tick = () => {
      setLeft(Math.max(0, Math.ceil((deadlineAt - Date.now()) / 1000)));
    };
    tick();
    const id = window.setInterval(tick, 200);
    return () => window.clearInterval(id);
  }, [deadlineAt]);

  if (untimed) {
    return (
      <div className="turn-corner is-untimed" aria-label={`Giliran ${playerName}`}>
        <div className="turn-corner-head"><span className="turn-corner-label">GILIRAN</span></div>
        <strong className="turn-corner-name">{playerName}</strong>
        {waitingType && <span className="turn-corner-state">{`${waitingType.toUpperCase()} · MENUNGGU BUKAAN`}</span>}
      </div>
    );
  }
  if (deadlineAt == null) return null;

  const urgent = left <= 5;
  const pct = Math.max(0, Math.min(100, (left / timeoutSec) * 100));

  return (
    <div
      className={`turn-corner ${urgent ? "urgent" : ""} ${myTurn ? "mine" : ""} ${takeCue ? "take-cue-turn" : ""}`}
      aria-label={`Giliran ${playerName}, tersisa ${left} detik`}
    >
      <div className="turn-corner-head">
        <span className="turn-corner-label">{myTurn ? "GILIRAN ANDA" : "GILIRAN"}</span>
        <span className="turn-corner-time">{left}s</span>
      </div>
      <strong className="turn-corner-name">{playerName}</strong>
      {waitingType && (
        <span className="turn-corner-state">
          {`${waitingType.toUpperCase()} · MENUNGGU BUKAAN`}
        </span>
      )}
      <div className="turn-timer-bar">
        <div className="turn-timer-fill" style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}

/** Place opponents clockwise from the local player: left → top → right. */

function assignOpponentSlots(
  opponentsClockwise: PublicPlayer[]
): Array<{ player: PublicPlayer; slot: SeatSlot }> {
  const n = opponentsClockwise.length;
  const slots: SeatSlot[] =
    n === 1
      ? ["top"]
      : n === 2
        ? ["left", "right"]
        : n === 3
          ? ["left", "top", "right"]
          : ["left", "top-left", "top-right", "right"];

  return opponentsClockwise.slice(0, 4).map((player, i) => ({
    player,
    slot: slots[i]!,
  }));
}

function OpponentSeat({
  player,
  active,
  isWinner,
  revealed,
  discard,
  taken,
  seatRef,
  onOpenPlayer,
}: {
  player: PublicPlayer;
  active: boolean;
  isWinner: boolean;
  revealed: CardInstance[] | null;
  discard: React.ReactNode;
  taken: CardInstance[];
  seatRef: (el: HTMLDivElement | null) => void;
  onOpenPlayer: (id: string) => void;
}) {
  const showFaceUp = revealed != null && revealed.length > 0;
  const cards = showFaceUp
    ? revealed
    : Array.from({ length: Math.min(player.handCount, 7) }, (_, i) => i);

  return (
    <div
      ref={seatRef}
      className={`seat seat-wide ${active ? "active" : ""} ${isWinner ? "winner" : ""}`}
    >
      {discard}
      <div className="seat-details">
      <button type="button" className="name player-name-with-avatar seat-player-button" onClick={() => onOpenPlayer(player.id)}
        aria-label={`Lihat detail ${player.name}`} data-tooltip="Detail pemain">
        <span className="reaction-avatar-origin" data-reaction-avatar={player.id}>
          <PlayerAvatar name={player.name} {...seatAvatar(player)} className="table-seat-avatar" />
        </span>
        <span>{player.name}</span>
        {player.kind === "bot" && <RobotIcon size={16} weight="duotone" aria-label="Bot" />}
        {isWinner && <CrownIcon size={16} weight="fill" aria-label="Pemenang" />}
        <RankBadge rp={player.rankRp} compact />
      </button>
      <div className="meta">
        {player.handCount} kartu
        {showFaceUp ? " · terbuka" : ""}
      </div>
      {player.waitingType && !showFaceUp && (
        <span className="badge-ceki">{player.waitingType.toUpperCase()}!</span>
      )}
      <div className={`opp-cards ${showFaceUp ? "revealed" : ""}`}>
        {showFaceUp
          ? (cards as CardInstance[]).map((c) => (
              <CardView key={c.instanceId} card={c} className="mini reveal" />
            ))
          : (cards as number[]).map((i) => (
              <CardView key={i} faceDown className="mini" />
            ))}
      </div>
      {!showFaceUp && <TakenCards cards={taken} playerName={player.name} />}
      </div>
    </div>
  );
}

export function GameTable({
  publicState,
  privateView,
  playerId,
  selectedId,
  onSelect,
  onReorder,
  onDraw,
  onDiscard,
  onLeave,
  onPlayAgain,
  onClaimSharePoints,
  rematchInvite,
  rankResult = null,
  onAcceptRematch,
  onDeclineRematch,
  onPause,
  onResume,
  onTableAction,
  tableActionNotice,
  tableActionCooldownUntil = 0,
  playerReaction: remotePlayerReaction = null,
  onPlayerReaction,
  tableSoundNotice = null,
  onRefreshRoomCosmetics,
  soundCooldownUntil = 0,
  onTableSound,
  voiceOn = false,
  voiceBusy = false,
  voiceError = "",
  onToggleVoice,
  error,
  busy,
  setBeforeAction,
  spectator = false,
  topBar,
}: Props) {
  const [now, setNow] = useState(() => Date.now());
  const [actionMenuOpen, setActionMenuOpen] = useState(false);
  const [roomSkinOpen, setRoomSkinOpen] = useState(false);
  const [roomSkinKind, setRoomSkinKind] = useState<"card_back" | "table">("card_back");
  const [roomSkinChoices, setRoomSkinChoices] = useState<Array<{ item_code: string; name: string; image_path: string | null }>>([]);
  const [roomSkinBusy, setRoomSkinBusy] = useState(false);
  const [roomSkinError, setRoomSkinError] = useState("");
  const [reactionMenuOpen, setReactionMenuOpen] = useState(false);
  const [localReaction, setLocalReaction] = useState<PlayerReaction | null>(null);
  const [activeReaction, setActiveReaction] = useState<PlayerReaction | null>(null);
  const [reactionOrigin, setReactionOrigin] = useState<{ id: string; x: number; y: number } | null>(null);
  const lastReactionSoundId = useRef<string | null>(null);
  const lastReactionAt = useRef(0);
  const { actions: tableActions, emojis: reactionEmojis } = useSocialLists();
  const tableSounds = useTableSounds();
  const sharedBack = storeImageUrl(publicState.roomCosmetics?.cardBack?.image);
  const sharedTable = storeImageUrl(publicState.roomCosmetics?.table?.image);
  const sharedSkinStyle = {
    ...(sharedBack ? { "--room-card-back-image": `url("${sharedBack}")` } : {}),
    ...(sharedTable ? { "--room-table-image": `url("${sharedTable}")` } : {}),
  } as CSSProperties;
  const controlsCardBack = publicState.roomCosmetics?.cardBack?.ownerId === playerId;
  const controlsTableSkin = publicState.roomCosmetics?.table?.ownerId === playerId;
  const canManageRoomSkin = !spectator && (controlsCardBack || controlsTableSkin);
  const openRoomSkinPicker = async (kind: "card_back" | "table") => {
    if (!supabase) { setRoomSkinError("Store belum tersedia."); setRoomSkinOpen(true); return; }
    setRoomSkinKind(kind);
    setRoomSkinError("");
    setRoomSkinOpen(true);
    const [products, categories] = await Promise.all([supabase.rpc("get_store_products"), supabase.rpc("get_store_categories")]);
    if (products.error || categories.error) { setRoomSkinError("Koleksi belum bisa dimuat."); return; }
    const kindByCategory = new Map(((categories.data ?? []) as Array<{ id: string; item_type: string }>).map((item) => [item.id, item.item_type]));
    setRoomSkinChoices(((products.data ?? []) as Array<{ category_id: string; item_code: string; name: string; image_path: string | null; owned: boolean }>)
      .filter((item) => kindByCategory.get(item.category_id) === kind && item.owned)
      .map(({ item_code, name, image_path }) => ({ item_code, name, image_path })));
  };
  const equipRoomSkin = async (code: string | null) => {
    if (!supabase) return;
    setRoomSkinBusy(true);
    const { error: equipError } = await supabase.rpc("set_my_cosmetic", { p_kind: roomSkinKind, p_code: code });
    setRoomSkinBusy(false);
    if (equipError) { setRoomSkinError(equipError.message); return; }
    onRefreshRoomCosmetics?.();
    setRoomSkinOpen(false);
  };
  const soundRules = usePublicSettings();
  const [soundsMuted, setSoundsMuted] = useTableSoundMuted();
  const [soundMenuOpen, setSoundMenuOpen] = useState(false);
  const [localSoundCooldownUntil, setLocalSoundCooldownUntil] = useState(0);
  const [visibleSound, setVisibleSound] = useState<{ id: string; name: string; playerName: string } | null>(null);
  const lastSoundId = useRef<string | null>(null);
  const [actionNow, setActionNow] = useState(() => Date.now());
  const [localActionCooldownUntil, setLocalActionCooldownUntil] = useState(0);
  const [localActionNotice, setLocalActionNotice] = useState<TableActionNotice | null>(null);
  const [visibleActionNotice, setVisibleActionNotice] = useState<TableActionNotice | null>(null);
  const lastActionAt = useRef(0);
  const actionCooldownLeft = Math.max(0, Math.ceil(((tableActionCooldownUntil || localActionCooldownUntil) - actionNow) / 1000));
  const activeActionNotice = tableActionNotice ?? localActionNotice;
  const tableRef = useRef<HTMLDivElement>(null);
  const seatRefs = useRef<Map<string, HTMLDivElement>>(new Map());
  useEffect(() => {
    const next = remotePlayerReaction ?? localReaction;
    if (!next) return;
    setActiveReaction(next);
    const frame = window.requestAnimationFrame(() => {
      const table = tableRef.current;
      if (!table) return;
      const tableRect = table.getBoundingClientRect();
      const origin = Array.from(table.querySelectorAll<HTMLElement>("[data-reaction-avatar]"))
        .find((element) => element.dataset.reactionAvatar === next.playerId);
      const avatarRect = origin?.getBoundingClientRect();
      setReactionOrigin({
        id: next.id,
        x: avatarRect ? avatarRect.left - tableRect.left + avatarRect.width / 2 : tableRect.width / 2,
        y: avatarRect ? avatarRect.top - tableRect.top + avatarRect.height / 2 : tableRect.height - 24,
      });
      if (lastReactionSoundId.current !== next.id) {
        lastReactionSoundId.current = next.id;
        playReactionSound();
      }
    });
    const timer = window.setTimeout(() => {
      setActiveReaction((current) => current?.id === next.id ? null : current);
      setReactionOrigin((current) => current?.id === next.id ? null : current);
    }, 3100);
    return () => {
      window.cancelAnimationFrame(frame);
      window.clearTimeout(timer);
    };
  }, [remotePlayerReaction?.id, localReaction?.id, playerId]);
  // Text, icon and effect travel with each notice, so an action renamed in /admin still shows correctly.
  const noticeLook = (notice: TableActionNotice) => {
    const known = tableActions.find((action) => action.code === notice.kind);
    return { line: notice.line ?? known?.line ?? "Ada aksi di meja!", icon: notice.icon ?? known?.icon, effect: notice.effect ?? known?.effect ?? "none",
      sound: notice.soundPath !== undefined ? notice.soundPath : known?.sound_path ?? null };
  };
  const visibleLook = visibleActionNotice ? noticeLook(visibleActionNotice) : null;
  useEffect(() => {
    const expiresAt = tableActionCooldownUntil || localActionCooldownUntil;
    if (!expiresAt || expiresAt <= Date.now()) return;
    const timer = window.setInterval(() => {
      const current = Date.now();
      setActionNow(current);
      if (current >= expiresAt) window.clearInterval(timer);
    }, 250);
    return () => window.clearInterval(timer);
  }, [tableActionCooldownUntil, localActionCooldownUntil]);
  useEffect(() => {
    if (!activeActionNotice) return;
    if (soundRules.action_sounds_enabled) playTableSound(noticeLook(activeActionNotice).sound, soundRules.sound_volume_percent);
    setVisibleActionNotice(activeActionNotice);
    const timer = window.setTimeout(() => setVisibleActionNotice((current) => current?.id === activeActionNotice.id ? null : current), 3000);
    return () => window.clearTimeout(timer);
  }, [activeActionNotice?.id]);
  // Soundboard: play every sound someone at the table sends (once per notice).
  useEffect(() => {
    if (!tableSoundNotice || lastSoundId.current === tableSoundNotice.id) return;
    lastSoundId.current = tableSoundNotice.id;
    playTableSound(tableSoundNotice.soundPath, soundRules.sound_volume_percent);
    setVisibleSound({ id: tableSoundNotice.id, name: tableSoundNotice.name, playerName: tableSoundNotice.playerName });
  }, [tableSoundNotice?.id]);
  useEffect(() => {
    if (!visibleSound) return;
    const timer = window.setTimeout(() => setVisibleSound((current) => current?.id === visibleSound.id ? null : current), 2200);
    return () => window.clearTimeout(timer);
  }, [visibleSound?.id]);
  const soundCooldownLeft = Math.max(0, Math.ceil(((soundCooldownUntil || localSoundCooldownUntil) - actionNow) / 1000));
  useEffect(() => {
    const expiresAt = soundCooldownUntil || localSoundCooldownUntil;
    if (!expiresAt || expiresAt <= Date.now()) return;
    const timer = window.setInterval(() => {
      const current = Date.now();
      setActionNow(current);
      if (current >= expiresAt) window.clearInterval(timer);
    }, 250);
    return () => window.clearInterval(timer);
  }, [soundCooldownUntil, localSoundCooldownUntil]);
  async function triggerTableSound(sound: { code: string; name: string; sound_path: string }) {
    if (soundCooldownLeft > 0 || ended) return;
    if (onTableSound) {
      if (await onTableSound(sound.code)) setSoundMenuOpen(false);
      return;
    }
    const at = Date.now();
    setLocalSoundCooldownUntil(at + soundRules.sound_cooldown_sec * 1000);
    playTableSound(sound.sound_path, soundRules.sound_volume_percent);
    setVisibleSound({ id: `local-${at}`, name: sound.name, playerName: me?.name ?? "Anda" });
    setSoundMenuOpen(false);
  }

  async function triggerTableAction(kind: TableActionKind) {
    if (actionCooldownLeft > 0 || ended || busy) return;
    if (onTableAction) {
      const accepted = await onTableAction(kind);
      if (accepted) setActionMenuOpen(false);
      return;
    }
    const at = Date.now();
    if (at < lastActionAt.current) return;
    lastActionAt.current = at + 12_000;
    setLocalActionCooldownUntil(lastActionAt.current);
    const action = tableActions.find((item) => item.code === kind);
    setLocalActionNotice({ id: `local-${at}`, kind, playerName: me?.name ?? "Anda", at, cooldownUntil: lastActionAt.current,
      line: action?.line, icon: action?.icon, effect: action?.effect });
    setActionMenuOpen(false);
  }
  function sendReaction(emoji: string) {
    const at = Date.now();
    if (at - lastReactionAt.current < 900) return;
    lastReactionAt.current = at;
    const accepted = onPlayerReaction?.(emoji) ?? false;
    if (!onPlayerReaction) setLocalReaction({ id: `local-${at}`, playerId, playerName: me?.name ?? "Anda", emoji, at });
    if (accepted || !onPlayerReaction) setReactionMenuOpen(false);
  }
  const ready = publicState.readyAt ?? 0;
  const steps = publicState.players.length * 4;
  const firstPacket = ready - ARRANGE_MS - steps * PACKET_MS;
  const preparing = now < ready;
  const dealtStep = Math.floor((now - firstPacket) / PACKET_MS);
  const dealing = preparing && dealtStep < steps;
  const shuffling = dealing && dealtStep < 0;
  const lastDealSound = useRef<string | null>(null);
  useEffect(() => {
    if (!shuffling) return;
    return playTableSoundLoop("/sounds/card-shuffle.mp3", 45);
  }, [shuffling]);
  useEffect(() => {
    if (!dealing || dealtStep < 0 || dealtStep >= steps) {
      lastDealSound.current = null;
      return;
    }
    const soundKey = `${ready}:${dealtStep}`;
    if (lastDealSound.current === soundKey) return;
    lastDealSound.current = soundKey;
    playTableSound("/sounds/card-deal.mp3", 55);
  }, [dealing, dealtStep, ready, steps]);
  useEffect(() => {
    if (!preparing) return;
    const next = now < firstPacket ? firstPacket
      : dealing ? firstPacket + (dealtStep + 1) * PACKET_MS
      : ready - (Math.ceil((ready - now) / 1000) - 1) * 1000;
    const timer = window.setTimeout(() => setNow(Date.now()), Math.max(1, next - Date.now()));
    return () => clearTimeout(timer);
  }, [now, ready, firstPacket, preparing, dealing, dealtStep]);
  const stockRef = useRef<HTMLDivElement>(null);
  const handRef = useRef<HTMLDivElement>(null);

  const [fly, setFly] = useState<FlyPayload | null>(null);
  const flyWaiters = useRef<Map<string, () => void>>(new Map());
  const [dragId, setDragId] = useState<string | null>(null);
  const piles = useRef(new Map<string, HTMLSpanElement>());
  const history = useRef<HTMLDialogElement>(null);
  const [filter, setFilter] = useState<string | null>(null);
  function inspect(id: string | null = null) {
    setFilter(id);
    history.current?.showModal();
  }
  function discardTarget(id: string) {
    return rectOf(piles.current.get(id) ?? null);
  }
  /** Deadline of the nyaga reveal, tied to the win it belongs to so re-renders cannot restart it. */
  const [winReveal, setWinReveal] = useState<{ key: string; until: number } | null>(null);
  const [winRevealNow, setWinRevealNow] = useState(() => Date.now());
  const [completedWinReveal, setCompletedWinReveal] = useState<string | null>(null);
  const [detailPlayerId, setDetailPlayerId] = useState<string | null>(null);
  const detailPlayer = detailPlayerId ? publicState.players.find((p) => p.id === detailPlayerId) ?? null : null;
  const closePlayerDetail = useCallback(() => setDetailPlayerId(null), []);
  const victorySoundPlayed = useRef<string | null>(null);
  const [rematchPending, setRematchPending] = useState(false);
  const prevPublic = useRef<PublicGameState | null>(null);
  /** Only play table fly FX when lastAction actually changes (not on reorder/sync). */
  const prevLastAction = useRef<string | null | undefined>(undefined);

  const me = publicState.players.find((p) => p.id === playerId);
  const mySeat = me?.seat ?? 0;
  const ended = publicState.phase === "ended";
  const paused = publicState.pausedById != null;
  const pauseOwner = publicState.players.find((p) => p.id === publicState.pausedById);
  const pauseOwnerCanResume = publicState.pausedById === playerId;
  const [pauseNow, setPauseNow] = useState(() => Date.now());
  useEffect(() => {
    if (!paused) return;
    const timer = window.setInterval(() => setPauseNow(Date.now()), 250);
    return () => window.clearInterval(timer);
  }, [paused]);
  const pauseSeconds = publicState.pauseDeadlineAt == null
    ? 0
    : Math.max(0, Math.ceil((publicState.pauseDeadlineAt - pauseNow) / 1000));

  /** Opponents in clockwise order starting after me */
  const opponentsClockwise = useMemo(() => {
    const n = publicState.players.length;
    const list: PublicPlayer[] = [];
    for (let i = 1; i < n; i++) {
      const seat = (mySeat + i) % n;
      const p = publicState.players.find((x) => x.seat === seat);
      if (p && p.id !== playerId) list.push(p);
    }
    return list;
  }, [publicState.players, mySeat, playerId]);

  const seated = useMemo(
    () => assignOpponentSlots(opponentsClockwise),
    [opponentsClockwise]
  );

  const myTurn =
    me != null &&
    publicState.currentSeat === me.seat &&
    publicState.phase !== "ended" &&
    publicState.phase !== "waiting";

  const canChooseSource =
    !spectator && myTurn && !preparing && publicState.phase === "turn_choose_source" && !busy;
  const canDiscard =
    !spectator && myTurn && publicState.phase === "turn_must_discard" && !busy;
  /** Spectators see names; players see "Anda" for themselves. */
  const selfLabel = spectator ? (me?.name ?? "Pemain") : "Anda";
  const [resultHidden, setResultHidden] = useState(false);
  useEffect(() => { if (!ended) setResultHidden(false); }, [ended]);
  const discardCount = Object.values(publicState.discardPiles).reduce((sum, pile) => sum + pile.length, 0);
  const discardCardsById = new Map(Object.values(publicState.discardPiles).flat().map((card) => [card.instanceId, card]));
  const discardOrder = publicState.discardOrder.filter((id) => discardCardsById.has(id));
  for (const id of discardCardsById.keys()) if (!discardOrder.includes(id)) discardOrder.push(id);
  const latestDiscardId = discardOrder.at(-1);
  const latestDiscard = latestDiscardId ? discardCardsById.get(latestDiscardId) : undefined;

  const previousSeat = (mySeat + publicState.players.length - 1) % publicState.players.length;
  const previous = publicState.players.find((player) => player.seat === previousSeat);
  const canTake = canChooseSource && previous && latestDiscard &&
    publicState.discardPiles[previous.id]?.at(-1)?.instanceId === latestDiscard.instanceId;
  const waits = useMemo(() => getWaits(privateView?.hand ?? []), [privateView?.hand]);
  const activeWait = waits[0];
  /** Every card that wins now; a lima waits on both of its pairs. */
  const waitTargets = useMemo(() => [...new Set(waits.flatMap((w) => w.targets))], [waits]);
  const melds = useMemo(() => activeWait?.melds ?? handGroups(privateView?.hand ?? []), [activeWait, privateView?.hand]);
  const baliName = useCardName();
  const blockedDiscardIds = useMemo(() => new Set(privateView?.blockedDiscardIds ?? []), [privateView?.blockedDiscardIds]);
  const [lockNotice, setLockNotice] = useState<string | null>(null);
  useEffect(() => {
    if (!lockNotice) return;
    const timer = window.setTimeout(() => setLockNotice(null), 4500);
    return () => window.clearTimeout(timer);
  }, [lockNotice]);
  /** Discard unless the card is locked by the discard-take rule; then explain why. */
  function discardCard(instanceId: string) {
    if (blockedDiscardIds.has(instanceId)) {
      const card = privateView?.hand.find((c) => c.instanceId === instanceId);
      const taker = privateView?.discardLocks?.find((l) => l.cardId === card?.cardId)?.takerName ?? "Pemain berikutnya";
      setLockNotice(`${card ? baliName(card.cardId) : "Kartu ini"} belum boleh dibuang: ${taker} mengambil buanganmu yang sama. Tunggu sampai ${taker} membuangnya. Gembok lepas kalau kamu sudah nyaga/mecari, atau kalau buangan ini membuatmu nyaga/mecari.`);
      return;
    }
    setLockNotice(null);
    void onDiscard(instanceId);
    onSelect(null);
  }

  const current = publicState.players.find(
    (p) => p.seat === publicState.currentSeat
  );
  const winner = publicState.players.find(
    (p) => p.id === publicState.winnerId
  );
  useEffect(() => { if (ended) history.current?.close(); }, [ended]);

  // If the winning nyaga was waiting on another player's stock draw, pause
  // the result modal so everyone can see which card completed the hand.
  const winnerWaitType = winner && publicState.winningCard
    ? getWaitingType((publicState.revealedHands?.[winner.id] ?? []).filter(
        (card) => card.instanceId !== publicState.winningCard?.instanceId
      ))
    : null;
  const [shareOpen, setShareOpen] = useState(false);
  // Promotion celebration, kept in state so it stays open until the player taps OK.
  const [rankUp, setRankUp] = useState<RankMatchResult | null>(null);
  useEffect(() => {
    if (!spectator && rankResult && shouldCelebrate(rankResult)) setRankUp(rankResult);
  }, [rankResult, spectator]);
  const meName = publicState.players.find((p) => p.id === playerId)?.name ?? "Aku";
  const resultShare = useMemo<ShareStatus>(() => {
    const iWon = winner?.id === playerId;
    const result = publicState.result ?? "Nyapih";
    const opponents = publicState.players.filter((p) => p.id !== playerId).map((p) => p.name);
    const winnerMelds = winner ? publicState.revealedMelds?.[winner.id] ?? [] : [];
    const orderedMelds = [...winnerMelds].sort((a, b) => {
      if (a.isWinningGroup !== b.isWinningGroup) return Number(Boolean(a.isWinningGroup)) - Number(Boolean(b.isWinningGroup));
      const order = (kind: RevealedMeld["kind"]) => kind === "soca" ? 0 : 1;
      return order(a.kind) - order(b.kind);
    });
    return {
      eyebrow: `${meName} · Ceki Bali`,
      headline: !winner ? "Nyapih, seri!" : iWon ? `Menang ${result}!` : `${winner.name} menang ${result}`,
      facts: [`${publicState.players.length} pemain`, ...(winner ? [`${result === "Ngandang" ? 2 : 1} poin`] : []), ...(publicState.roomCode ? [`Meja ${publicState.roomCode}`] : ["Latihan"])],
      game: winner && orderedMelds.length ? {
        gameId: `${publicState.roomCode ?? "offline"}:${publicState.dealStartedAt ?? publicState.readyAt ?? "unknown"}`,
        winnerName: winner.name,
        result,
        rankRp: winner.rankRp ?? null,
        matchPoints: result === "Ngandang" ? 2 : 1,
        waitType: winnerWaitType,
        winningCardId: publicState.winningCard?.instanceId ?? null,
        groups: orderedMelds.map((meld) => ({
          label: meld.isWinningGroup
            ? `${winnerWaitType?.toUpperCase() ?? "MENANG"} · 2 KARTU + PENENTU`
            : meld.kind === "soca" ? "SOCA" : meld.kind === "serigat-dua" ? "SERIGAT DUA" : "SERIGAT",
          cards: meld.cards,
          isWinningGroup: Boolean(meld.isWinningGroup),
        })),
      } : undefined,
      text: !winner
        ? `Seru! Pertandingan Ceki Bali-ku berakhir seri melawan ${opponents.join(", ")}. Ayo main bareng!`
        : iWon ? `Aku baru menang ${result} di Ceki Bali melawan ${opponents.join(", ")}! Berani tantang?`
        : `${winner.name} menang ${result} di meja Ceki Bali-ku. Ayo main bareng!`,
      url: SITE_URL,
    };
  }, [winner, winnerWaitType, playerId, meName, publicState.result, publicState.players, publicState.roomCode, publicState.revealedMelds, publicState.winningCard]);
  async function handlePlayAgain() {
    setRematchPending(true);
    try {
      await onPlayAgain();
    } finally {
      setRematchPending(false);
    }
  }
  const nyagaObservedWin = Boolean(
    ended && winner && current && winner.id !== current.id && winnerWaitType === "nyaga"
  );
  const winRevealKey = winner && publicState.winningCard
    ? String(publicState.dealStartedAt ?? "") + ":" + winner.id + ":" + publicState.winningCard.instanceId
    : null;
  // The reveal ends at a fixed deadline that is checked on every render, so a
  // throttled timer, an extra sync or a restarted effect cannot leave the
  // button-less overlay on screen. Players can also skip it.
  const revealUntil = winReveal && winReveal.key === winRevealKey ? winReveal.until : null;
  const showingWinReveal = nyagaObservedWin && winRevealKey != null && winRevealKey !== completedWinReveal
    && (revealUntil == null || winRevealNow < revealUntil);
  useEffect(() => {
    if (!nyagaObservedWin || !winRevealKey) return;
    setWinReveal((prev) => prev?.key === winRevealKey ? prev : { key: winRevealKey, until: Date.now() + WIN_REVEAL_MS });
  }, [nyagaObservedWin, winRevealKey]);
  useEffect(() => {
    if (!showingWinReveal) return;
    setWinRevealNow(Date.now());
    const tick = window.setInterval(() => setWinRevealNow(Date.now()), 200);
    const wake = () => setWinRevealNow(Date.now());
    document.addEventListener("visibilitychange", wake);
    return () => {
      window.clearInterval(tick);
      document.removeEventListener("visibilitychange", wake);
    };
  }, [showingWinReveal]);
  const skipWinReveal = () => { if (winRevealKey) setCompletedWinReveal(winRevealKey); };

  useEffect(() => {
    if (!ended || !winner || !winRevealKey) return;
    const delay = showingWinReveal ? Math.max(0, (revealUntil ?? Date.now() + WIN_REVEAL_MS) - Date.now()) : 0;
    const timer = window.setTimeout(() => {
      if (victorySoundPlayed.current === winRevealKey) return;
      victorySoundPlayed.current = winRevealKey;
      playVictoryFanfare(soundRules.sound_volume_percent, playVictorySound);
    }, delay);
    return () => window.clearTimeout(timer);
  }, [ended, winner?.id, winRevealKey, showingWinReveal]);

  const playFly = useCallback((payload: Omit<FlyPayload, "id">) => {
    const id = `fly-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    return new Promise<void>((resolve) => {
      flyWaiters.current.forEach(done => done());
      flyWaiters.current.clear();
      flyWaiters.current.set(id, resolve);
      setFly({ ...payload, id });
    });
  }, []);

  const onFlyDone = useCallback((id: string) => {
    setFly((f) => (f?.id === id ? null : f));
    const done = flyWaiters.current.get(id);
    if (done) {
      flyWaiters.current.delete(id);
      done();
    }
  }, []);

  useEffect(() => {
    if (!setBeforeAction) return;
    setBeforeAction(async (action) => {
      const isSelf = action.playerId === playerId;
      const seatEl = seatRefs.current.get(action.playerId) ?? null;

      if (action.kind !== "win") playTableSound(action.kind === "discard" ? "/sounds/card-discard.mp3" : "/sounds/card-deal.mp3", 60);
      if (action.kind === "draw_stock") {
        await playFly({
          from: rectOf(stockRef.current),
          to: isSelf
            ? handTargetRect(handRef.current)
            : seatTargetRect(seatEl),
          faceDown: true,
          durationMs: FLY_MS,
          spin: isSelf ? -6 : 12,
        });
      } else if (action.kind === "draw_discard") {
        const top = action.discardPlayerId ? publicState.discardPiles[action.discardPlayerId]?.at(-1) : latestDiscard;
        await playFly({
          from: rectOf(piles.current.get(action.discardPlayerId ?? previous?.id ?? "") ?? null),
          to: isSelf
            ? handTargetRect(handRef.current)
            : seatTargetRect(seatEl),
          card: top,
          faceDown: false,
          durationMs: FLY_MS,
          spin: 4,
        });
      } else if (action.kind === "discard") {
        const card: CardInstance | null =
          action.cardId && action.instanceId
            ? { instanceId: action.instanceId, cardId: action.cardId }
            : null;
        await playFly({
          from: isSelf
            ? handRef.current?.querySelector(`[data-card-id="${CSS.escape(action.instanceId ?? "")}"] .card`)?.getBoundingClientRect() ?? handTargetRect(handRef.current)
            : seatTargetRect(seatEl),
          to: discardTarget(action.playerId),
          card,
          faceDown: !card,
          durationMs: FLY_MS,
          spin: -10,
        });
      }
    });
    return () => setBeforeAction(null);
  }, [setBeforeAction, playFly, playerId, publicState.discardPiles, latestDiscard, previous?.id]);

  // Never leave an action waiting for an animation that will not finish (e.g. when the table unmounts).
  useEffect(() => () => {
    flyWaiters.current.forEach((done) => done());
    flyWaiters.current.clear();
  }, []);

  useEffect(() => {
    if (setBeforeAction) {
      // Offline: FX come from setBeforeAction only — never from state sync
      prevPublic.current = publicState;
      prevLastAction.current = publicState.lastAction;
      return;
    }

    const prev = prevPublic.current;
    const la = publicState.lastAction ?? "";
    const prevLa = prevLastAction.current;

    // Critical: reorder / rejoin sync keep the same lastAction — do NOT replay fly FX
    if (prevLa === la) {
      prevPublic.current = publicState;
      return;
    }
    prevLastAction.current = la;
    prevPublic.current = publicState;

    if (!prev || prev.phase === "waiting") return;
    if (!la) return;

    const isDrawStock = la.includes("drew from stock");
    const isDrawDiscard = la.includes("took discard");
    const isDiscarded =
      (la.includes("discarded") || la.includes("auto")) &&
      !la.includes("wins");

    if (publicState.phase === "ended" && publicState.winningCard) playTableSound("/sounds/card-deal.mp3", 60);
    if (!isDrawStock && !isDrawDiscard && !isDiscarded) return;
    playTableSound(isDiscarded ? "/sounds/card-discard.mp3" : "/sounds/card-deal.mp3", 60);

    const actorPlayer = prev.players.find(p => p.seat === prev.currentSeat);
    if (!actorPlayer) return;
    const isSelf = actorPlayer.id === playerId;
    const seatEl = seatRefs.current.get(actorPlayer.id) ?? null;

    void (async () => {
      if (isDrawStock) {
        await playFly({
          from: rectOf(stockRef.current),
          to: isSelf
            ? handTargetRect(handRef.current)
            : seatTargetRect(seatEl),
          faceDown: true,
          durationMs: FLY_MS,
        });
      } else if (isDrawDiscard) {
        const removedCard = Object.values(prev.discardPiles).flat().find(c => !discardCardsById.has(c.instanceId)) ?? null;
        const discardOwner = removedCard && prev.players.find(p => prev.discardPiles[p.id]?.some(c => c.instanceId === removedCard.instanceId));
        await playFly({
          from: rectOf(discardOwner ? piles.current.get(discardOwner.id) ?? null : null),
          to: isSelf
            ? handTargetRect(handRef.current)
            : seatTargetRect(seatEl),
          card: removedCard,
          faceDown: false,
          durationMs: FLY_MS,
        });
      } else if (isDiscarded) {
        await playFly({
          from: isSelf
            ? handTargetRect(handRef.current)
            : seatTargetRect(seatEl),
          to: discardTarget(actorPlayer.id),
          card: publicState.discardPiles[actorPlayer.id]?.at(-1) ?? null,
          faceDown: false,
          durationMs: FLY_MS,
        });
      }
    })();
  }, [publicState, setBeforeAction, playFly, playerId]);

  const playerSensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 8 } }),
    useSensor(TouchSensor, {
      activationConstraint: { delay: 140, tolerance: 8 },
    })
  );
  const noSensors = useSensors();
  const sensors = spectator ? noSensors : playerSensors;

  const handIds = useMemo(
    () => privateView?.hand.map((c) => c.instanceId) ?? [],
    [privateView]
  );

  const dragCard = privateView?.hand.find((c) => c.instanceId === dragId);

  function handleDragStart(e: DragStartEvent) {
    setDragId(String(e.active.id));
  }

  function handleDragEnd(e: DragEndEvent) {
    setDragId(null);
    const { active, over } = e;
    if (!privateView) return;
    const activeId = String(active.id);
    const draggedRect = active.rect.current.translated;
    const handTop = handRef.current?.getBoundingClientRect().top;
    const releasedAboveHand = draggedRect != null && handTop != null &&
      draggedRect.top + draggedRect.height / 2 < handTop - 24;

    if (over?.id === DISCARD_ZONE || over?.id === ARENA_DISCARD_ZONE || releasedAboveHand) {
      // Dropping in the discard slot or clearly above the hand discards the card.
      if (canDiscard && !busy) discardCard(activeId);
      return;
    }

    if (!over) return;
    const overId = String(over.id);
    if (handIds.includes(overId)) {
      const next = reorderCards(privateView.hand, activeId, overId);
      if (next) onReorder(next.map((c) => c.instanceId));
    }
  }

  function playerPile(id: string) {
    const pile = publicState.discardPiles[id] ?? [];
    const card = pile.at(-1);
    const owner = publicState.players.find(p => p.id === id)?.name ?? "pemain";
    const canTakeThis = Boolean(canTake && previous?.id === id && card?.instanceId === latestDiscard?.instanceId);
    const selectDiscard = () => {
      inspect(id);
    };
    const display = <div className="seat-discard">
      <button type="button" className={`seat-pile ${canTakeThis ? "can-take" : ""}`} onClick={selectDiscard}
        aria-label={canTakeThis ? `Ambil buangan dari ${owner}` : `Lihat ${pile.length} buangan ${owner}${card ? ", terakhir " + baliName(card.cardId) : ""}`}>
        <span ref={el => { if (el) piles.current.set(id, el); else piles.current.delete(id); }}>
          {card && <CardView card={card} />}
        </span>
        <small>{pile.length}</small>
      </button>
      {id !== playerId && canTakeThis && <button type="button" className="seat-pile-take"
        onPointerDown={(event) => event.stopPropagation()}
        onClick={(event) => { event.stopPropagation(); void onDraw("discard", id); }}
        aria-label={`Ambil buangan dari ${owner}`}>
        Ambil buangan
      </button>}
    </div>;
    return id === playerId
      ? <DiscardDropZone active={canDiscard && !ended} showHint={dragId != null}>{display}</DiscardDropZone>
      : display;
  }

  const owners = new Map(publicState.players.flatMap(player =>
    (publicState.discardPiles[player.id] ?? []).map(card => [card.instanceId, player] as const)
  ));

  function renderSeat(slot: SeatSlot) {
    const entry = seated.find((s) => s.slot === slot);
    if (!entry) return <div className={`slot slot-${slot} empty`} />;
    const { player } = entry;
    const revealed = ended
      ? (publicState.revealedHands?.[player.id] ?? null)
      : null;
    return (
      <div className={`slot slot-${slot}`}>
        <OpponentSeat
          player={player}
          active={!ended && player.seat === publicState.currentSeat}
          isWinner={ended && player.id === publicState.winnerId}
          discard={playerPile(player.id)}
          taken={publicState.takenFromDiscard?.[player.id] ?? []}
          revealed={revealed}
          onOpenPlayer={setDetailPlayerId}
          seatRef={(el) => {
            if (el) seatRefs.current.set(player.id, el);
            else seatRefs.current.delete(player.id);
          }}
        />
      </div>
    );
  }

  return (
    <>
    <aside className="live-discards" aria-label="Buangan live">
      <strong>Buangan · {discardCount}</strong>
      <button className="secondary" onClick={() => inspect()}>Lihat</button>
      <div className="live-scroll">
        {!discardCount && <p>Belum ada buangan</p>}
        <div className="live-grid">
          {[...discardOrder].reverse().map(id => {
            const card = discardCardsById.get(id)!;
            const owner = owners.get(id);
            if (!owner) return null;
            return <button type="button" key={id} onClick={() => inspect(owner.id)}
              aria-label={`${owner.name} · ${baliName(card.cardId)}`}>
              <CardView card={card} />
              <small>{owner.id === playerId ? selfLabel : owner.name}</small>
            </button>;
          })}
        </div>
      </div>
    </aside>
    <div className={`table-wrap ${spectator ? "is-spectator" : ""} ${sharedBack ? "has-room-card-skin" : ""} ${sharedTable ? "has-room-table-skin" : ""}`} style={sharedSkinStyle}>
      {(publicState.roomCosmetics?.cardBack?.image || publicState.roomCosmetics?.table?.image) && <div className="room-skin-credit" aria-label={`Cover oleh ${publicState.roomCosmetics.cardBack?.ownerName ?? ""}; meja oleh ${publicState.roomCosmetics.table?.ownerName ?? ""}`}>
        {publicState.roomCosmetics.cardBack?.image && <span>Cover oleh {publicState.roomCosmetics.cardBack.ownerName}</span>}
        {publicState.roomCosmetics.cardBack?.image && publicState.roomCosmetics.table?.image && <i aria-hidden="true">·</i>}
        {publicState.roomCosmetics.table?.image && <span>Meja oleh {publicState.roomCosmetics.table.ownerName}</span>}
      </div>}
      {topBar}
      {dealing && <div className="deal-overlay">
        <div className="deal-ring">
          <div className="shuffle-stack" style={{ animationDuration: SHUFFLE_MS + "ms" }}>
            {[0,1,2,3,4].map(i => <CardView key={i} faceDown />)}
          </div>
          {publicState.players.map((player, i) => {
            const n = publicState.players.length;
            const angle = (i - mySeat) * Math.PI * 2 / n;
            const x = -39 * Math.sin(angle);
            const y = 39 * Math.cos(angle);
            const count = Math.min(11, Math.max(0, Math.ceil((dealtStep - i) / n)) * 3);
            const active = dealtStep >= 0 && dealtStep % n === i;
            return <div key={player.id}>
              <div className={`deal-seat ${active ? "receiving" : ""}`} style={{left: (50+x)+"%", top: (50+y)+"%"}}>
                <div>{Array.from({length: count}, (_, j) => <CardView key={j} faceDown />)}</div>
                <strong>{player.id === playerId ? "Anda" : player.name}</strong>
                <small>{count} / 11</small>
              </div>
              {active && <div key={dealtStep} className="deal-packet" style={{transform: `translate(${x}%, ${y}%)`, animationDuration: PACKET_MS+"ms"}}>
                {Array.from({length: count === 9 ? 2 : 3}, (_, j) => <CardView key={j} faceDown />)}
              </div>}
            </div>;
          })}
        </div>
        <strong>{dealtStep < 0 ? "Mengocok kartu" : "Membagikan kartu"}</strong>
      </div>}
      <FlyingCard fly={fly} onDone={onFlyDone} />

      {visibleActionNotice && visibleLook && <div className={`table-action-popup ${visibleLook.effect === "shake" ? "is-shake-popup" : ""}`} role="status" aria-live="polite">
        <span aria-hidden="true"><ActionIcon name={visibleLook.icon} /></span>
        <div><strong>{visibleLook.line}</strong><small>{visibleActionNotice.playerName} · aksi meja</small></div>
      </div>}

      <div className="status-bar">
        {!ended && !dealing && privateView && <GameGuide melds={melds} waiting={activeWait} targets={waitTargets} />}
        {preparing && !dealing && <div className="arrange-countdown" role="status">Susun kartu · {Math.ceil((ready-now)/1000)} dtk</div>}
        <span className="status-phase hide-compact" hidden={preparing}>
          {ended
            ? "Selesai"
            : publicState.phase === "turn_choose_source"
              ? "Ambil kartu"
              : publicState.phase === "turn_must_discard"
                ? "Buang kartu"
                : publicState.phase}
        </span>
        <button type="button" className="secondary btn-compact" onClick={onLeave} title={spectator ? "Kembali ke daftar tontonan" : "Keluar dari meja"} data-tooltip={spectator ? "Kembali ke daftar tontonan" : "Keluar dari meja"}>
          {spectator ? "Kembali" : "Keluar"}
        </button>
        {onToggleVoice && <button type="button" className={`secondary btn-compact voice-toggle ${voiceOn ? "is-on" : ""}`} onClick={onToggleVoice}
          aria-label={voiceOn ? "Matikan mikrofon" : "Aktifkan mikrofon"} aria-pressed={voiceOn} disabled={voiceBusy}
          title={voiceError || (voiceOn ? "Matikan mikrofon" : "Aktifkan mikrofon dan bicara dengan pemain lain")}
          data-tooltip={voiceBusy ? "Meminta izin mikrofon…" : voiceError || (voiceOn ? "Mikrofon aktif · klik untuk mematikan" : "Aktifkan mikrofon untuk bicara")}>
          {voiceOn ? <MicrophoneIcon size={20} weight="fill" aria-hidden="true" /> : <MicrophoneSlashIcon size={20} aria-hidden="true" />}
        </button>}
        {canManageRoomSkin && <button type="button" className="secondary btn-compact room-skin-edit" onClick={() => void openRoomSkinPicker(controlsCardBack ? "card_back" : "table")}
          title="Atur skin bersama" data-tooltip="Atur cover dan meja bersama">
          <SparkleIcon size={18} aria-hidden="true" /><span>Skin</span>
        </button>}
        {!ended && !spectator && (paused
          ? pauseOwnerCanResume && <button type="button" className="primary btn-compact" onClick={onResume}>Lanjutkan · {Math.floor(pauseSeconds / 60)}:{String(pauseSeconds % 60).padStart(2, "0")}</button>
          : <button type="button" className="secondary btn-compact" onClick={onPause}>Jeda</button>)}
      </div>

      <DndContext
        sensors={sensors}
        collisionDetection={closestCenter}
        onDragStart={handleDragStart}
        onDragEnd={handleDragEnd}
      >
        <div ref={tableRef} className={`table ${visibleLook?.effect === "shake" ? "table-action-shake" : ""}`}>
          {activeReaction && reactionOrigin && reactionOrigin.id === activeReaction.id && <span key={activeReaction.id}
            className="player-reaction-float" style={{ left: reactionOrigin.x, top: reactionOrigin.y }}
            aria-label={`${activeReaction.playerName} bereaksi ${activeReaction.emoji}`}>{activeReaction.emoji}</span>}
          {!ended && !spectator && <div className="table-reaction-launcher">
            {reactionMenuOpen && <div className="table-reaction-menu" role="menu" aria-label="Pilih reaksi">
              {reactionEmojis.map((emoji) => <button type="button" key={emoji} role="menuitem" aria-label={`Kirim reaksi ${emoji}`} onClick={() => sendReaction(emoji)}>{emoji}</button>)}
            </div>}
            <button type="button" className="secondary btn-compact table-reaction-trigger" aria-expanded={reactionMenuOpen}
              aria-label={reactionMenuOpen ? "Tutup pilihan reaksi" : "Buka pilihan reaksi"} title="Pilih reaksi emoji" data-tooltip="Pilih reaksi emoji" onClick={() => { setReactionMenuOpen((open) => !open); setSoundMenuOpen(false); }}><SmileyIcon size={24} weight="duotone" aria-hidden="true" /></button>
          </div>}
          {!ended && !spectator && soundRules.sounds_enabled && tableSounds.length > 0 && <div className="table-sound-launcher">
            {soundMenuOpen && <div className="table-sound-menu" role="menu" aria-label="Pilih suara">
              {tableSounds.map((sound) => <button type="button" key={sound.code} role="menuitem" disabled={soundCooldownLeft > 0}
                onClick={() => void triggerTableSound(sound)} aria-label={`Putar suara ${sound.name}`}>
                <span aria-hidden="true">{sound.emoji || "🔊"}</span><small>{sound.name}</small>
              </button>)}
              <div className="table-sound-footer">
                {soundCooldownLeft > 0 ? <small>Bisa lagi dalam {soundCooldownLeft} dtk</small> : <small>Semua pemain mendengar suaramu.</small>}
                <button type="button" className="table-sound-mute" aria-pressed={soundsMuted} onClick={() => setSoundsMuted(!soundsMuted)}>
                  {soundsMuted ? <SpeakerSlashIcon size={15} aria-hidden="true" /> : <SpeakerHighIcon size={15} aria-hidden="true" />}{soundsMuted ? "Suara dibisukan" : "Bisukan di HP-ku"}
                </button>
              </div>
            </div>}
            <button type="button" className={`secondary btn-compact table-sound-trigger ${soundsMuted ? "is-muted" : ""}`} aria-expanded={soundMenuOpen}
              aria-label={soundMenuOpen ? "Tutup pilihan suara" : "Buka pilihan suara"} title="Putar suara" data-tooltip={soundCooldownLeft > 0 ? `Suara · ${soundCooldownLeft} dtk` : "Putar suara"}
              onClick={() => { setSoundMenuOpen((open) => !open); setReactionMenuOpen(false); }}>
              {soundsMuted ? <SpeakerSlashIcon size={22} weight="duotone" aria-hidden="true" /> : <SpeakerHighIcon size={22} weight="duotone" aria-hidden="true" />}
              {soundCooldownLeft > 0 && <i className="table-sound-cooldown">{soundCooldownLeft}</i>}
            </button>
          </div>}
          {visibleSound && <div key={visibleSound.id} className="table-sound-toast" role="status" aria-live="polite">
            <SpeakerHighIcon size={16} weight="fill" aria-hidden="true" /><span><strong>{visibleSound.playerName}</strong> memutar {visibleSound.name}</span>
          </div>}
          {visibleActionNotice && visibleLook?.effect === "smoke" && <div key={visibleActionNotice.id} className="table-smoke-effect" aria-hidden="true">
            {Array.from({ length: 8 }, (_, i) => <i key={i} style={{
              top: `${12 + (i * 13) % 65}%`,
              animationDelay: `${i * .12}s`,
              width: `${32 + (i % 3) * 12}%`,
            }} />)}
          </div>}
          {visibleActionNotice && visibleLook?.effect === "ants" && <div key={visibleActionNotice.id} className="table-ants-effect" aria-hidden="true">
            {Array.from({ length: 14 }, (_, i) => <span className={`table-ant ant-path-${i % 3}`} key={i} style={{
              left: `${8 + (i * 23) % 80}%`, top: `${10 + (i * 17) % 75}%`,
              animationDelay: `${-(i % 5) * .22}s`,
            }}>
              <svg viewBox="0 0 40 48" fill="none">
                <g className="ant-legs" stroke="#21170f" strokeWidth="2.3" strokeLinecap="round">
                  <path d="M17 19 8 13 4 17 M16 25 6 25 2 29 M17 30 8 36 5 41 M23 19 32 13 36 17 M24 25 34 25 38 29 M23 30 32 36 35 41" />
                </g>
                <path d="M17 9 12 3 M23 9 28 3" stroke="#21170f" strokeWidth="2" strokeLinecap="round" />
                <ellipse cx="20" cy="34" rx="7" ry="10" fill="#21170f" />
                <ellipse cx="20" cy="22" rx="4.8" ry="6" fill="#38261a" />
                <circle cx="20" cy="12" r="6.5" fill="#21170f" />
                <circle cx="17.5" cy="10.5" r="1.2" fill="#e9d7b7" />
                <circle cx="22.5" cy="10.5" r="1.2" fill="#e9d7b7" />
              </svg>
            </span>)}
          </div>}
          {!ended && !spectator && <div className="table-action-launcher">
            {actionMenuOpen && <div className="table-action-menu" role="menu" aria-label="Aksi meja">
              {tableActions.map((action) => <button key={action.code} type="button" role="menuitem"
                disabled={actionCooldownLeft > 0 || Boolean(busy)} onClick={() => void triggerTableAction(action.code)}>
                <span aria-hidden="true"><ActionIcon name={action.icon} /></span><span>{action.title}</span>
              </button>)}
              {tableActions.length === 0 && <small>Belum ada aksi meja yang aktif.</small>}
              {actionCooldownLeft > 0 && <small>Bisa dipakai lagi dalam {actionCooldownLeft} dtk</small>}
            </div>}
            <button type="button" className="secondary btn-compact table-action-trigger" aria-expanded={actionMenuOpen}
              aria-label={actionMenuOpen ? "Tutup aksi meja" : "Buka aksi meja"}
              onClick={() => setActionMenuOpen((open) => !open)}>
              <SparkleIcon size={17} weight="duotone" aria-hidden="true" /> Aksi{actionCooldownLeft > 0 ? ` · ${actionCooldownLeft}s` : ""}
            </button>
          </div>}
          {paused && <div className="pause-overlay" role="dialog" aria-modal="true" aria-label="Permainan dijeda">
            <div className="pause-card">
              <span className="pause-kicker">PERMAINAN DIJEDA</span>
              <h2>{pauseOwner?.name ?? "Pemain"} menjeda permainan</h2>
              <p>Permainan akan berjalan otomatis saat waktu jeda habis. Hanya pemain yang menjeda dapat melanjutkan lebih awal.</p>
              <strong className="pause-clock" aria-live="polite">{Math.floor(pauseSeconds / 60)}:{String(pauseSeconds % 60).padStart(2, "0")}</strong>
              {pauseOwnerCanResume && <button type="button" className="primary" onClick={onResume}>Lanjutkan permainan</button>}
            </div>
          </div>}
          {!ended && !preparing && (
            <TurnCornerIndicator
              deadlineAt={publicState.turnDeadlineAt}
              timeoutSec={publicState.turnTimeoutSec ?? 20}
              myTurn={myTurn}
              playerName={current?.name ?? "—"}
              waitingType={current?.waitingType ?? null}
              takeCue={canChooseSource}
              untimed={spectator}
            />
          )}
          {privateView?.observedStockDraw && !ended && (
            <div className="nyaga-cut-in-peek" role="status">
              <div>
                <strong>BUKAAN DECK · MECARI / NYAGA</strong>
                <span>{privateView.observedStockDraw.playerName} mengambil kartu ini</span>
              </div>
              <CardView card={privateView.observedStockDraw.card} className="nyaga-peek-card" />
            </div>
          )}
          {/* Arena: kiri 1 · atas 2 · kanan 1 · tengah piles · bawah = hand di luar */}
          <div className="table-arena" data-opponents={opponentsClockwise.length}>
            <ArenaDiscardDropZone visible={Boolean(dragId && canDiscard && !ended)} />
            {renderSeat("top-left")}
            {renderSeat("top")}
            {renderSeat("top-right")}
            {renderSeat("left")}

            <div className="slot slot-center">
              <div className="center-piles">
                <div className={`pile ${canChooseSource ? "take-cue" : ""}`}>
                  <label>Kocokan · {publicState.stockCount}</label>
                  <div className="pile-stack" ref={stockRef}>
                    <CardView faceDown className="pile-card pile-shadow" />
                    <CardView faceDown className="pile-card" />
                  </div>
                  {!ended && !spectator && (
                    <button
                      type="button"
                      className={`pile-btn ${canChooseSource ? "take-cue-button" : ""}`}
                      disabled={!canChooseSource}
                      onClick={() => void onDraw("stock")}
                    >
                      Ambil
                    </button>
                  )}
                </div>

              </div>

              {(error || lockNotice) && <p className="error-toast" role="alert">{error || lockNotice}</p>}
            </div>

            {renderSeat("right")}
          </div>
          <dialog ref={history} className="discard-history" aria-labelledby="discard-modal-title"
            onClick={e => { if (e.target === e.currentTarget) history.current?.close(); }}>
              <section className="discard-modal">
                <header><div><span>RIWAYAT MEJA</span><h2 id="discard-modal-title">Buangan per pemain</h2></div><button type="button" className="discard-modal-close" onClick={() => history.current?.close()} aria-label="Tutup" title="Tutup" data-tooltip="Tutup"><XIcon size={20} aria-hidden="true" /></button></header>
                <div className="discard-player-list">
                  {filter && <button className="secondary" onClick={() => setFilter(null)}>Semua pemain</button>}
                  {publicState.players.filter(p => !filter || p.id === filter).map((player) => {
                    const pile = publicState.discardPiles[player.id] ?? [];
                    return <section className="discard-player-row" key={player.id}>
                      <div className="discard-player-heading"><strong>{player.name}{player.id === playerId && !spectator ? " (Kamu)" : ""}</strong><span>{pile.length} kartu</span></div>
                      {pile.length ? <div className="discard-small-cards">{[...pile].reverse().map((card, index) => <button type="button" className="discard-small-card" key={card.instanceId} disabled={!canTake || player.id !== previous?.id || card.instanceId !== latestDiscard?.instanceId} onClick={() => { void onDraw("discard", player.id); history.current?.close(); }}><CardView card={card} className="discard-small-card-art" />{index === 0 && <small>TERATAS</small>}</button>)}</div> : <p className="discard-empty-row">Belum ada buangan.</p>}
                    </section>;
                  })}
                </div>
                <footer>{canTake ? "Hanya buangan terakhir pemain sebelumnya yang bisa diambil." : "Kartu buangan bisa dilihat kapan saja."}<button type="button" className="secondary" onClick={() => history.current?.close()}>Tutup</button></footer>
              </section>
          </dialog>

        </div>

        {activeWait && !ended && !dealing && (
          <div className="win-ready-banner" role="status">
            <strong>{activeWait.type.toUpperCase()}{activeWait.lima && " LIMA"}</strong>
            <span>Tunggu {waitTargets.map(baliName).join(" / ")}</span>
          </div>
        )}

        {privateView && !ended && !dealing && (
          <Hand
            cards={privateView.hand}
            playerId={playerId}
            playerName={me?.name ?? "Anda"}
            avatarStyle={me?.avatarStyle}
            avatarSeed={me?.avatarSeed}
            ids={handIds}
            melds={melds}
            discard={playerPile(playerId)}
            selectedId={selectedId}
            onSelect={onSelect}
            handRef={handRef}
            canDiscard={canDiscard}
            isDragging={dragId != null}
            onDiscardSelected={() => {
              if (selectedId) discardCard(selectedId);
            }}
            blockedIds={blockedDiscardIds}
            onOpenPlayer={me ? () => setDetailPlayerId(me.id) : undefined}
          />
        )}

        <DragOverlay dropAnimation={null}>
          {dragCard ? (
            <CardView card={dragCard} className="drag-overlay-card" />
          ) : null}
        </DragOverlay>
      </DndContext>

      {ended && !resultHidden && (showingWinReveal ? (
        <div className="win-overlay win-reveal-overlay" role="status" aria-live="assertive">
          <div className="win-reveal-card">
            <span className="win-reveal-kicker">NYAGA · KARTU COCOK</span>
            <h2>{winner?.name} melihat kartu yang dibutuhkan</h2>
            <CardView card={publicState.winningCard!} className="win-reveal-art" />
            <strong className="win-reveal-card-name">{baliName(publicState.winningCard!.cardId)}</strong>
            <p>{current?.name} mengambil kartu ini dari deck. Mecari atau nyaga langsung menang.</p>
            <span className="win-reveal-countdown">Hasil dalam {revealUntil == null ? 3 : Math.max(1, Math.ceil((revealUntil - winRevealNow) / 1000))}…</span>
            <button type="button" className="win-reveal-skip" onClick={skipWinReveal}>Lihat hasil</button>
          </div>
        </div>
      ) : (
        <div className="win-overlay">
          {winner && <div className="victory-confetti" aria-hidden="true">
            {Array.from({ length: 42 }, (_, i) => <i key={i} style={{
              left: ((i * 37) % 100) + "%",
              animationDelay: (((i * 7) % 22) / 10) + "s",
              animationDuration: (3.2 + ((i * 13) % 20) / 10) + "s",
            }} />)}
          </div>}
          <div className="win-modal win-modal-wide">
            <header className="win-modal-header">
              <div>
                <span className="win-modal-kicker">HASIL PERTANDINGAN</span>
                <h2>
                  {!winner ? "Nyapih · Seri" : spectator ? `${winner.name} Menang!` : winner.id === playerId ? "Anda Menang!" : "Permainan Selesai"}
                </h2>
              </div>
              <div className="win-modal-header-actions">
                {!spectator && <button type="button" className="win-play-again-btn" onClick={() => void handlePlayAgain()} disabled={rematchPending}>
                  {rematchPending ? "Menyiapkan…" : "Main lagi"}
                </button>}
              <button type="button" className="win-modal-close" onClick={spectator ? () => setResultHidden(true) : onLeave} aria-label={spectator ? "Tutup hasil dan lihat meja" : "Tutup hasil dan kembali"} title={spectator ? "Lihat meja" : "Kembali ke meja"} data-tooltip={spectator ? "Lihat meja" : "Kembali ke meja"}>
                <XIcon size={20} aria-hidden="true" />
                </button>
              </div>
            </header>
            {winner && <div className="winner-identity-card">
              <button type="button" className="seat-player-button winner-identity-open" onClick={() => setDetailPlayerId(winner.id)}
                aria-label={`Lihat detail ${winner.name}`} data-tooltip="Detail pemain">
                <PlayerAvatar name={winner.name} {...seatAvatar(winner)} className="winner-identity-avatar" />
              </button>
              <div><span>{winner.id === playerId && !spectator ? "KAMU MENANG" : "PEMENANG MEJA"}</span><strong className="name-with-rank"><span className="name-text">{winner.name}</span><RankBadge rp={winner.rankRp} compact /></strong><small>{publicState.result} · {publicState.result === "Ngandang" ? 2 : 1} poin</small></div>
              <CrownIcon className="winner-crown" size={30} weight="fill" aria-hidden="true" />
            </div>}
            <p>
              {winner ? <strong>{winner.name} · {publicState.result} · {publicState.result === "Ngandang" ? 2 : 1} poin</strong> : "Kocokan habis tanpa pemenang."}
              {winner?.kind === "bot" ? " 🤖" : ""}
            </p>

            {!spectator && rankResult && <RankResultBanner result={rankResult} />}

            {nyagaObservedWin && publicState.winningCard && (
              <div className="win-reason-banner">
                <strong>Alasan menang · Nyaga</strong>
                <span>{winner?.name} melihat {current?.name} mengambil <b>{baliName(publicState.winningCard.cardId)}</b> dari deck. Kartu itu melengkapi susunan nyaga.</span>
              </div>
            )}

            {publicState.winningCard && (
              <div className="winning-card-banner">
                <span>Kartu penentu</span>
                <CardView
                  card={publicState.winningCard}
                  className="mini reveal winning-card-face"
                />
                <span className="hint">
                  Group terakhir dilengkapi kartu ini
                </span>
              </div>
            )}

            <details className="reveal-all win-collapse">
              <summary><span>Kartu pemain</span><small>{publicState.players.length} pemain</small><CaretDownIcon size={16} weight="bold" aria-hidden="true" /></summary>
              {publicState.players.map((p) => {
                const melds = publicState.revealedMelds?.[p.id] ?? null;
                const cards = publicState.revealedHands?.[p.id] ?? [];
                const isWinner = p.id === publicState.winnerId;
                return (
                  <div
                    key={p.id}
                    className={`reveal-row ${isWinner ? "is-winner" : ""}`}
                  >
                    <div className="reveal-row-head">
                      <button type="button" className="player-name-with-avatar seat-player-button reveal-row-name" onClick={() => setDetailPlayerId(p.id)}
                        aria-label={`Lihat detail ${p.name}`} data-tooltip="Detail pemain">
                        <PlayerAvatar name={p.name} {...seatAvatar(p)} className="lobby-player-avatar" />
                        {p.name}
                        {p.id === playerId && !spectator ? " (Anda)" : ""}
                        {p.kind === "bot" && <RobotIcon size={15} weight="duotone" aria-label="Bot" />}
                        {isWinner && <CrownIcon size={15} weight="fill" aria-label="Pemenang" />}
                        <RankBadge rp={p.rankRp} compact />
                      </button>
                      <span className="hint">
                        {melds
                          ? `${melds.length} group`
                          : `${cards.length} kartu`}
                      </span>
                    </div>
                    {melds && melds.length > 0 ? (
                      <div className="meld-groups">
                        {melds.map((m, i) => (
                          <MeldGroupView
                            key={`${p.id}-${m.key}-${i}`}
                            meld={m}
                            index={i}
                            winningCardId={
                              isWinner
                                ? publicState.winningCard?.instanceId ?? null
                                : null
                            }
                          />
                        ))}
                      </div>
                    ) : (
                      <div className="reveal-row-cards">
                        {cards.map((c) => (
                          <CardView
                            key={c.instanceId}
                            card={c}
                            className="mini reveal"
                          />
                        ))}
                        {cards.length === 0 && (
                          <span className="hint">—</span>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </details>

            {publicState.revealedStock && <details className="reveal-all win-collapse">
              <summary><span>Sisa kartu belum diambil</span><small>{publicState.revealedStock.length} kartu</small><CaretDownIcon size={16} weight="bold" aria-hidden="true" /></summary>
              <div className="reveal-row">
                {publicState.revealedStock.length > 0 ? <>
                  <p className="hint stock-left-hint">Urut dari kartu yang akan dibuka berikutnya.</p>
                  <div className="reveal-row-cards">
                    {publicState.revealedStock.map((c) => <CardView key={c.instanceId} card={c} className="mini reveal" />)}
                  </div>
                </> : <span className="hint">Kocokan sudah habis.</span>}
              </div>
            </details>}

            <div className="row win-modal-actions" style={{ justifyContent: "center", marginTop: 12 }}>
              {spectator
                ? <button type="button" onClick={() => setResultHidden(true)}>Lihat meja</button>
                : <button type="button" onClick={() => setShareOpen(true)}>Bagikan hasil</button>}
              <button type="button" className="secondary" onClick={onLeave}>{spectator ? "Kembali" : "Keluar"}</button>
            </div>
          </div>
        </div>
      ))}
      {ended && rankUp && !showingWinReveal && <RankUpOverlay result={rankUp} onClose={() => setRankUp(null)} />}
      {detailPlayer && <GamePlayerModal player={detailPlayer} isSelf={!spectator && detailPlayer.id === playerId}
        isWinner={ended && detailPlayer.id === publicState.winnerId} onClose={closePlayerDetail} />}
      {ended && shareOpen && <ShareSheet title="Bagikan hasil pertandingan" status={resultShare} onClose={() => setShareOpen(false)} onClaimSharePoints={onClaimSharePoints} />}
      {ended && !spectator && rematchInvite && (
        <div className="rematch-invite-overlay" role="dialog" aria-modal="true" aria-labelledby="rematch-invite-title">
          <div className="rematch-invite-card">
            <span className="win-modal-kicker">AJAKAN MAIN LAGI</span>
            <h2 id="rematch-invite-title">{rematchInvite.fromName} mengajak rematch</h2>
            <p>{rematchInvite.roomName ? "Masuk ke meja baru ‘" + rematchInvite.roomName + "’?" : "Masuk ke room baru bersama pemain dari pertandingan ini?"}</p>
            {error && <p className="error-toast">{error}</p>}
            <div className="row rematch-invite-actions">
              <button type="button" onClick={onAcceptRematch}>Terima &amp; masuk</button>
              <button type="button" className="secondary" onClick={onDeclineRematch}>Tidak dulu</button>
            </div>
          </div>
        </div>
      )}
    </div>
    {roomSkinOpen && <div className="community-modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setRoomSkinOpen(false); }}>
      <section className="community-player-modal room-skin-modal" role="dialog" aria-modal="true" aria-labelledby="room-skin-title">
        <button type="button" className="community-modal-close" aria-label="Tutup" onClick={() => setRoomSkinOpen(false)}><XIcon size={20} /></button>
        <span className="rd-label">KOSMETIK MEJA</span>
        <h2 id="room-skin-title">Atur tampilan bersama</h2>
        <p>Skin yang dipilih akan terlihat oleh semua pemain di meja.</p>
        <div className="room-skin-tabs" role="tablist" aria-label="Jenis skin">
          {controlsCardBack && <button type="button" role="tab" aria-selected={roomSkinKind === "card_back"} className={roomSkinKind === "card_back" ? "is-active" : ""} onClick={() => void openRoomSkinPicker("card_back")}>Cover kartu</button>}
          {controlsTableSkin && <button type="button" role="tab" aria-selected={roomSkinKind === "table"} className={roomSkinKind === "table" ? "is-active" : ""} onClick={() => void openRoomSkinPicker("table")}>Meja</button>}
        </div>
        {roomSkinError && <p className="rd-notice" role="alert">{roomSkinError}</p>}
        <div className="room-skin-options">
          <button type="button" className="room-skin-option room-skin-default" disabled={roomSkinBusy} onClick={() => void equipRoomSkin(null)}>
            <span aria-hidden="true">✦</span><strong>Default</strong><small>Kembali ke tampilan asli</small>
          </button>
          {roomSkinChoices.map((item) => <button type="button" key={item.item_code} className="room-skin-option" disabled={roomSkinBusy} onClick={() => void equipRoomSkin(item.item_code)}>
            {storeImageUrl(item.image_path) ? <img src={storeImageUrl(item.image_path)!} alt="" /> : <span aria-hidden="true">✦</span>}
            <strong>{item.name}</strong>
          </button>)}
          {!roomSkinError && roomSkinChoices.length === 0 && <p className="room-skin-empty">Belum ada skin dimiliki. Koleksi skin bisa dilihat di Store.</p>}
        </div>
      </section>
    </div>}
    </>
  );
}

function meldLabel(m: RevealedMeld): string {
  if (m.kind === "soca") return "Soca";
  return m.kind === "serigat-dua" ? "Serigat dua" : "Serigat telu";
}

function MeldGroupView({
  meld,
  index,
  winningCardId,
}: {
  meld: RevealedMeld;
  index: number;
  winningCardId: string | null;
}) {
  return (
    <div
      className={`meld-group ${meld.isWinningGroup ? "meld-winning" : ""}`}
    >
      <div className="meld-group-label">
        {meld.isWinningGroup ? (
          <span className="meld-win-tag">Grup penentu</span>
        ) : (
          <span>
            Group {index + 1} · {meldLabel(meld)}
          </span>
        )}
      </div>
      <div className="meld-group-cards">
        {meld.cards.map((c) => {
          const isWinCard = winningCardId === c.instanceId;
          return (
            <div
              key={c.instanceId}
              className={`meld-card-slot ${isWinCard ? "is-win-card" : ""}`}
            >
              <CardView
                card={c}
                className={`mini reveal ${isWinCard ? "win-card-glow" : ""}`}
              />
              {isWinCard && <span className="win-card-badge">BARU</span>}
            </div>
          );
        })}
      </div>
    </div>
  );
}

function rankReasonLabels(rules: PublicSettings): Record<string, string> {
  return {
    first_win: `Menang pertama hari ini ×${rules.rp_first_win_multiplier}`,
    loss_protected: "Kalah tanpa potongan RP di rank ini",
    mecari: `+${rules.rp_mecari_bonus} sempat Mecari`,
    nyaga: `+${rules.rp_nyaga_bonus} sempat Nyaga`,
    repeat_opponents: `Lawan sama lebih dari ${rules.rp_repeat_limit}× hari ini: poin dibagi dua`,
    left: `−${rules.rp_leave_penalty} terputus lebih dari ${Math.round(rules.leave_penalty_after_sec / 60)} menit`,
  };
}

/** "+40 RP · Mas II → Mas I" on the result screen. */
function RankResultBanner({ result }: { result: RankMatchResult }) {
  const labels = rankReasonLabels(usePublicSettings());
  if (!result.ranked) {
    if (result.reasons.includes("legacy")) return null;
    return <div className="rank-result is-unranked" role="status">
      <span>{result.reasons.includes("guest")
        ? "Masuk dengan akun Google agar pertandingan dihitung untuk Poin Rank."
        : "Pertandingan ini tidak dihitung untuk Poin Rank."}</span>
    </div>;
  }
  const before = rankOf(result.rpBefore ?? 0);
  const after = rankOf(result.rpAfter ?? 0);
  const changed = before.label !== after.label;
  const tone = result.delta > 0 ? "is-up" : result.delta < 0 ? "is-down" : "is-flat";
  const notes = result.reasons.map((reason) => labels[reason]).filter(Boolean);
  return <div className={`rank-result ${tone}`} role="status">
    <strong className="rank-result-delta">{result.delta > 0 ? "+" : ""}{result.delta} RP</strong>
    <span className="rank-result-tier">
      {changed ? <><RankBadge rp={before.rp} /> <span aria-hidden="true">→</span> <RankBadge rp={after.rp} /></> : <RankBadge rp={after.rp} />}
      <small>{after.rp.toLocaleString("id-ID")} RP{after.nextAt != null ? ` · ${(after.nextAt - after.rp).toLocaleString("id-ID")} lagi ke berikutnya` : ""}</small>
    </span>
    {notes.length > 0 && <ul className="rank-result-notes">{notes.map((note) => <li key={note}>{note}</li>)}</ul>}
  </div>;
}
