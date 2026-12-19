import { useEffect, useMemo, useState } from "react";
import type { ReactNode } from "react";
import { isInviteExpired } from "../lib/invites";
import { formatBaliDate, lastDayOf, periodBounds, seasonName, timeLeftLabel, type RankPeriod } from "../lib/season";
import { ArrowClockwiseIcon, CalendarBlankIcon, CheckIcon, HourglassMediumIcon, MagnifyingGlassIcon, MapPinIcon, TrophyIcon, UserPlusIcon, UsersIcon, UsersThreeIcon, XIcon } from "@phosphor-icons/react";
import { RdHeader } from "./redesign/Decor";
import { supabase } from "../lib/supabase";
import { PlayerAvatar } from "./PlayerAvatar";
import { RankBadge } from "./RankBadge";

type Period = RankPeriod;
type PublicPlayer = {
  player_id: string; player_code: string; display_name: string; avatar_style?: string; avatar_seed?: string; matches: number;
  wins: number; losses?: number; draws?: number; points?: number; friend_state?: string; requested_by_me?: boolean;
  place?: number; ngandang?: number; ngambah?: number; online_matches?: number; offline_matches?: number;
  location_region?: string; distance_band?: string;
  /** Current season Poin Rank (null for guests) and equipped avatar frame. */
  rank_rp?: number | null; frame_code?: string | null;
};
type FriendRow = { friend_id: string; player_code: string; display_name: string; avatar_style?: string; avatar_seed?: string; status: "pending" | "accepted"; requested_by: string; created_at: string };
export type GameInviteRow = { invite_id: string; from_user: string; player_code: string; display_name: string; room_code: string; room_name: string; created_at: string };

const BALI_REGIONS = ["Denpasar", "Badung", "Gianyar", "Tabanan", "Bangli", "Klungkung", "Karangasem", "Buleleng", "Jembrana"];
const PERIODS: { id: Period; label: string }[] = [
  { id: "daily", label: "Harian" }, { id: "monthly", label: "Bulanan" }, { id: "quarterly", label: "3 Bulanan" },
];
const PERIOD_RULE: Record<Period, string> = {
  daily: "Peringkat menurut jumlah menang hari ini melawan pemain lain.",
  monthly: "Peringkat menurut jumlah menang bulan ini melawan pemain lain.",
  quarterly: "Peringkat menurut Poin Rank musim ini. Hasil musim disimpan, lalu RP turun ke separuh setiap 3 bulan.",
};

/** Start, end and time left of the selected ranking period, in Bali time. */
function PeriodBanner({ period }: { period: Period }) {
  const { start, end } = periodBounds(period);
  const last = lastDayOf(end);
  const range = period === "daily" ? formatBaliDate(start)
    : `${formatBaliDate(start, start.getUTCFullYear() !== last.getUTCFullYear())} – ${formatBaliDate(last)}`;
  return <div className="rd-period-banner" role="note">
    <CalendarBlankIcon size={18} aria-hidden="true" />
    <div>
      <strong>{period === "quarterly" ? `${seasonName()} · ${range}` : range}</strong>
      <small>{PERIOD_RULE[period]}</small>
    </div>
    <span className="rd-period-left"><HourglassMediumIcon size={14} aria-hidden="true" />Berakhir {timeLeftLabel(end)}</span>
  </div>;
}

