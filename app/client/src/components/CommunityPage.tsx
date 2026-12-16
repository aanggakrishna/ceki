import { useEffect, useMemo, useState } from "react";
import type { ReactNode } from "react";
import { ArrowClockwiseIcon, MagnifyingGlassIcon, XIcon } from "@phosphor-icons/react";
import { supabase } from "../lib/supabase";
import { PlayerAvatar } from "./PlayerAvatar";
import { PageBackButton } from "./PageBackButton";

type Period = "daily" | "monthly" | "yearly";
type PublicPlayer = {
  player_id: string; player_code: string; display_name: string; avatar_style?: string; avatar_seed?: string; matches: number;
  wins: number; losses?: number; draws?: number; friend_state?: string; requested_by_me?: boolean;
  place?: number; ngandang?: number; ngambah?: number; online_matches?: number; offline_matches?: number;
  location_region?: string; distance_band?: string;
};
type FriendRow = { friend_id: string; player_code: string; display_name: string; avatar_style?: string; avatar_seed?: string; status: "pending" | "accepted"; requested_by: string; created_at: string };
export type GameInviteRow = { invite_id: string; from_user: string; player_code: string; display_name: string; room_code: string; room_name: string; created_at: string };

const PERIODS: { id: Period; label: string }[] = [
  { id: "daily", label: "Harian" }, { id: "monthly", label: "Bulanan" }, { id: "yearly", label: "Tahunan" },
];