export function CommunityPage({ friendPresence, watchFriends, onJoinInvite, onInviteFriend }: {
  onClose: () => void;
  friendPresence: Record<string, boolean>;
  watchFriends: (ids: string[]) => void;
  onJoinInvite: (invite: GameInviteRow) => Promise<boolean>;
  onInviteFriend: (friendId: string) => Promise<{ ok: boolean; error?: string }>;
}) {
  const [tab, setTab] = useState<"leaderboard" | "friends" | "nearby">("friends");
  const [period, setPeriod] = useState<Period>("daily");
  const [searchText, setSearchText] = useState("");
  const [searchResults, setSearchResults] = useState<PublicPlayer[]>([]);
  const [leaderboard, setLeaderboard] = useState<PublicPlayer[]>([]);
  const [friends, setFriends] = useState<FriendRow[]>([]);
  const [leaderboardRefresh, setLeaderboardRefresh] = useState(0);
  const [invites, setInvites] = useState<GameInviteRow[]>([]);
  const [selected, setSelected] = useState<PublicPlayer | null>(null);
  const [selectedLoading, setSelectedLoading] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [loadingBoard, setLoadingBoard] = useState(true);
  const [loadingFriends, setLoadingFriends] = useState(true);
  const [currentUserId, setCurrentUserId] = useState("");
  const [nearbyPlayers, setNearbyPlayers] = useState<PublicPlayer[]>([]);
  const [nearbyRegion, setNearbyRegion] = useState("");
  const [nearbyOnly, setNearbyOnly] = useState(false);
  const [nearbyLoading, setNearbyLoading] = useState(false);
  const [invitingId, setInvitingId] = useState<string | null>(null);

  useEffect(() => {
    void supabase?.auth.getUser().then(({ data }) => setCurrentUserId(data.user?.id ?? ""));
  }, []);

  const refreshFriends = async () => {
    if (!supabase) { setLoadingFriends(false); return; }
    const [{ data, error }, { data: pendingInvites, error: inviteError }] = await Promise.all([
      supabase.rpc("get_my_friends"), supabase.rpc("get_my_game_invites"),
    ]);
    setLoadingFriends(false);
    if (error || inviteError) {
      setNotice(error?.message ?? inviteError?.message ?? "Daftar teman gagal dimuat.");
      return;
    }
    const rows = (data ?? []) as FriendRow[];
    setFriends(rows);
    setInvites((pendingInvites ?? []) as GameInviteRow[]);
    watchFriends(rows.filter((friend) => friend.status === "accepted").map((friend) => friend.friend_id));
  };

  useEffect(() => {
    if (tab !== "leaderboard") return;
    let alive = true;
    setLoadingBoard(true);
    if (!supabase) { setLoadingBoard(false); setNotice("Akun komunitas belum tersedia."); return; }
    void supabase.rpc("get_public_leaderboard", { p_period: period }).then(({ data, error }) => {
      if (!alive) return;
      if (error) setNotice(error.message);
      else setLeaderboard((data ?? []) as PublicPlayer[]);
      setLoadingBoard(false);
    });
    return () => { alive = false; };
  }, [tab, period, leaderboardRefresh]);

  useEffect(() => {
    if (tab !== "nearby" || !supabase) return;
    let alive = true;
    setNearbyLoading(true);
    void supabase.rpc("search_community_players", { p_region: nearbyRegion || null, p_nearby: nearbyOnly }).then(({ data, error }) => {
      if (!alive) return;
      if (error) setNotice(error.message);
      else setNearbyPlayers((data ?? []) as PublicPlayer[]);
      setNearbyLoading(false);
    });
    return () => { alive = false; };
  }, [tab, nearbyRegion, nearbyOnly, leaderboardRefresh]);

  useEffect(() => {
    const query = searchText.trim();
    if (query.length < 2 || !supabase) { setSearchResults([]); return; }
    let alive = true;
    const timer = window.setTimeout(() => {
      void supabase!.rpc("search_public_players", { p_query: query }).then(({ data, error }) => {
        if (!alive) return;
        if (error) setNotice(error.message);
        else setSearchResults((data ?? []) as PublicPlayer[]);
      });
    }, 280);
    return () => { alive = false; window.clearTimeout(timer); };
  }, [searchText]);

  useEffect(() => {
    if (tab === "friends") void refreshFriends();
    else watchFriends([]);
    return () => watchFriends([]);
  }, [tab]);

  const [clock, setClock] = useState(() => Date.now());
  useEffect(() => {
    if (!invites.length) return;
    const timer = window.setInterval(() => setClock(Date.now()), 15_000);
    return () => window.clearInterval(timer);
  }, [invites.length]);
  const liveInvites = useMemo(() => invites.filter((invite) => !isInviteExpired(invite.created_at, clock)), [invites, clock]);
  const acceptedFriends = useMemo(() => friends.filter((friend) => friend.status === "accepted"), [friends]);
  const onlineFriends = useMemo(() => acceptedFriends.filter((friend) => friendPresence[friend.friend_id]), [acceptedFriends, friendPresence]);
  const offlineFriends = useMemo(() => acceptedFriends.filter((friend) => !friendPresence[friend.friend_id]), [acceptedFriends, friendPresence]);
  const incomingRequests = useMemo(() => friends.filter((friend) => friend.status === "pending" && friend.requested_by !== currentUserId), [friends, currentUserId]);
  const outgoingRequests = useMemo(() => friends.filter((friend) => friend.status === "pending" && friend.requested_by === currentUserId), [friends, currentUserId]);

  async function loadSelected(player: PublicPlayer) {
    setSelectedLoading(true);
    setSelected(player);
    if (supabase) {
      const { data, error } = await supabase.rpc("get_public_player_stats", { p_player_id: player.player_id });
      if (error) setNotice(error.message);
      else if (data?.[0]) setSelected({ ...player, ...data[0] } as PublicPlayer);
    }
    setSelectedLoading(false);
  }

  async function mutateFriend(action: "add" | "accept" | "decline" | "remove", friendId: string) {
    if (!supabase) return;
    setNotice(null);
    const result = action === "add"
      ? await supabase.rpc("send_friend_request", { p_player_id: friendId })
      : action === "remove"
        ? await supabase.rpc("remove_friend", { p_player_id: friendId })
        : await supabase.rpc("answer_friend_request", { p_player_id: friendId, p_accept: action === "accept" });
    if (result.error) setNotice(result.error.message);
    else {
      setNotice(action === "add" ? "Permintaan teman terkirim." : action === "accept" ? "Teman berhasil ditambahkan." : action === "decline" ? "Permintaan dihapus." : "Teman dihapus.");
      await refreshFriends();
      if (selected) {
        if (action === "remove") setSelected(null);
        else {
          const { data } = await supabase.rpc("get_public_player_stats", { p_player_id: selected.player_id });
          if (data?.[0]) setSelected({ ...selected, ...data[0] } as PublicPlayer);
        }
      }
      if (searchText.trim().length >= 2) {
        const { data } = await supabase.rpc("search_public_players", { p_query: searchText.trim() });
        setSearchResults((data ?? []) as PublicPlayer[]);
      }
    }
  }

  async function answerInvite(invite: GameInviteRow, accept: boolean) {
    if (!supabase) return;
    if (accept && !await onJoinInvite(invite)) { setNotice("Tidak bisa bergabung. Periksa kode meja dan coba lagi."); return; }
    const { error } = await supabase.rpc("answer_friend_game_invite", { p_invite_id: invite.invite_id, p_accept: accept });
    if (error) setNotice(error.message);
    else if (accept) setInvites((items) => items.filter((item) => item.invite_id !== invite.invite_id));
    else { setInvites((items) => items.filter((item) => item.invite_id !== invite.invite_id)); setNotice("Undangan ditolak."); }
  }

  async function ajakMain(friendId: string) {
    setInvitingId(friendId);
    setNotice(null);
    const result = await onInviteFriend(friendId);
    setInvitingId(null);
    if (!result.ok) setNotice(result.error ?? "Undangan gagal dikirim.");
  }

  const renderFriendAction = (player: PublicPlayer) => {
    if (player.friend_state === "friend") return <button type="button" className="rd-btn rd-btn-outline rd-btn-sm" disabled>Teman <CheckIcon size={14} aria-hidden="true" /></button>;
    if (player.friend_state === "pending_received") return <button type="button" className="rd-btn rd-btn-primary rd-btn-sm" onClick={(event) => { event.stopPropagation(); void mutateFriend("accept", player.player_id); }}>Terima</button>;
    if (player.friend_state === "pending_sent") return <span className="rd-pending-label">Terkirim</span>;
    return <button type="button" className="rd-btn rd-btn-primary rd-btn-sm" onClick={(event) => { event.stopPropagation(); void mutateFriend("add", player.player_id); }}><UserPlusIcon size={15} aria-hidden="true" />Tambah</button>;
  };
  const ajakButton = (friend: FriendRow) => <button type="button" className="rd-btn rd-btn-primary rd-btn-sm" disabled={invitingId !== null} onClick={() => void ajakMain(friend.friend_id)}>
    <UserPlusIcon size={15} aria-hidden="true" />{invitingId === friend.friend_id ? "Mengajak…" : "Ajak Main"}
  </button>;
  const selectFriend = (friend: FriendRow) => void loadSelected({ player_id: friend.friend_id, player_code: friend.player_code, display_name: friend.display_name, avatar_style: friend.avatar_style, avatar_seed: friend.avatar_seed, matches: 0, wins: 0, friend_state: "friend" });
  const refreshTab = () => tab === "friends" ? void refreshFriends() : setLeaderboardRefresh((value) => value + 1);

  return <main className="rd-page rd-community">
    <RdHeader
      icon={<UsersIcon size={26} />}
      title="Komunitas"
      subtitle="Temukan teman, ajak main, dan ikuti aktivitas."
      action={<button className="rd-icon-btn" type="button" onClick={refreshTab} aria-label="Muat ulang" title="Muat ulang" data-tooltip="Muat ulang"><ArrowClockwiseIcon size={20} aria-hidden="true" /></button>}
    />
    <nav className="rd-seg" aria-label="Menu komunitas">
      <button type="button" className={tab === "friends" ? "is-active" : ""} aria-pressed={tab === "friends"} onClick={() => setTab("friends")}><UsersIcon size={17} aria-hidden="true" />Teman</button>
      <button type="button" className={tab === "leaderboard" ? "is-active" : ""} aria-pressed={tab === "leaderboard"} onClick={() => setTab("leaderboard")}><TrophyIcon size={17} aria-hidden="true" />Peringkat</button>
      <button type="button" className={tab === "nearby" ? "is-active" : ""} aria-pressed={tab === "nearby"} onClick={() => setTab("nearby")}><MapPinIcon size={17} aria-hidden="true" />Sekitar</button>
    </nav>
    <section className="rd-search" aria-label="Cari pemain">
      <label className="rd-input">
        <MagnifyingGlassIcon size={19} aria-hidden="true" />
        <span className="rd-visually-hidden">Cari pemain</span>
        <input id="community-player-search" type="search" value={searchText} onChange={(event) => setSearchText(event.target.value)} placeholder="Cari pemain (nama atau kode)…" autoComplete="off" />
      </label>
      {searchText.trim().length === 1 && <small className="rd-hint">Ketik minimal 2 karakter.</small>}
      {searchText.trim().length >= 2 && <div className="rd-list">
        {searchResults.length ? searchResults.map((player) => <article key={player.player_id} className="rd-list-item is-clickable" onClick={() => void loadSelected(player)}>
          <PlayerAvatar name={player.display_name || "Pemain Ceki"} avatar_style={player.avatar_style} avatar_seed={player.avatar_seed} className="rd-list-avatar" />
          <div className="rd-list-text"><strong>{player.display_name || "Pemain Ceki"}</strong><small>{player.player_code} · {player.wins} menang</small></div>
          <div className="rd-row-actions">{renderFriendAction(player)}</div>
        </article>) : <p className="rd-hint">Belum ada pemain yang cocok.</p>}
      </div>}
    </section>

    {notice && <p className="rd-notice" role="status">{notice}<button type="button" onClick={() => setNotice(null)} aria-label="Tutup pemberitahuan" title="Tutup pemberitahuan" data-tooltip="Tutup pemberitahuan"><XIcon size={16} aria-hidden="true" /></button></p>}

    {tab === "leaderboard" ? <section className="rd-section">
      <div className="rd-chips" role="group" aria-label="Periode papan peringkat">
        {PERIODS.map((item) => <button key={item.id} type="button" className={period === item.id ? "is-active" : ""} aria-pressed={period === item.id} onClick={() => setPeriod(item.id)}>{item.label}</button>)}
      </div>
      <PeriodBanner period={period} />
      {loadingBoard ? <div className="rd-empty-card">Memuat peringkat…</div> : leaderboard.length ? <ol className="rd-list">
        {leaderboard.map((player) => <li key={player.player_id} className="rd-list-item is-clickable" onClick={() => void loadSelected(player)}>
          <span className={`rd-rank rank-${player.place}`}>{player.place}</span>
          <PlayerAvatar name={player.display_name || "Pemain Ceki"} avatar_style={player.avatar_style} avatar_seed={player.avatar_seed} frame={player.frame_code} rank_rp={player.rank_rp} className="rd-list-avatar" />
          <div className="rd-list-text"><strong className="name-with-rank"><span className="name-text">{player.display_name || "Pemain Ceki"}</span><RankBadge rp={player.rank_rp} place={period === "quarterly" ? player.place : null} compact /></strong><small>{player.player_code}</small></div>
          {period === "quarterly"
            ? <span className="rd-score"><strong>{Number(player.points ?? 0).toLocaleString("id-ID")}</strong><small>RP · {player.wins} menang</small></span>
            : <span className="rd-score"><strong>{player.wins}</strong><small>menang · {player.matches} main</small></span>}
        </li>)}
      </ol> : <div className="rd-empty-card"><TrophyIcon size={28} aria-hidden="true" /><strong>Belum ada hasil di periode ini.</strong><span>Selesaikan pertandingan untuk masuk papan peringkat.</span></div>}
    </section> : tab === "nearby" ? <section className="rd-section">
      <div className="rd-filter-row">
        <label className="rd-select"><span>Daerah</span><select value={nearbyRegion} onChange={(event) => setNearbyRegion(event.target.value)}><option value="">Semua daerah</option>{BALI_REGIONS.map((region) => <option key={region}>{region}</option>)}</select></label>
        <label className="rd-check"><input type="checkbox" checked={nearbyOnly} onChange={(event) => setNearbyOnly(event.target.checked)} />Terdekat dari lokasiku</label>
      </div>
      {nearbyLoading ? <div className="rd-empty-card">Mencari pemain…</div> : nearbyPlayers.length ? <div className="rd-list">{nearbyPlayers.map((player) => <article key={player.player_id} className="rd-list-item is-clickable" onClick={() => void loadSelected(player)}>
        <PlayerAvatar name={player.display_name || "Pemain Ceki"} avatar_style={player.avatar_style} avatar_seed={player.avatar_seed} className="rd-list-avatar" />
        <div className="rd-list-text"><strong>{player.display_name || "Pemain Ceki"}</strong><small><MapPinIcon size={12} aria-hidden="true" /> {player.location_region}{player.distance_band ? ` · ${player.distance_band}` : ""} · {player.wins} menang</small></div>
        <div className="rd-row-actions">{renderFriendAction(player)}</div>
      </article>)}</div> : <div className="rd-empty-card"><MapPinIcon size={28} aria-hidden="true" /><strong>Belum ada pemain untuk pilihan ini.</strong><span>Pilih daerah di Profil, atau coba daerah lain.</span></div>}
    </section> : <section className="rd-section">
      {liveInvites.length > 0 && <div className="rd-group">
        <h2 className="rd-section-label"><i className="is-gold" />Undangan Meja ({liveInvites.length})</h2>
        {liveInvites.map((invite) => <article key={invite.invite_id} className="rd-list-item">
          <span className="rd-icon-circle"><UsersThreeIcon size={19} aria-hidden="true" /></span>
          <div className="rd-list-text"><strong>{invite.display_name}</strong><small>{invite.room_name} · Meja {invite.room_code}</small></div>
          <div className="rd-row-actions"><button type="button" className="rd-btn rd-btn-primary rd-btn-sm" onClick={() => void answerInvite(invite, true)}>Gabung</button><button type="button" className="rd-btn rd-btn-outline rd-btn-sm" onClick={() => void answerInvite(invite, false)}>Tolak</button></div>
        </article>)}
      </div>}
      {incomingRequests.length > 0 && <div className="rd-group">
        <h2 className="rd-section-label"><i className="is-gold" />Permintaan Masuk ({incomingRequests.length})</h2>
        {incomingRequests.map((friend) => <FriendItem key={friend.friend_id} friend={friend} actions={<><button type="button" className="rd-btn rd-btn-primary rd-btn-sm" onClick={() => void mutateFriend("accept", friend.friend_id)}>Terima</button><button type="button" className="rd-btn rd-btn-outline rd-btn-sm" onClick={() => void mutateFriend("decline", friend.friend_id)}>Tolak</button></>} />)}
      </div>}
      {loadingFriends ? <div className="rd-empty-card">Memuat teman…</div> : acceptedFriends.length ? <>
        <div className="rd-group">
          <h2 className="rd-section-label"><i className="is-online" />Teman Online ({onlineFriends.length})</h2>
          {onlineFriends.length ? onlineFriends.map((friend) => <FriendItem key={friend.friend_id} friend={friend} online onSelect={() => selectFriend(friend)} actions={ajakButton(friend)} />) : <p className="rd-hint">Belum ada teman yang online.</p>}
        </div>
        {offlineFriends.length > 0 && <div className="rd-group">
          <h2 className="rd-section-label"><i />Teman Offline ({offlineFriends.length})</h2>
          {offlineFriends.map((friend) => <FriendItem key={friend.friend_id} friend={friend} online={false} onSelect={() => selectFriend(friend)} actions={ajakButton(friend)} />)}
        </div>}
      </> : <div className="rd-empty-card"><UsersIcon size={28} aria-hidden="true" /><strong>Belum ada teman.</strong><span>Cari pemain dengan nama atau kode CEKI di atas.</span></div>}
      {outgoingRequests.length > 0 && <div className="rd-group">
        <h2 className="rd-section-label"><i />Permintaan Terkirim</h2>
        {outgoingRequests.map((friend) => <FriendItem key={friend.friend_id} friend={friend} actions={<span className="rd-pending-label">Menunggu</span>} />)}
      </div>}
    </section>}

    {selected && <PlayerDetailModal player={selected} loading={selectedLoading} onClose={() => setSelected(null)} action={<>
      {renderFriendAction(selected)}
      {selected.friend_state === "friend" && <button type="button" className="rd-btn rd-btn-outline rd-btn-sm" onClick={() => void mutateFriend("remove", selected.player_id)}>Hapus teman</button>}
    </>} />}
  </main>;
}

function FriendItem({ friend, online, actions, onSelect }: { friend: FriendRow; online?: boolean; actions: ReactNode; onSelect?: () => void }) {
  return <article className={`rd-list-item ${onSelect ? "is-clickable" : ""}`} onClick={onSelect}>
    <span className="rd-avatar-wrap">
      <PlayerAvatar name={friend.display_name || "Pemain Ceki"} avatar_style={friend.avatar_style} avatar_seed={friend.avatar_seed} className="rd-list-avatar" />
      {online !== undefined && <i className={`rd-presence ${online ? "is-online" : ""}`} />}
    </span>
    <div className="rd-list-text">
      <strong>{friend.display_name || "Pemain Ceki"}</strong>
      {online !== undefined ? <small className={`rd-presence-label ${online ? "is-online" : ""}`}><i />{online ? "Online" : "Offline"}</small> : <small>{friend.player_code}</small>}
    </div>
    <div className="rd-row-actions" onClick={(event) => event.stopPropagation()}>{actions}</div>
  </article>;
}

function PlayerIdentity({ code, name, avatarStyle, avatarSeed, frame, rankRp }: { code: string; name: string; avatarStyle?: string; avatarSeed?: string; frame?: string | null; rankRp?: number | null }) {
  return <div className="community-identity"><PlayerAvatar name={name || "Pemain Ceki"} avatar_style={avatarStyle} avatar_seed={avatarSeed} frame={frame} rank_rp={rankRp} /><span><strong className="name-with-rank"><span className="name-text">{name || "Pemain Ceki"}</span><RankBadge rp={rankRp} compact /></strong><small>{code}</small></span></div>;
}