export function CommunityPage({ onClose, friendPresence, watchFriends, onJoinInvite }: {
  onClose: () => void;
  friendPresence: Record<string, boolean>;
  watchFriends: (ids: string[]) => void;
  onJoinInvite: (invite: GameInviteRow) => Promise<boolean>;
}) {
  const [tab, setTab] = useState<"leaderboard" | "friends" | "nearby">("leaderboard");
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
  const [currentUserId, setCurrentUserId] = useState("");
  const [nearbyPlayers, setNearbyPlayers] = useState<PublicPlayer[]>([]);
  const [nearbyRegion, setNearbyRegion] = useState("");
  const [nearbyOnly, setNearbyOnly] = useState(false);
  const [nearbyLoading, setNearbyLoading] = useState(false);

  useEffect(() => {
    void supabase?.auth.getUser().then(({ data }) => setCurrentUserId(data.user?.id ?? ""));
  }, []);

  const refreshFriends = async () => {
    if (!supabase) return;
    const [{ data, error }, { data: pendingInvites, error: inviteError }] = await Promise.all([
      supabase.rpc("get_my_friends"), supabase.rpc("get_my_game_invites"),
    ]);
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
  }, [period, leaderboardRefresh]);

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

  const acceptedFriends = useMemo(() => friends.filter((friend) => friend.status === "accepted"), [friends]);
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
        const { data } = await supabase.rpc("get_public_player_stats", { p_player_id: selected.player_id });
        if (data?.[0]) setSelected({ ...selected, ...data[0] } as PublicPlayer);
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

  const renderFriendAction = (player: PublicPlayer) => {
    if (player.friend_state === "friend") return <button type="button" className="community-action quiet" disabled>Sudah teman ✓</button>;
    if (player.friend_state === "pending_received") return <button type="button" className="community-action" onClick={(event) => { event.stopPropagation(); void mutateFriend("accept", player.player_id); }}>Terima</button>;
    if (player.friend_state === "pending_sent") return <span className="community-pending-label">Terkirim</span>;
    return <button type="button" className="community-action" onClick={(event) => { event.stopPropagation(); void mutateFriend("add", player.player_id); }}>Tambah teman</button>;
  };

  return <main className="app-shell community-page">
    <header className="community-topbar">
      <PageBackButton onClick={onClose} />
      <div><span className="home-eyebrow">KOMUNITAS CEKI</span><h1>Teman & peringkat</h1></div>
    </header>
    <section className="community-search" aria-label="Cari pemain">
      <label htmlFor="community-player-search">Cari pemain</label>
      <div><MagnifyingGlassIcon size={19} aria-hidden="true" /><input id="community-player-search" type="search" value={searchText} onChange={(event) => setSearchText(event.target.value)} placeholder="Nama atau kode CEKI…" autoComplete="off" /></div>
      {searchText.trim().length === 1 && <small>Ketik minimal 2 karakter.</small>}
      {searchText.trim().length >= 2 && <div className="community-search-results">
        {searchResults.length ? searchResults.map((player) => <article key={player.player_id} onClick={() => void loadSelected(player)}>
          <PlayerIdentity code={player.player_code} name={player.display_name} avatarStyle={player.avatar_style} avatarSeed={player.avatar_seed} />
          <small>{player.wins} menang · {player.matches} main</small>{renderFriendAction(player)}
        </article>) : <p>Belum ada pemain yang cocok.</p>}
      </div>}
    </section>
    <nav className="community-tabs" aria-label="Menu komunitas">
      <button type="button" className={tab === "leaderboard" ? "active" : ""} onClick={() => setTab("leaderboard")}>Peringkat</button>
      <button type="button" className={tab === "friends" ? "active" : ""} onClick={() => setTab("friends")}>Teman <span>{acceptedFriends.length || ""}</span></button>
      <button type="button" className={tab === "nearby" ? "active" : ""} onClick={() => setTab("nearby")}>Sekitar</button>
    </nav>

    {notice && <p className="community-notice" role="status">{notice}<button type="button" onClick={() => setNotice(null)} aria-label="Tutup pemberitahuan" title="Tutup pemberitahuan" data-tooltip="Tutup pemberitahuan"><XIcon size={18} aria-hidden="true" /></button></p>}

    {tab === "leaderboard" ? <section className="community-section">
      <div className="community-section-heading"><div><span className="home-eyebrow">PEMAIN TERBAIK</span><h2>Papan peringkat</h2></div><button className="community-refresh" type="button" onClick={() => setLeaderboardRefresh((value) => value + 1)} aria-label="Muat ulang peringkat" title="Muat ulang peringkat" data-tooltip="Muat ulang peringkat"><ArrowClockwiseIcon size={19} aria-hidden="true" /></button></div>
      <div className="community-period-tabs" role="group" aria-label="Periode papan peringkat">
        {PERIODS.map((item) => <button key={item.id} type="button" className={period === item.id ? "active" : ""} onClick={() => setPeriod(item.id)}>{item.label}</button>)}
      </div>
      {loadingBoard ? <div className="community-empty">Memuat peringkat…</div> : leaderboard.length ? <ol className="community-leaderboard">
        {leaderboard.map((player) => <li key={player.player_id} onClick={() => void loadSelected(player)}>
          <span className={`community-rank rank-${player.place}`}>{player.place}</span><PlayerIdentity code={player.player_code} name={player.display_name} avatarStyle={player.avatar_style} avatarSeed={player.avatar_seed} />
          <span className="community-score"><strong>{player.wins} <small>menang</small></strong><small>{player.matches} pertandingan</small></span>
        </li>)}
      </ol> : <div className="community-empty"><strong>Belum ada hasil di periode ini.</strong><span>Selesaikan pertandingan untuk masuk papan peringkat.</span></div>}
    </section> : tab === "nearby" ? <section className="community-section">
      <div className="community-section-heading"><div><span className="home-eyebrow">WILAYAH PILIHAN</span><h2>Pemain sekitar</h2></div><button className="community-refresh" type="button" onClick={() => setLeaderboardRefresh((value) => value + 1)} aria-label="Muat ulang pemain sekitar" title="Muat ulang pemain sekitar" data-tooltip="Muat ulang pemain sekitar"><ArrowClockwiseIcon size={19} aria-hidden="true" /></button></div>
      <div className="community-nearby-filters"><label><span>Daerah</span><select value={nearbyRegion} onChange={(event) => setNearbyRegion(event.target.value)}><option value="">Semua daerah</option>{["Denpasar", "Badung", "Gianyar", "Tabanan", "Bangli", "Klungkung", "Karangasem", "Buleleng", "Jembrana"].map((region) => <option key={region}>{region}</option>)}</select></label><label className="nearby-toggle"><input type="checkbox" checked={nearbyOnly} onChange={(event) => setNearbyOnly(event.target.checked)} />Terdekat dari lokasiku</label></div>
      {nearbyLoading ? <div className="community-empty">Mencari pemain…</div> : nearbyPlayers.length ? <div className="community-nearby-list">{nearbyPlayers.map((player) => <article key={player.player_id} onClick={() => void loadSelected(player)}><PlayerIdentity code={player.player_code} name={player.display_name} avatarStyle={player.avatar_style} avatarSeed={player.avatar_seed} /><span className="nearby-area">{player.location_region}{player.distance_band ? ` · ${player.distance_band}` : ""}</span><small>{player.wins} menang · {player.matches} main</small>{renderFriendAction(player)}</article>)}</div> : <div className="community-empty"><strong>Belum ada pemain untuk pilihan ini.</strong><span>Pilih daerah di Profil, atau coba daerah lain.</span></div>}
    </section> : <section className="community-section">
      {invites.length > 0 && <div className="community-invites"><div className="community-section-heading"><div><span className="home-eyebrow">UNDANGAN MEJA</span><h2>Ada ajakan bermain</h2></div></div>
        {invites.map((invite) => <article key={invite.invite_id} className="community-invite-row"><div><strong>{invite.display_name}</strong><small>{invite.room_name} · Meja {invite.room_code}</small></div><button type="button" onClick={() => void answerInvite(invite, true)}>Gabung</button><button type="button" className="community-action quiet" onClick={() => void answerInvite(invite, false)}>Tolak</button></article>)}
      </div>}
      <div className="community-section-heading"><div><span className="home-eyebrow">KONEKSI PEMAIN</span><h2>Teman</h2></div><button className="community-refresh" type="button" onClick={() => void refreshFriends()} aria-label="Muat ulang teman" title="Muat ulang teman" data-tooltip="Muat ulang teman"><ArrowClockwiseIcon size={19} aria-hidden="true" /></button></div>
      {incomingRequests.length > 0 && <div className="community-friend-group"><h3>Permintaan masuk <span>{incomingRequests.length}</span></h3>{incomingRequests.map((friend) => <FriendItem key={friend.friend_id} friend={friend} online={friendPresence[friend.friend_id]} actions={<><button type="button" className="community-action" onClick={() => void mutateFriend("accept", friend.friend_id)}>Terima</button><button type="button" className="community-action quiet" onClick={() => void mutateFriend("decline", friend.friend_id)}>Tolak</button></>} />)}</div>}
      <div className="community-friend-group"><h3>Daftar teman <span>{acceptedFriends.length}</span></h3>
        {acceptedFriends.length ? acceptedFriends.map((friend) => <FriendItem key={friend.friend_id} friend={friend} online={friendPresence[friend.friend_id]} actions={<button type="button" className="community-action quiet" onClick={(event) => { event.stopPropagation(); void mutateFriend("remove", friend.friend_id); }}>Hapus</button>} onSelect={() => void loadSelected({ player_id: friend.friend_id, player_code: friend.player_code, display_name: friend.display_name, avatar_style: friend.avatar_style, avatar_seed: friend.avatar_seed, matches: 0, wins: 0, friend_state: "friend" })} />) : <div className="community-empty">Belum ada teman. Cari pemain dengan nama atau kode CEKI di atas.</div>}
      </div>
      {outgoingRequests.length > 0 && <div className="community-friend-group"><h3>Permintaan terkirim</h3>{outgoingRequests.map((friend) => <FriendItem key={friend.friend_id} friend={friend} online={friendPresence[friend.friend_id]} actions={<span className="community-pending-label">Menunggu</span>} />)}</div>}
    </section>}

    {selected && <PlayerDetailModal player={selected} loading={selectedLoading} onClose={() => setSelected(null)} action={renderFriendAction(selected)} />}
  </main>;
}