/** Choose friends before a room exists; invites are sent right after the room is created. */
export function FriendPickerModal({ selected, onClose, onConfirm, friendPresence, watchFriends }: {
  selected: string[];
  onClose: () => void;
  onConfirm: (ids: string[]) => void;
  friendPresence: Record<string, boolean>;
  watchFriends: (ids: string[]) => void;
}) {
  const [friends, setFriends] = useState<FriendRow[]>([]);
  const [picked, setPicked] = useState<string[]>(selected);
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState<string | null>(null);
  useEffect(() => {
    if (!supabase) { setLoading(false); setNotice("Akun teman belum tersedia."); return; }
    let alive = true;
    void supabase.rpc("get_my_friends").then(({ data, error }) => {
      if (!alive) return;
      if (error) setNotice(error.message);
      const rows = ((data ?? []) as FriendRow[]).filter((friend) => friend.status === "accepted");
      setFriends(rows);
      watchFriends(rows.map((friend) => friend.friend_id));
      setLoading(false);
    });
    return () => { alive = false; watchFriends([]); };
  }, []);
  const toggle = (id: string) => setPicked((items) => items.includes(id) ? items.filter((item) => item !== id) : [...items, id]);
  return <div className="community-modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
    <section className="community-player-modal friend-invite-modal" role="dialog" aria-modal="true" aria-labelledby="friend-picker-title">
      <button className="community-modal-close" type="button" onClick={onClose} aria-label="Tutup" title="Tutup" data-tooltip="Tutup"><XIcon size={20} aria-hidden="true" /></button>
      <span className="home-eyebrow">BUAT MEJA</span><h2 id="friend-picker-title">Pilih teman</h2><p>Undangan dikirim otomatis setelah meja dibuat.</p>
      {notice && <p className="community-notice" role="status">{notice}</p>}
      <div className="rd-list rd-picker-list">{loading ? <p className="rd-hint">Memuat teman…</p> : friends.length ? friends.map((friend) => {
        const isPicked = picked.includes(friend.friend_id);
        return <label key={friend.friend_id} className={`rd-list-item is-clickable ${isPicked ? "is-picked" : ""}`}>
          <span className="rd-avatar-wrap"><PlayerAvatar name={friend.display_name} avatar_style={friend.avatar_style} avatar_seed={friend.avatar_seed} className="rd-list-avatar" /><i className={`rd-presence ${friendPresence[friend.friend_id] ? "is-online" : ""}`} /></span>
          <div className="rd-list-text"><strong>{friend.display_name}</strong><small className={`rd-presence-label ${friendPresence[friend.friend_id] ? "is-online" : ""}`}><i />{friendPresence[friend.friend_id] ? "Online" : "Offline"}</small></div>
          <input type="checkbox" className="rd-checkbox" checked={isPicked} onChange={() => toggle(friend.friend_id)} />
        </label>;
      }) : <div className="rd-empty-card">Tambah teman lebih dulu dari menu Komunitas.</div>}</div>
      <div className="community-modal-actions">
        <button type="button" className="secondary" onClick={onClose}>Batal</button>
        <button type="button" onClick={() => onConfirm(picked)}>{picked.length ? `Pilih ${picked.length} teman` : "Simpan"}</button>
      </div>
    </section>
  </div>;
}

function PlayerDetailModal({ player, loading, onClose, action }: { player: PublicPlayer; loading: boolean; onClose: () => void; action: ReactNode }) {
  return <div className="community-modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.currentTarget === event.target) onClose(); }}>
    <section className="community-player-modal" role="dialog" aria-modal="true" aria-labelledby="community-player-name">
      <button className="community-modal-close" type="button" onClick={onClose} aria-label="Tutup" title="Tutup" data-tooltip="Tutup"><XIcon size={20} aria-hidden="true" /></button>
      <PlayerIdentity code={player.player_code} name={player.display_name} avatarStyle={player.avatar_style} avatarSeed={player.avatar_seed} frame={player.frame_code} rankRp={player.rank_rp} />
      <h2 id="community-player-name">Statistik pemain</h2>
      {loading ? <p>Memuat statistik…</p> : <div className="community-player-stats">
        <article><span>Pertandingan</span><strong>{player.matches}</strong></article><article><span>Menang</span><strong>{player.wins}</strong></article>
        <article><span>Kalah</span><strong>{player.losses ?? 0}</strong></article><article><span>Nyapih</span><strong>{player.draws ?? 0}</strong></article>
        <article><span>Ngandang</span><strong>{player.ngandang ?? 0}</strong></article><article><span>Ngambah</span><strong>{player.ngambah ?? 0}</strong></article>
        <article><span>Online</span><strong>{player.online_matches ?? 0}</strong></article>
      </div>}
      <div className="community-modal-actions">{action}</div>
    </section>
  </div>;
}