function FriendItem({ friend, online, actions, onSelect }: { friend: FriendRow; online?: boolean; actions: ReactNode; onSelect?: () => void }) {
  return <article className="community-friend-row" onClick={onSelect}>
    <span className={`community-presence ${online ? "online" : "offline"}`} title={online ? "Online" : "Offline"} aria-label={online ? "Online" : "Offline"} />
    <PlayerIdentity code={friend.player_code} name={friend.display_name} avatarStyle={friend.avatar_style} avatarSeed={friend.avatar_seed} /><span className="community-presence-label">{online ? "Online" : "Offline"}</span>
    <div className="community-row-actions">{actions}</div>
  </article>;
}

function PlayerIdentity({ code, name, avatarStyle, avatarSeed }: { code: string; name: string; avatarStyle?: string; avatarSeed?: string }) {
  return <div className="community-identity"><PlayerAvatar name={name || "Pemain Ceki"} avatar_style={avatarStyle} avatar_seed={avatarSeed} /><span><strong>{name || "Pemain Ceki"}</strong><small>{code}</small></span></div>;
}

function PlayerDetailModal({ player, loading, onClose, action }: { player: PublicPlayer; loading: boolean; onClose: () => void; action: ReactNode }) {
  return <div className="community-modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.currentTarget === event.target) onClose(); }}>
    <section className="community-player-modal" role="dialog" aria-modal="true" aria-labelledby="community-player-name">
      <button className="community-modal-close" type="button" onClick={onClose} aria-label="Tutup" title="Tutup" data-tooltip="Tutup"><XIcon size={20} aria-hidden="true" /></button>
      <PlayerIdentity code={player.player_code} name={player.display_name} avatarStyle={player.avatar_style} avatarSeed={player.avatar_seed} />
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
  return <main className="app-shell shared-profile-page">
    <header className="community-topbar"><PageBackButton onClick={onClose} /><div><span className="home-eyebrow">PROFIL CEKI</span><h1>Profil pemain</h1></div></header>
    {loading ? <section className="shared-profile-card"><p>Memuat profil…</p></section> : player ? <section className="shared-profile-card">
      <PlayerAvatar name={player.display_name} avatar_style={player.avatar_style} avatar_seed={player.avatar_seed} className="shared-profile-avatar" />
      <span className="home-eyebrow">PEMAIN CEKI</span><h2>{player.display_name}</h2><p className="shared-profile-code">{player.player_code}</p>
      <div className="community-player-stats"><article><span>Pertandingan online</span><strong>{player.matches ?? 0}</strong></article><article><span>Menang</span><strong>{player.wins ?? 0}</strong></article><article><span>Kalah</span><strong>{player.losses ?? 0}</strong></article><article><span>Nyapih</span><strong>{player.draws ?? 0}</strong></article></div>
      {player.player_id === currentUserId ? <button type="button" className="community-action quiet" disabled>Ini profilmu</button> : player.friend_state === "friend" ? <button type="button" className="community-action quiet" disabled>Sudah berteman ✓</button> : player.friend_state === "pending_sent" ? <button type="button" className="community-action quiet" disabled>Permintaan terkirim</button> : <button type="button" className="shared-profile-add" onClick={() => void addFriend()} disabled={working}>{working ? "Mengirim…" : player.friend_state === "pending_received" ? "Terima permintaan teman" : "Tambah teman"}</button>}
      {notice && <p className="community-notice" role="status">{notice}</p>}
    </section> : <section className="shared-profile-card"><p>{notice || "Profil pemain tidak ditemukan."}</p></section>}
  </main>;
}