export function FriendInviteModal({ roomCode, onClose, friendPresence, watchFriends, onInvite }: {
  roomCode: string; onClose: () => void; friendPresence: Record<string, boolean>;
  watchFriends: (ids: string[]) => void; onInvite: (playerId: string) => Promise<{ ok: boolean; error?: string; delivered?: boolean }>;
}) {
  const [friends, setFriends] = useState<FriendRow[]>([]);
  const [sent, setSent] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState<string | null>(null);
  useEffect(() => {
    if (!supabase) { setLoading(false); setNotice("Akun teman belum tersedia."); return; }
    let alive = true;
    void supabase.rpc("get_my_friends").then(({ data, error }) => {
      if (!alive) return;
      if (error) setNotice(error.message);
      const rows = ((data ?? []) as FriendRow[]).filter((friend) => friend.status === "accepted");
      setFriends(rows);
      watchFriends(rows.map((friend) => friend.friend_id));
      setLoading(false);
    });
    return () => { alive = false; watchFriends([]); };
  }, [roomCode]);
  const send = async (friendId: string) => {
    const result = await onInvite(friendId);
    if (result.ok) { setSent((items) => [...items, friendId]); setNotice(result.delivered ? "Undangan terkirim langsung." : "Undangan tersimpan. Teman akan melihatnya saat online."); }
    else setNotice(result.error ?? "Undangan gagal dikirim.");
  };
  return <div className="community-modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
    <section className="community-player-modal friend-invite-modal" role="dialog" aria-modal="true" aria-labelledby="friend-invite-title">
      <button className="community-modal-close" type="button" onClick={onClose} aria-label="Tutup" title="Tutup" data-tooltip="Tutup"><XIcon size={20} aria-hidden="true" /></button>
      <span className="home-eyebrow">MEJA {roomCode}</span><h2 id="friend-invite-title">Undang teman</h2><p>Pilih teman untuk mengirim link meja.</p>
      {notice && <p className="community-notice" role="status">{notice}</p>}
      <div className="community-invite-list">{loading ? <p>Memuat teman…</p> : friends.length ? friends.map((friend) => <div className="community-friend-row" key={friend.friend_id}>
        <span className={`community-presence ${friendPresence[friend.friend_id] ? "online" : "offline"}`} />
        <PlayerIdentity code={friend.player_code} name={friend.display_name} avatarStyle={friend.avatar_style} avatarSeed={friend.avatar_seed} />
        <span className="community-presence-label">{friendPresence[friend.friend_id] ? "Online" : "Offline"}</span>
        <button type="button" className="community-action" disabled={sent.includes(friend.friend_id)} onClick={() => void send(friend.friend_id)}>{sent.includes(friend.friend_id) ? "Terkirim" : "Undang"}</button>
      </div>) : <div className="community-empty">Tambah teman lebih dulu dari menu Komunitas.</div>}</div>
      <button type="button" className="secondary community-modal-done" onClick={onClose}>Selesai</button>
    </section>
  </div>;
}

export function SharedProfilePage({ playerCode, onClose }: { playerCode: string; onClose: () => void }) {
  const [player, setPlayer] = useState<PublicPlayer | null>(null);
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState("");
  const [working, setWorking] = useState(false);
  const [currentUserId, setCurrentUserId] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    const load = async () => {
      if (!supabase) { setNotice("Profil publik perlu koneksi akun Ceki."); setLoading(false); return; }
      const [{ data, error }, { data: authData }] = await Promise.all([
        supabase.rpc("get_public_player_by_code", { p_code: playerCode }),
        supabase.auth.getUser(),
      ]);
      const found = (data as PublicPlayer[] | null)?.[0];
      if (error || !found) { if (alive) { setNotice(error?.message ?? "Profil pemain tidak ditemukan."); setLoading(false); } return; }
      if (alive) setCurrentUserId(authData.user?.id ?? null);
      const { data: stats, error: statsError } = await supabase.rpc("get_public_player_stats", { p_player_id: found.player_id });
      if (!alive) return;
      if (statsError) setNotice(statsError.message);
      setPlayer({ ...found, ...(stats?.[0] ?? {}) } as PublicPlayer);
      setLoading(false);
    };
    void load();
    return () => { alive = false; };
  }, [playerCode]);
  useEffect(() => {
    if (!player) return;
    const previousTitle = document.title;
    const previousDescription = document.querySelector('meta[name="description"]')?.getAttribute("content") ?? "";
    const previousOgTitle = document.querySelector('meta[property="og:title"]')?.getAttribute("content") ?? "";
    const previousOgDescription = document.querySelector('meta[property="og:description"]')?.getAttribute("content") ?? "";
    document.title = `${player.display_name} · Profil Ceki Bali`;
    const description = `Lihat profil publik ${player.display_name} di komunitas Ceki Bali dan tambahkan sebagai teman.`;
    document.querySelector('meta[name="description"]')?.setAttribute("content", description);
    document.querySelector('meta[property="og:title"]')?.setAttribute("content", `${player.display_name} · Profil Ceki Bali`);
    document.querySelector('meta[property="og:description"]')?.setAttribute("content", description);
    return () => {
      document.title = previousTitle;
      document.querySelector('meta[name="description"]')?.setAttribute("content", previousDescription);
      document.querySelector('meta[property="og:title"]')?.setAttribute("content", previousOgTitle);
      document.querySelector('meta[property="og:description"]')?.setAttribute("content", previousOgDescription);
    };
  }, [player?.display_name]);
  const addFriend = async () => {
    if (!supabase || !player || working) return;
    setWorking(true);
    const { data: authData } = await supabase.auth.getUser();
    if (!authData.user) { setWorking(false); setNotice("Masuk ke akun Ceki untuk mengirim permintaan teman."); return; }
    const isAccepting = player.friend_state === "pending_received";
    const { error } = await supabase.rpc(isAccepting ? "answer_friend_request" : "send_friend_request", isAccepting
      ? { p_player_id: player.player_id, p_accept: true }
      : { p_player_id: player.player_id });
    setWorking(false);
    if (error) { setNotice(error.message); return; }
    setPlayer({ ...player, friend_state: isAccepting ? "friend" : "pending_sent" });
    setNotice(isAccepting ? "Pemain ditambahkan ke daftar teman." : "Permintaan teman terkirim.");
  };
  const disabledLabel = player?.player_id === currentUserId ? "Ini profilmu" : player?.friend_state === "friend" ? "Sudah berteman" : player?.friend_state === "pending_sent" ? "Permintaan terkirim" : null;
  return <main className="rd-page rd-profile">
    <RdHeader title="Profil Pemain" onBack={onClose} />
    {loading ? <div className="rd-empty-card">Memuat profil…</div> : player ? <>
      <section className="rd-profile-hero">
        <span className="rd-avatar-wrap rd-profile-avatar-wrap"><PlayerAvatar name={player.display_name} avatar_style={player.avatar_style} avatar_seed={player.avatar_seed} className="rd-profile-avatar" /></span>
        <div className="rd-profile-id">
          <h2>{player.display_name}</h2>
          <span>Kode Pemain</span>
          <div className="rd-code-row"><span className="rd-code-pill"><strong>{player.player_code}</strong></span></div>
        </div>
      </section>
      <section className="rd-stat-strip" aria-label="Statistik pemain">
        <div><strong>{player.matches ?? 0}</strong><span>Dimainkan</span></div>
        <div><strong>{player.wins ?? 0}</strong><span>Menang</span></div>
        <div><strong>{player.losses ?? 0}</strong><span>Kalah</span></div>
        <div><strong>{player.draws ?? 0}</strong><span>Nyapih</span></div>
      </section>
      {disabledLabel ? <button type="button" className="rd-btn rd-btn-outline rd-btn-block" disabled>{disabledLabel}</button>
        : <button type="button" className="rd-btn rd-btn-primary rd-btn-block rd-btn-lg" onClick={() => void addFriend()} disabled={working}><UserPlusIcon size={19} aria-hidden="true" />{working ? "Mengirim…" : player.friend_state === "pending_received" ? "Terima permintaan teman" : "Tambah teman"}</button>}
      {notice && <p className="rd-notice" role="status">{notice}</p>}
    </> : <div className="rd-empty-card">{notice || "Profil pemain tidak ditemukan."}</div>}
  </main>;
}
