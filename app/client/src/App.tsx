import { useCardName } from "./lib/cardNames";
import { CardCatalog } from "./components/GameGuide";
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import { enableCardAudio } from "./lib/cardSound";
import type { RoomVisibility } from "@ceki/shared";
import { AccountAccess } from "./components/AccountAccess";
import { ProfileSetup } from "./components/ProfileSetup";
import { PlayerAvatar } from "./components/PlayerAvatar";
import { ArrowLeftIcon, ArrowRightIcon, ArrowSquareOutIcon, BellIcon, CardsThreeIcon, ClubIcon, HouseIcon, LightningIcon, SparkleIcon, UserCircleIcon, UsersThreeIcon, XIcon } from "@phosphor-icons/react";
import { supabase } from "./lib/supabase";
import type { GameInviteRow } from "./components/CommunityPage";
import { PageBackButton } from "./components/PageBackButton";
import { AdSpace } from "./components/AdSpace";
import { CardView } from "./components/CardView";
import { SplashIntro } from "./components/SplashIntro";
import { getBrowserValue, setBrowserValue } from "./lib/browserStorage";
import { useOfflineGame } from "./hooks/useOfflineGame";
import { useOnlineGame, type FriendGameInvite } from "./hooks/useOnlineGame";
import {
  buildRoomShareUrl,
  getRoomCodeFromUrl,
  copyText,
  setRoomInUrl,
  shareRoomLink,
} from "./lib/roomLink";

type Screen =
  | "catalog"
  | "profile"
  | "community"
  | "home"
  | "offline-setup"
  | "offline-play"
  | "online-lobby"
  | "online-play"
  | "join-link"
  | "shared-profile";

const CommunityPage = lazy(() => import("./components/CommunityPage").then((module) => ({ default: module.CommunityPage })));
const FriendInviteModal = lazy(() => import("./components/CommunityPage").then((module) => ({ default: module.FriendInviteModal })));
const NotificationCenter = lazy(() => import("./components/NotificationCenter").then((module) => ({ default: module.NotificationCenter })));
const ProfilePage = lazy(() => import("./components/ProfilePage").then((module) => ({ default: module.ProfilePage })));
const GameTable = lazy(() => import("./components/GameTable").then((module) => ({ default: module.GameTable })));
const SharedProfilePage = lazy(() => import("./components/CommunityPage").then((module) => ({ default: module.SharedProfilePage })));

function getProfileCodeFromUrl(): string | null {
  const value = new URLSearchParams(window.location.search).get("profile")?.trim().toUpperCase();
  return value && /^CEKI-[A-Z0-9]{8}$/.test(value) ? value : null;
}

function isScreen(value: string | null): value is Screen {
  return Boolean(value && ["home", "catalog", "profile", "community", "offline-setup", "offline-play", "online-lobby", "online-play", "join-link", "shared-profile"].includes(value));
}

function AppContent({ onOpenTutorial }: { onOpenTutorial: () => void }) {
  const [sharedProfileCode, setSharedProfileCode] = useState<string | null>(() => getProfileCodeFromUrl());
  const [screen, setScreenState] = useState<Screen>(() => {
    const savedScreen = getBrowserValue("ceki-last-screen", "session");
    return getProfileCodeFromUrl() ? "shared-profile" : isScreen(savedScreen) ? savedScreen : "home";
  });
  const [profileSetupOpen, setProfileSetupOpen] = useState(false);
  const setScreen = useCallback((next: Screen) => {
    setScreenState(next);
    setBrowserValue("ceki-last-screen", next, "session");
    if (next !== "shared-profile" && getProfileCodeFromUrl()) {
      const url = new URL(window.location.href);
      url.searchParams.delete("profile");
      window.history.replaceState({}, "", url);
      setSharedProfileCode(null);
    }
  }, []);
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const [unreadNotifications, setUnreadNotifications] = useState(0);
  const [accountPromptVersion, setAccountPromptVersion] = useState(0);
  const [name, setName] = useState(
    () => getBrowserValue("ceki-name") || "Pemain"
  );
  useEffect(() => {
    const client = supabase;
    if (!client) return;
    let alive = true;
    const checkProfile = async (userId?: string, anonymous?: boolean) => {
      if (!userId || anonymous) return;
      const { data, error } = await client.from("profiles").select("display_name").eq("id", userId).maybeSingle();
      if (alive && !error && (!data?.display_name || data.display_name === "Pemain")) setProfileSetupOpen(true);
    };
    void client.auth.getSession().then(({ data }) => checkProfile(data.session?.user.id, Boolean(data.session?.user.is_anonymous && !data.session.user.email && !data.session.user.identities?.length)));
    const { data } = client.auth.onAuthStateChange((event, session) => {
      if (event === "INITIAL_SESSION" || event === "SIGNED_IN" || event === "USER_UPDATED") {
        window.setTimeout(() => { void checkProfile(session?.user.id, Boolean(session?.user.is_anonymous && !session.user.email && !session.user.identities?.length)); }, 0);
      }
    });
    return () => { alive = false; data.subscription.unsubscribe(); };
  }, []);
  useEffect(() => {
    const client = supabase;
    if (!client) return;
    const claimForUser = async (userId: string | undefined, anonymous: boolean | undefined) => {
      if (!userId) return;
      if (!anonymous) {
        const { data, error } = await client.rpc("claim_daily_checkin");
        const reward = data?.[0];
        if (!error && reward?.claimed) {
          setBrowserValue("ceki-daily-reward-notice", `Hadiah login harian +${reward.points_awarded} poin · streak ${reward.current_streak} hari.`);
        }
      }
      const { data: notifications } = await client.rpc("get_my_notifications");
      setUnreadNotifications(Number(notifications?.[0]?.unread_count ?? 0));
    };
    const { data: { subscription } } = client.auth.onAuthStateChange((event, session) => {
      if (event === "INITIAL_SESSION" || event === "SIGNED_IN") {
        window.setTimeout(() => { void claimForUser(session?.user.id, session?.user.is_anonymous); }, 0);
      } else if (event === "SIGNED_OUT") {
        setUnreadNotifications(0);
      }
    });
    return () => subscription.unsubscribe();
  }, []);
  const [lobbyMode, setLobbyMode] = useState<"create" | "join" | "public">("public");
  const openPublicTables = useCallback(() => {
    setLobbyMode("public");
    setScreen("online-lobby");
  }, [setScreen]);
  useEffect(() => {
    window.addEventListener("click", enableCardAudio);
    window.addEventListener("keydown", enableCardAudio);
    return () => {
      window.removeEventListener("click", enableCardAudio);
      window.removeEventListener("keydown", enableCardAudio);
    };
  }, []);
  const [botCount, setBotCount] = useState(2);
  const [joinCode, setJoinCode] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [visibility, setVisibility] = useState<RoomVisibility>("public");
  const [roomName, setRoomName] = useState("");
  const [shareHint, setShareHint] = useState<string | null>(null);
  const [friendInviteOpen, setFriendInviteOpen] = useState(false);
  const [joiningLink, setJoiningLink] = useState(false);
  /** Room code from ?room=… — auto-join with the saved display name */
  const [pendingLinkCode, setPendingLinkCode] = useState<string | null>(() =>
    getRoomCodeFromUrl()
  );
  const linkScreenOpened = useRef(false);

  const offline = useOfflineGame();
  const online = useOnlineGame();
  const requireLinkedAccount = useCallback(async () => {
    try {
      const { data } = await supabase?.auth.getSession() ?? { data: { session: null } };
      const user = data.session?.user;
      const linked = Boolean(user && (!user.is_anonymous || user.email || user.identities?.length));
      if (linked) return true;
    } catch { /* Show the same sign-in prompt if the saved session cannot be read. */ }
    setAccountPromptVersion((version) => version + 1);
    return false;
  }, []);

  // Restore offline game UI after refresh
  useEffect(() => {
    if (offline.active && offline.restoredFromSave && screen === "home") {
      setScreen("offline-play");
      offline.resumeAfterRestore();
    }
  }, [offline.active, offline.restoredFromSave, offline, screen]);

  // Restore online room UI after rejoin
  useEffect(() => {
    if (!online.inRoom) return;
    if (screen === "offline-play" || screen === "offline-setup") return;
    if (screen === "profile" || screen === "catalog" || screen === "community") return;
    if (online.publicState?.phase === "waiting") {
      setScreen("online-lobby");
    } else if (
      online.publicState?.phase === "turn_choose_source" ||
      online.publicState?.phase === "turn_must_discard" ||
      online.publicState?.phase === "ended"
    ) {
      setScreen("online-play");
    }
  }, [online.inRoom, online.publicState?.phase, screen]);

  // Refresh public room list when entering online lobby
  useEffect(() => {
    if (screen === "online-lobby" && !online.inRoom) {
      online.refreshLobby();
    }
  }, [screen, online.inRoom, online.refreshLobby]);

  const saveName = useCallback((n: string) => {
    setName(n);
    setBrowserValue("ceki-name", n);
  }, []);

  useEffect(() => {
    const client = supabase;
    if (!client) return;
    let alive = true;
    const syncPlayerName = async (userId: string, isGuest: boolean) => {
      if (isGuest) return;
      const { data } = await client.from("profiles").select("display_name").eq("id", userId).maybeSingle();
      if (alive && data?.display_name) saveName(data.display_name);
    };
    void client.auth.getUser().then(({ data }) => {
      if (data.user) void syncPlayerName(data.user.id, Boolean(data.user.is_anonymous && !data.user.email && !data.user.identities?.length));
    });
    const { data } = client.auth.onAuthStateChange((_event, session) => {
      if (session?.user) queueMicrotask(() => void syncPlayerName(session.user.id, Boolean(session.user.is_anonymous && !session.user.email && !session.user.identities?.length)));
    });
    return () => { alive = false; data.subscription.unsubscribe(); };
  }, [saveName]);

  const leaveOnline = useCallback(() => {
    online.leave();
    setRoomInUrl(null);
    setPendingLinkCode(null);
    setShareHint(null);
    setSelectedId(null);
  }, [online]);

  const joinFriendInvite = async (invite: GameInviteRow) => {
    if (online.inRoom) return false;
    if (!await requireLinkedAccount()) return false;
    const result = await online.joinRoom(invite.room_code, name);
    if (!result.ok) { setShareHint(result.error ?? "Tidak dapat masuk ke meja undangan."); return false; }
    setRoomInUrl(result.code ?? invite.room_code);
    setScreen("online-lobby");
    return true;
  };
  const incomingInviteLayer = online.friendGameInvite ? <IncomingFriendInvite
    invite={online.friendGameInvite}
    disabled={online.inRoom}
    onClose={online.dismissFriendGameInvite}
    onDecline={() => { void online.answerFriendGameInvite(online.friendGameInvite!.id, false); }}
    onAccept={async () => {
      const invite = online.friendGameInvite;
      if (!invite || online.inRoom) return;
      if (!await requireLinkedAccount()) return;
      const result = await online.joinRoom(invite.code, name);
      if (!result.ok) { setShareHint(result.error ?? "Tidak dapat masuk ke meja undangan."); return; }
      await online.answerFriendGameInvite(invite.id, true);
      setRoomInUrl(result.code ?? invite.code);
      setScreen("online-lobby");
    }}
  /> : null;
  const profileSetupLayer = profileSetupOpen ? <ProfileSetup onComplete={(displayName) => { saveName(displayName); setProfileSetupOpen(false); setScreen("profile"); }} /> : null;
  const authPromptLayer = accountPromptVersion > 0 && !["home", "online-lobby", "join-link"].includes(screen)
    ? <AccountAccess openRequest={accountPromptVersion} hideTrigger />
    : null;
  const withMobileNav = (content: ReactNode) => <><DesktopTopNav screen={screen} setScreen={setScreen} onOpenPublicTables={openPublicTables} unreadCount={unreadNotifications} onOpenNotifications={() => setNotificationsOpen(true)} /><Suspense fallback={<div className="community-loading" role="status">Memuat…</div>}>{content}</Suspense><MobileBottomNav screen={screen} setScreen={setScreen} onOpenPublicTables={openPublicTables} unreadCount={unreadNotifications} onOpenNotifications={() => setNotificationsOpen(true)} /><Suspense fallback={null}>{incomingInviteLayer}</Suspense>{notificationsOpen && <Suspense fallback={null}><NotificationCenter onClose={() => setNotificationsOpen(false)} onUnreadCountChange={setUnreadNotifications} /></Suspense>}{profileSetupLayer}{authPromptLayer}</>;

  const onShareRoom = useCallback(async (code: string, title?: string) => {
    const result = await shareRoomLink(code, title);
    if (result === "shared") setShareHint("Link dibagikan");
    else if (result === "copied") setShareHint("Link disalin ke clipboard");
    else setShareHint("Gagal share — salin manual");
    window.setTimeout(() => setShareHint(null), 2500);
  }, []);

  const onCopyRoom = useCallback(async (code: string) => {
    const ok = await copyText(buildRoomShareUrl(code));
    setShareHint(ok ? "Link undangan disalin" : "Tidak bisa menyalin link");
    window.setTimeout(() => setShareHint(null), 2500);
  }, []);

  const confirmJoinFromLink = useCallback(() => {
    const code = pendingLinkCode ?? getRoomCodeFromUrl();
    if (!code) return;
    setJoiningLink(true);
    void requireLinkedAccount().then((allowed) => {
      if (!allowed) {
        setJoiningLink(false);
        setShareHint("Masuk dengan akun terlebih dahulu, lalu coba gabung lagi.");
        return;
      }
      const displayName = (name || "Pemain").trim().slice(0, 20) || "Pemain";
      saveName(displayName);
      setShareHint(null);
      void online.joinRoom(code, displayName).then((res) => {
        setJoiningLink(false);
        if (res.ok) {
          setRoomInUrl(res.code ?? code);
          setPendingLinkCode(null);
          setScreen("online-lobby");
        } else {
          setShareHint(res.error ?? "Room tidak ditemukan");
        }
      });
    });
  }, [pendingLinkCode, name, online, requireLinkedAccount]);

  // Room invitations join automatically using the saved display name.
  useEffect(() => {
    if (linkScreenOpened.current) return;
    if (online.inRoom || online.rejoining || !online.connected) return;
    const code = getRoomCodeFromUrl();
    if (!code) return;
    linkScreenOpened.current = true;
    setPendingLinkCode(code);
    setJoinCode(code);
    setScreen("join-link");
    confirmJoinFromLink();
  }, [online.connected, online.inRoom, online.rejoining, confirmJoinFromLink]);

  const isOwner = useMemo(
    () =>
      online.publicState?.ownerId != null &&
      online.playerId === online.publicState.ownerId,
    [online.publicState, online.playerId]
  );

  // Auto-switch lobby → play when game starts
  useEffect(() => {
    if (
      online.publicState &&
      online.publicState.phase !== "waiting" &&
      (screen === "online-lobby" || screen === "online-play")
    ) {
      setScreen("online-play");
    }
  }, [online.publicState, screen]);

  // ── Offline play ──────────────────────────────────────────
  if (screen === "offline-play" && offline.publicState && offline.privateView) {
    return (
      <div className="app-shell play-shell">
        <AdSpace placement="rail" side="left" />
        {offline.restoredFromSave && (
          <p className="hint restore-toast" role="status">
            Game dilanjutkan setelah refresh
          </p>
        )}
        <Suspense fallback={<div className="community-loading" role="status">Menyiapkan meja…</div>}><GameTable
          publicState={offline.publicState}
          privateView={offline.privateView}
          playerId={offline.humanId}
          selectedId={selectedId}
          onSelect={setSelectedId}
          onReorder={(order) => void offline.act({ type: "REORDER_HAND", order })}
          onDraw={(source, discardPlayerId) => void offline.act({ type: "DRAW", source, discardPlayerId })}
          onDiscard={(instanceId) => {
            const id = instanceId ?? selectedId;
            if (!id) return;
            void offline.act({ type: "DISCARD", instanceId: id });
            setSelectedId(null);
          }}
          onLeave={() => {
            offline.stop();
            setSelectedId(null);
            setScreen("home");
          }}
          onPlayAgain={offline.playAgain}
          onPause={offline.pause}
          onResume={offline.resume}
          error={offline.error}
          busy={offline.busy}
          setBeforeAction={offline.setBeforeAction}
        /></Suspense>
        {incomingInviteLayer}
        {profileSetupLayer}
        {authPromptLayer}
      </div>
    );
  }

  // ── Online play ───────────────────────────────────────────
  if (
    screen === "online-play" &&
    online.publicState &&
    online.playerId &&
    online.publicState.phase !== "waiting"
  ) {
    return (
      <div className="app-shell play-shell">
        <AdSpace placement="rail" side="left" />
        <Suspense fallback={<div className="community-loading" role="status">Menyiapkan meja…</div>}><GameTable
          publicState={online.publicState}
          privateView={online.privateView}
          playerId={online.playerId}
          selectedId={selectedId}
          onSelect={setSelectedId}
          onReorder={online.reorder}
          onDraw={online.draw}
          onDiscard={(instanceId) => {
            const id = instanceId ?? selectedId;
            if (!id) return;
            online.discard(id);
            setSelectedId(null);
          }}
          onLeave={() => {
            leaveOnline();
            setScreen("home");
          }}
          onPlayAgain={() => online.requestRematch().then((result) => {
            if (result.ok && result.code) setRoomInUrl(result.code);
            return result;
          })}
          rematchInvite={online.rematchInvite}
          onAcceptRematch={() => {
            void online.acceptRematch().then((result) => {
              if (result.ok && result.code) setRoomInUrl(result.code);
            });
          }}
          onDeclineRematch={online.declineRematch}
          onPause={online.pause}
          onResume={online.resume}
          onTableAction={online.sendTableAction}
          tableActionNotice={online.tableActionNotice}
          tableActionCooldownUntil={online.tableActionCooldownUntil}
          playerReaction={online.playerReaction}
          onPlayerReaction={online.sendPlayerReaction}
          voiceOn={online.voiceOn}
          voiceBusy={online.voiceBusy}
          voiceError={online.voiceError}
          onToggleVoice={() => { void online.toggleVoice(); }}
          busy={!online.connected || online.rejoining}
          error={!online.connected || online.rejoining ? "Menghubungkan kembali ke meja…" : online.error}
        /></Suspense>
        {incomingInviteLayer}
        {profileSetupLayer}
        {authPromptLayer}
      </div>
    );
  }

  // ── Online lobby (waiting) ────────────────────────────────
  if (
    (screen === "online-lobby" || screen === "online-play") &&
    online.publicState &&
    online.playerId &&
    online.publicState.phase === "waiting"
  ) {
    const ps = online.publicState;
    const code = ps.roomCode ?? "";
    const shareUrl = code ? buildRoomShareUrl(code) : "";
    return withMobileNav((
      <div className="app-shell waiting-screen ad-page-layout">
        <AdSpace placement="rail" side="left" />
        <main className="ad-page-main">
        <AdSpace placement="top" />
        <div className="hero online-lobby-hero">
          <span className="home-eyebrow">MEJA MULTIPLAYER</span>
          <h1>{ps.quickMatchStartedAt ? "Mencari meja" : "Ruang tunggu"}</h1>
          <p className={online.connected ? "" : "error-toast"}>
            {online.connected ? "Terhubung ke server" : "Menghubungkan…"}
          </p>
        </div>
        <div className="panel stack online-room-panel">
          <div style={{ textAlign: "center" }}>
            <div className="room-title-row">
              <strong>{ps.roomName || "Room"}</strong>
              <span
                className={`vis-badge ${ps.visibility === "public" ? "vis-public" : "vis-private"}`}
              >
                {ps.visibility === "public" ? "Publik" : "Privat"}
              </span>
            </div>
            <div className="hint">Kode meja</div>
            <div className="room-code">{code}</div>
            {!ps.quickMatchStartedAt && <button type="button" className="secondary waiting-invite-button" onClick={() => setFriendInviteOpen(true)}>♙ Undang teman</button>}
          </div>

          {code && !ps.quickMatchStartedAt && (
            <div className="share-box stack">
              <label className="hint">Link undangan</label>
              <input
                className="share-input"
                readOnly
                value={shareUrl}
                onFocus={(e) => e.target.select()}
              />
              <div className="row share-actions">
                <button
                  type="button"
                  onClick={() => void onShareRoom(code, ps.roomName)}
                >
                  Bagikan undangan
                </button>
                <button type="button" className="secondary" onClick={() => void onCopyRoom(code)}>Salin link</button>
              </div>
              {shareHint && <p className="hint" style={{ textAlign: "center" }}>{shareHint}</p>}
              <p className="hint" style={{ textAlign: "center", margin: 0 }}>
                Teman buka link → langsung masuk room ini.
              </p>
            </div>
          )}

          {ps.quickMatchStartedAt && <div className="quick-match-status" role="status"><strong>Menyiapkan meja lima pemain</strong><span>{ps.players.length} dari 5 kursi terisi</span><QuickMatchCountdown startedAt={ps.quickMatchStartedAt} /></div>}

          {online.startCountdown != null && (
            <div className="online-countdown-banner" role="status">
              <span>PERMAINAN DIMULAI DALAM</span>
              <strong>{online.startCountdown}</strong>
              <small>Siapkan diri di meja!</small>
            </div>
          )}

          <h2>Pemain ({ps.players.length}/{ps.maxPlayers})</h2>
          <ul className="player-list">
            {ps.players.map((p) => (
              <li key={p.id} className={p.kind === "bot" ? "is-bot" : undefined}>
                <span className="player-name-with-avatar">
                  <PlayerAvatar name={p.name} avatar_style="lorelei-neutral" avatar_seed={p.id} className="lobby-player-avatar" />
                  {p.name}
                  {p.kind === "bot" ? " 🤖" : ""}
                  {p.id === online.playerId ? " (Anda)" : ""}
                </span>
                {p.kind === "bot" && isOwner ? (
                  <button
                    type="button"
                    className="secondary btn-compact player-remove-bot"
                    onClick={() => online.removeBot(p.id)}
                    aria-label={`Keluarkan ${p.name}`}
                  >
                    Keluarkan
                  </button>
                ) : (
                  <span className="hint">
                    {p.id === ps.ownerId ? "Owner" : p.kind === "bot" ? "Bot" : "Player"}
                  </span>
                )}
              </li>
            ))}
          </ul>
          {!ps.quickMatchStartedAt && isOwner && ps.players.length < ps.maxPlayers && (
            <button type="button" className="secondary" onClick={online.addBot}>
              + Tambah bot ({ps.maxPlayers - ps.players.length} kursi kosong)
            </button>
          )}
          {online.error && <p className="error-toast">{online.error}</p>}
          <div className="row">
            {!ps.quickMatchStartedAt && isOwner && (
              <button
                type="button"
                disabled={ps.players.length < 2 || online.startCountdown != null}
                onClick={() => {
                  online.startRoom();
                }}
              >
                {online.startCountdown != null ? `Mulai dalam ${online.startCountdown}…` : `Mulai permainan (${ps.players.length})`}
              </button>
            )}
            {!ps.quickMatchStartedAt && !isOwner && (
              <p className="hint">Menunggu owner memulai…</p>
            )}
            <button
              type="button"
              className="secondary"
              onClick={() => {
                leaveOnline();
                setScreen("online-lobby");
              }}
            >
              Keluar
            </button>
          </div>
          {!ps.quickMatchStartedAt && <p className="hint">
            Owner bisa start mulai 2 pemain (bot ikut dihitung). Maksimal {ps.maxPlayers}.
            {" "}Bot otomatis keluar saat ada pemain lain yang masuk.
          </p>}
        </div>
        </main>
        <AdSpace placement="rail" />
        {friendInviteOpen && <FriendInviteModal roomCode={code} onClose={() => setFriendInviteOpen(false)} friendPresence={online.friendPresence} watchFriends={online.watchFriends} onInvite={(playerId) => online.inviteFriendToRoom(playerId, code)} />}
      </div>
    ));
  }

  // ── Join via share link ───────────────────────────────────
  if (screen === "join-link" && pendingLinkCode && !online.inRoom) {
    return withMobileNav((
      <div className="app-shell invite-joining-screen">
        <div className="invite-joining-card">
          <span className="home-eyebrow">UNDANGAN CEKI</span>
          <div className="countdown-number invite-spinner"><ClubIcon size={34} weight="fill" aria-hidden="true" /></div>
          <h1>{joiningLink || (!shareHint && !online.error) ? "Masuk ke meja…" : "Tidak bisa masuk"}</h1>
          <p>Room <strong>{pendingLinkCode}</strong>{name ? ` · sebagai ${name}` : ""}</p>
          {(shareHint || online.error) && <p className="error-toast">{shareHint || online.error}</p>}
          {!joiningLink && <PageBackButton onClick={() => {
            setRoomInUrl(null);
            setPendingLinkCode(null);
            setShareHint(null);
            setScreen("home");
          }} />}
          {!joiningLink && <><AccountAccess openRequest={accountPromptVersion} /><button type="button" onClick={confirmJoinFromLink}>Coba gabung lagi</button></>}
          {joiningLink && <span className="hint">Menghubungkan ke room undangan secara otomatis…</span>}
        </div>
      </div>
    ));
  }

  // ── Offline setup ─────────────────────────────────────────
  if (screen === "offline-setup") {
    return withMobileNav((
      <div className="app-shell bot-screen">
        <PageBackButton onClick={() => setScreen("home")} />
        <div className="hero">
          <h1>Lawan Bot</h1>
          <p>Main offline di browser — tanpa internet.</p>
        </div>
        <div className="panel stack" style={{ maxWidth: 420, margin: "0 auto" }}>
          <div className="field">
            <label>Nama Anda</label>
            <input
              value={name}
              onChange={(e) => saveName(e.target.value)}
              maxLength={20}
            />
          </div>
          <div className="field">
            <label>Jumlah bot (1–4)</label>
            <select
              value={botCount}
              onChange={(e) => setBotCount(Number(e.target.value))}
            >
              {[1, 2, 3, 4].map((n) => (
                <option key={n} value={n}>
                  {n} bot (total {n + 1} pemain)
                </option>
              ))}
            </select>
          </div>
          <div className="row">
            <button
              type="button"
              onClick={() => {
                offline.start({ name, botCount });
                setScreen("offline-play");
              }}
            >
              Mulai
            </button>
          </div>
        </div>
      </div>
    ));
  }

  // ── Online lobby entry ────────────────────────────────────
  if (screen === "online-lobby" && !online.inRoom) {
    return withMobileNav((
      <div className="app-shell online-entry-screen ad-page-layout">
        <AdSpace placement="rail" side="left" />
        <main className="ad-page-main">
        <PageBackButton onClick={() => {
          setRoomInUrl(null);
          setScreen("home");
        }} />
        <AdSpace placement="top" />
        <div className="hero online-entry-hero">
          <span className="home-eyebrow">MEJA MULTIPLAYER</span>
          <h1>Main Online</h1>
          <p>Buka meja sendiri atau masuk ke meja teman.</p>
          <span className={`server-status ${online.connected ? "is-online" : ""}`}><i />{online.connected ? "Server terhubung" : "Menghubungkan ke server…"}</span>
          <AccountAccess openRequest={accountPromptVersion} />
          {shareHint && (
            <p className="error-toast">{shareHint}</p>
          )}
        </div>

        <nav className="lobby-choices" aria-label="Pilihan meja">
          {([["create", "Buat meja"], ["join", "Pakai kode"], ["public", "Meja publik"]] as const).map(([mode, label]) => (
            <button type="button" key={mode} aria-pressed={lobbyMode === mode} onClick={() => {
              if (mode === "public") setLobbyMode(mode);
              else void requireLinkedAccount().then((allowed) => { if (allowed) setLobbyMode(mode); });
            }}>{label}</button>
          ))}
        </nav>
        <div hidden={lobbyMode !== "public"} className="panel stack online-public-rooms">
          <div className="room-title-row">
            <h2 style={{ margin: 0 }}>Meja publik</h2>
            <button
              type="button"
              className="secondary"
              style={{ padding: "0.35rem 0.7rem", fontSize: "0.8rem" }}
              disabled={!online.connected}
              onClick={() => online.refreshLobby()}
            >
              Refresh
            </button>
          </div>
          {online.publicRooms.length === 0 ? (
            <p className="hint">Belum ada meja terbuka. Pilih Buat meja untuk mengundang teman.</p>
          ) : (
            <ul className="public-room-list">
              {online.publicRooms.map((r) => (
                <li key={r.code}>
                  <div className="public-room-info">
                    <strong>{r.roomName}</strong>
                    <span className="hint">
                      Tuan rumah · {r.ownerName} · {r.playerCount}/{r.maxPlayers} pemain
                      {r.botCount ? ` + ${r.botCount} bot` : ""} ·{" "}
                      <code>{r.code}</code>
                    </span>
                  </div>
                  <button
                    type="button"
                    disabled={!online.connected || r.playerCount >= r.maxPlayers}
                    onClick={() => {
                      void requireLinkedAccount().then((allowed) => {
                        if (!allowed) return;
                        void online.joinRoom(r.code, name).then((res) => {
                          if (res.ok) setRoomInUrl(res.code ?? r.code);
                        });
                      });
                    }}
                  >
                    Gabung
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="home-grid online-setup-grid">
          <div hidden={lobbyMode !== "create"} className="panel stack online-setup-card">
            <h2>Siapkan meja</h2>
            <div className="field">
              <label>Nama Anda</label>
              <input
                value={name}
                onChange={(e) => saveName(e.target.value)}
                maxLength={20}
              />
            </div>
            <div className="field">
              <label>Nama meja (opsional)</label>
              <input
                value={roomName}
                onChange={(e) => setRoomName(e.target.value)}
                placeholder={`Meja ${name}`}
                maxLength={32}
              />
            </div>
            <div className="field">
              <label>Visibilitas</label>
              <div className="vis-toggle" role="group" aria-label="Visibilitas room">
                <button
                  type="button"
                  className={visibility === "public" ? "" : "secondary"}
                  onClick={() => setVisibility("public")}
                >
                  Publik
                </button>
                <button
                  type="button"
                  className={visibility === "private" ? "" : "secondary"}
                  onClick={() => setVisibility("private")}
                >
                  Privat
                </button>
              </div>
              <p className="hint" style={{ marginTop: 6 }}>
                {visibility === "public"
                  ? "Semua orang bisa lihat & join dari daftar."
                  : "Hanya yang punya link/kode yang bisa join."}
              </p>
            </div>
            <button
              type="button"
              disabled={!online.connected}
              onClick={() => {
                void requireLinkedAccount().then((allowed) => {
                  if (!allowed) return;
                  void online.createRoom(name, {
                    visibility,
                    roomName: roomName.trim() || undefined,
                  }).then((res) => {
                    if (res.ok && res.code) {
                      setRoomInUrl(res.code);
                      setPendingLinkCode(null);
                    }
                  });
                });
              }}
            >
              Buka meja {visibility === "public" ? "publik" : "privat"}
            </button>
          </div>
          <div hidden={lobbyMode !== "join"} className="panel stack online-setup-card">
            <h2>Masuk dengan kode</h2>
            <p className="hint">Masukkan empat karakter dari undangan teman.</p>
            <div className="field">
              <label>Nama Anda</label>
              <input
                value={name}
                onChange={(e) => saveName(e.target.value)}
                maxLength={20}
              />
            </div>
            <div className="field">
              <label>Kode meja</label>
              <input
                value={joinCode}
                onChange={(e) => setJoinCode(e.target.value.toUpperCase())}
                placeholder="ABCD"
                maxLength={4}
              />
            </div>
            <button
              type="button"
              disabled={!online.connected || joinCode.length < 4}
              onClick={() => {
                void requireLinkedAccount().then((allowed) => {
                  if (!allowed) return;
                  void online.joinRoom(joinCode, name).then((res) => {
                    if (res.ok) {
                      setRoomInUrl(res.code ?? joinCode);
                      setPendingLinkCode(null);
                    }
                  });
                });
              }}
            >
              Gabung
            </button>
          </div>
        </div>
        {online.error && (
          <p className="error-toast" style={{ textAlign: "center" }}>
            {online.error}
          </p>
        )}
        </main>
        <AdSpace placement="rail" side="right" />
      </div>
    ));
  }

  if (screen === "profile") return withMobileNav(<ProfilePage onClose={() => setScreen("home")} onNameChange={saveName} />);
  if (screen === "shared-profile" && sharedProfileCode) return withMobileNav(<SharedProfilePage playerCode={sharedProfileCode} onClose={() => setScreen("home")} />);
  if (screen === "catalog") return withMobileNav(<CardCatalog onClose={() => setScreen("home")} />);
  if (screen === "community") return withMobileNav(<CommunityPage
    onClose={() => setScreen("home")}
    friendPresence={online.friendPresence}
    watchFriends={online.watchFriends}
    onJoinInvite={joinFriendInvite}
  />);

  // ── Home ──────────────────────────────────────────────────
  return withMobileNav((
    <div className="app-shell home-screen ad-page-layout">
      <AdSpace placement="rail" side="left" />
      <main className="ad-page-main">
      <AdSpace placement="top" />
      <div className="hero home-hero">
        <div className="home-hero-copy">
          <span className="home-eyebrow">PERMAINAN KARTU BALI</span>
          <h1>Ceki</h1>
          <p>120 kartu · 2–5 pemain</p>
        </div>
        <div className="home-card-fan" aria-hidden="true">
          <CardView card={{ instanceId: "home-card-1", cardId: "white_flower" }} />
          <CardView card={{ instanceId: "home-card-2", cardId: "old_thousand" }} />
          <CardView card={{ instanceId: "home-card-3", cardId: "red_flower" }} />
        </div>
      </div>
      <div className="tutorial-entry-row">
        <button type="button" className="secondary" onClick={() => setScreen("catalog")}>Daftar kartu</button>
        <button type="button" className="secondary tutorial-entry" onClick={onOpenTutorial}>
          <SparkleIcon size={18} weight="duotone" aria-hidden="true" /> Cara main
        </button>
        <AccountAccess onOpenProfile={() => setScreen("profile")} openRequest={accountPromptVersion} />
      </div>
      <div className="panel stack home-name-panel">
        <div className="field">
          <label>Nama pemain</label>
          <input
            value={name}
            onChange={(e) => saveName(e.target.value)}
            maxLength={20}
          />
        </div>
      </div>
      <a className="rules-link" href="/cara-main.html">Panduan Ceki Bali dan aturan menang</a>
      <aside className="home-culture-note">
        <strong>Ceki adalah warisan budaya Bali</strong>
        <p>Platform ini untuk bermain dengan sehat dan menyenangkan sambil belajar. Ceki di sini bukan untuk perjudian, dan tidak menyediakan taruhan atau hadiah uang.</p>
      </aside>
      <div className="mode-list">
        <button disabled={!online.connected} onClick={() => {
          void requireLinkedAccount().then((allowed) => {
            if (!allowed) return;
            void online.quickMatch(name).then((result) => { if (result.ok) setScreen("online-lobby"); });
          });
        }}>
          <span>Ceki Kilat<small>{online.connected ? "Langsung cari meja · mulai maksimal 2 menit" : "Menghubungkan ke server…"}</small></span><LightningIcon size={24} weight="duotone" aria-hidden="true" />
        </button>
        <button onClick={openPublicTables}>
          <span>Buat atau cari meja<small>Buat room, pakai kode, atau pilih meja publik</small></span><ArrowSquareOutIcon size={24} aria-hidden="true" />
        </button>
        <button onClick={() => setScreen("offline-setup")}>
          <span>Latihan santai<small>Main melawan 1–4 lawan komputer</small></span><ArrowRightIcon size={24} aria-hidden="true" />
        </button>
      </div>
      </main>
      <AdSpace placement="rail" />
    </div>
  ));
}

function QuickMatchCountdown({ startedAt }: { startedAt: number }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  const seconds = Math.max(0, Math.ceil((startedAt + 120_000 - now) / 1000));
  return <small>Mulai otomatis dalam {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, "0")} jika kursi belum penuh</small>;
}

function MobileBottomNav({ screen, setScreen, onOpenPublicTables, unreadCount, onOpenNotifications }: { screen: Screen; setScreen: (screen: Screen) => void; onOpenPublicTables: () => void; unreadCount: number; onOpenNotifications: () => void }) {
  return <nav className="mobile-bottom-nav" aria-label="Navigasi utama">
    <button type="button" className={screen === "home" ? "active" : ""} aria-current={screen === "home" ? "page" : undefined} onClick={() => setScreen("home")}>
      <MobileNavIcon name="home" /><span>Beranda</span>
    </button>
    <button type="button" className={screen === "catalog" ? "active" : ""} aria-current={screen === "catalog" ? "page" : undefined} onClick={() => setScreen("catalog")}>
      <MobileNavIcon name="cards" /><span>Kartu</span>
    </button>
    <button type="button" className={screen === "online-lobby" ? "active" : ""} onClick={onOpenPublicTables}>
      <MobileNavIcon name="public" /><span>Meja publik</span>
    </button>
    <button type="button" className={screen === "community" ? "active" : ""} aria-current={screen === "community" ? "page" : undefined} onClick={() => setScreen("community")}>
      <MobileNavIcon name="community" /><span>Komunitas</span>
    </button>
    <button type="button" className="nav-notifications" onClick={onOpenNotifications} aria-label={`Notifikasi${unreadCount ? `, ${unreadCount} belum dibaca` : ""}`}>
      <span className="nav-icon-wrap"><MobileNavIcon name="notifications" />{unreadCount > 0 && <i>{unreadCount > 9 ? "9+" : unreadCount}</i>}</span><span>Notifikasi</span>
    </button>
    <button type="button" className={screen === "profile" ? "active" : ""} aria-current={screen === "profile" ? "page" : undefined} onClick={() => setScreen("profile")}>
      <MobileNavIcon name="profile" /><span>Profil</span>
    </button>
  </nav>;
}

function DesktopTopNav({ screen, setScreen, onOpenPublicTables, unreadCount, onOpenNotifications }: { screen: Screen; setScreen: (screen: Screen) => void; onOpenPublicTables: () => void; unreadCount: number; onOpenNotifications: () => void }) {
  return <header className="desktop-top-nav">
    <button type="button" className="desktop-nav-brand" onClick={() => setScreen("home")} aria-label="Ceki Bali, beranda">Ceki<span>Bali</span></button>
    <nav aria-label="Navigasi utama">
      <button type="button" className={screen === "home" ? "active" : ""} aria-current={screen === "home" ? "page" : undefined} onClick={() => setScreen("home")}><MobileNavIcon name="home" />Beranda</button>
      <button type="button" className={screen === "catalog" ? "active" : ""} aria-current={screen === "catalog" ? "page" : undefined} onClick={() => setScreen("catalog")}><MobileNavIcon name="cards" />Kartu</button>
      <button type="button" className={screen === "online-lobby" ? "active" : ""} aria-current={screen === "online-lobby" ? "page" : undefined} onClick={onOpenPublicTables}><MobileNavIcon name="public" />Meja publik</button>
      <button type="button" className={screen === "community" ? "active" : ""} aria-current={screen === "community" ? "page" : undefined} onClick={() => setScreen("community")}><MobileNavIcon name="community" />Komunitas</button>
    </nav>
    <div className="desktop-nav-actions"><button type="button" className="desktop-nav-notifications" onClick={onOpenNotifications} aria-label={`Notifikasi${unreadCount ? `, ${unreadCount} belum dibaca` : ""}`}><span className="nav-icon-wrap"><MobileNavIcon name="notifications" />{unreadCount > 0 && <i>{unreadCount > 9 ? "9+" : unreadCount}</i>}</span><span>Notifikasi</span></button><button type="button" className={`desktop-nav-profile ${screen === "profile" ? "active" : ""}`} aria-current={screen === "profile" ? "page" : undefined} onClick={() => setScreen("profile")}><MobileNavIcon name="profile" /><span>Profil</span></button></div>
  </header>;
}

function MobileNavIcon({ name }: { name: "home" | "cards" | "public" | "community" | "profile" | "notifications" }) {
  const icons = { home: HouseIcon, cards: CardsThreeIcon, public: ClubIcon, community: UsersThreeIcon, profile: UserCircleIcon, notifications: BellIcon };
  const Icon = icons[name];
  return <Icon size={23} weight="regular" aria-hidden="true" />;
}

function IncomingFriendInvite({ invite, disabled, onClose, onDecline, onAccept }: {
  invite: FriendGameInvite; disabled: boolean; onClose: () => void; onDecline: () => void; onAccept: () => void;
}) {
  return <div className="community-modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
    <section className="community-player-modal incoming-friend-invite" role="dialog" aria-modal="true" aria-labelledby="incoming-friend-invite-title">
      <button className="community-modal-close" type="button" onClick={onClose} aria-label="Nanti" title="Nanti" data-tooltip="Nanti"><XIcon size={20} aria-hidden="true" /></button>
      <span className="home-eyebrow">UNDANGAN CEKI</span>
      <h2 id="incoming-friend-invite-title">{invite.fromName} mengajak bermain</h2>
      <p>{invite.roomName} · Meja <strong>{invite.code}</strong></p>
      {disabled && <p className="community-notice">Selesaikan atau tinggalkan meja yang sedang dibuka untuk bergabung.</p>}
      <div className="community-modal-actions">
        <button type="button" disabled={disabled} onClick={onAccept}>Gabung meja</button>
        <button type="button" className="secondary" onClick={onDecline}>Tolak</button>
        {disabled && <button type="button" className="secondary" onClick={onClose}>Nanti</button>}
      </div>
    </section>
  </div>;
}

const TUTORIAL_SLIDES = [
  {
    eyebrow: "SELAMAT DATANG DI MEJA",
    title: "Ayo kenalan dengan Ceki",
    body: "Susun kartu, baca buangan, dan tunggu satu kartu yang melengkapi tanganmu. Tutorial singkat ini akan membawamu dari awal sampai siap menang.",
    visual: "table",
    note: "Bisa dimainkan offline melawan bot atau online bersama teman.",
  },
  {
    eyebrow: "KENALI KOMBINASI",
    title: "Bangun soca dan serigat",
    body: "Soca adalah tiga kartu dengan gambar yang sama persis. Serigat dua terdiri dari sepasang kartu dan satu motif lain dengan tepi sama. Serigat telu memakai tiga motif berbeda setepi.",
    visual: "melds",
    note: "",
  },
  {
    eyebrow: "SUSUN 11 KARTU",
    title: "Bentuk mecari atau nyaga",
    body: "Mecari perlu 1 soca, 2 serigat dan sepasang kartu kembar. Nyaga perlu 2 soca, 1 serigat dan dua kartu setepi.",
    visual: "waiting",
    note: "Indikator mecari atau nyaga akan muncul saat tanganmu sudah siap.",
  },
  {
    eyebrow: "GILIRANMU",
    title: "Ambil satu, buang satu",
    body: "Pilih kartu dari deck atau ambil buangan terakhir pemain sebelumnya. Setelah itu, buang satu kartu untuk meneruskan giliran. Perhatikan countdown di meja.",
    visual: "turn",
    note: "Kamu hanya dapat mengambil buangan teratas saat giliran memilih sumber.",
  },
  {
    eyebrow: "POLA LIMA",
    title: "Pilih pasangan tunggu",
    body: "Jika lima kartu setepi terdiri dari dua pasang kembar dan satu penyelah, pilih pasangan yang kamu tunggu. Tiga kartu sisanya menjadi serigat dua.",
    visual: "discard",
    note: "Ketuk nama pasangan untuk memindahkannya ke depan.",
  },
  {
    eyebrow: "SAATNYA MENANG",
    title: "Tunggu bukaan kocokan",
    body: "Bukaan sendiri atau lawan bisa membuatmu menang. Pemain mecari dan nyaga dapat melihat bukaan lawan selama ronde.",
    visual: "win",
    note: "Ngandang bernilai 2 poin jika kamu membuka sendiri pelengkap soca. Ngambah bernilai 1 poin.",
  },
];

function TutorialVisual({ kind }: { kind: string }) {
  if (kind === "melds") return (
    <div className="tutorial-visual tutorial-melds" aria-hidden="true">
      <div className="tutorial-group"><CardView card={{ instanceId: "guide-soca-1", cardId: "ban_5" }} className="tutorial-real-card" /><CardView card={{ instanceId: "guide-soca-2", cardId: "ban_5" }} className="tutorial-real-card" /><CardView card={{ instanceId: "guide-soca-3", cardId: "ban_5" }} className="tutorial-real-card" /><b>SOCA</b></div>
      <div className="tutorial-group"><CardView card={{ instanceId: "guide-serigat-1", cardId: "ban_5" }} className="tutorial-real-card" /><CardView card={{ instanceId: "guide-serigat-2", cardId: "sok_5" }} className="tutorial-real-card" /><CardView card={{ instanceId: "guide-serigat-3", cardId: "tong_5" }} className="tutorial-real-card" /><b>SERIGAT</b></div>
    </div>
  );
  if (kind === "waiting") return (
    <div className="tutorial-visual tutorial-waiting" aria-hidden="true">
      <div className="tutorial-pills"><span>1 SOCA</span><span>2 SERIGAT</span></div>
      <div className="tutorial-pair"><CardView card={{ instanceId: "guide-pair-1", cardId: "red_flower" }} className="tutorial-real-card" /><CardView card={{ instanceId: "guide-pair-2", cardId: "red_flower" }} className="tutorial-real-card" /><i>+ 1 kartu kembar</i></div>
      <strong>MECARI</strong>
    </div>
  );
  if (kind === "turn") return (
    <div className="tutorial-visual tutorial-turn" aria-hidden="true">
      <div className="tutorial-deck"><CardView faceDown className="tutorial-real-card" /><small>DECK</small></div><span className="tutorial-arrow"><ArrowRightIcon aria-hidden="true" /></span>
      <div className="tutorial-hand-card"><CardView card={{ instanceId: "guide-turn-draw", cardId: "sok_4" }} className="tutorial-real-card" /><small>AMBIL</small></div><span className="tutorial-arrow"><ArrowRightIcon aria-hidden="true" /></span>
      <div className="tutorial-discard"><CardView card={{ instanceId: "guide-turn-discard", cardId: "tong_7" }} className="tutorial-real-card" /><small>BUANG</small></div>
    </div>
  );
  if (kind === "discard") return (
    <div className="tutorial-visual tutorial-lima">
      {["ban_5", "ban_5", "tong_5", "sok_5", "sok_5"].map((cardId, i) =>
        <CardView key={i} card={{ instanceId: "lima-" + i, cardId }} />)}
    </div>
  );
  if (kind === "win") return (
    <div className="tutorial-visual tutorial-win" aria-hidden="true">
      <div className="tutorial-winning-cards"><CardView card={{ instanceId: "guide-win-one", cardId: "sok_8" }} className="tutorial-real-card" /><CardView card={{ instanceId: "guide-win-two", cardId: "sok_8" }} className="tutorial-real-card" /><CardView card={{ instanceId: "guide-win-three", cardId: "sok_8" }} className="tutorial-real-card" /></div>
      <strong>SOCA LENGKAP!</strong><span className="tutorial-win-spark"><SparkleIcon weight="fill" aria-hidden="true" /></span>
    </div>
  );
  return (
    <div className="tutorial-visual tutorial-table-demo" aria-hidden="true">
      <span className="demo-seat demo-seat-top">PEMAIN</span><span className="demo-seat demo-seat-left">PEMAIN</span>
      <span className="demo-seat demo-seat-right">PEMAIN</span><div className="demo-center"><CardView card={{ instanceId: "guide-table-card", cardId: "ban_2" }} className="tutorial-real-card" /><small>MEJA CEKI</small></div>
      <span className="demo-seat demo-seat-bottom">KAMU</span>
    </div>
  );
}

function TutorialOverlay({ onClose }: { onClose: () => void }) {
  const [index, setIndex] = useState(0);
  const baliName = useCardName();
  const slide = TUTORIAL_SLIDES[index]!;
  const last = index === TUTORIAL_SLIDES.length - 1;
  useEffect(() => {
    const keydown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
      if (event.key === "ArrowRight") setIndex((i) => Math.min(TUTORIAL_SLIDES.length - 1, i + 1));
      if (event.key === "ArrowLeft") setIndex((i) => Math.max(0, i - 1));
    };
    window.addEventListener("keydown", keydown);
    return () => window.removeEventListener("keydown", keydown);
  }, [onClose]);
  return (
    <div className="tutorial-backdrop" role="presentation" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <section className="tutorial-modal" role="dialog" aria-modal="true" aria-labelledby="tutorial-title" aria-describedby="tutorial-body">
        <div className="tutorial-topline"><span className="tutorial-brand"><i><ClubIcon weight="fill" aria-hidden="true" /></i> CEKI <small>· PANDUAN PEMAIN</small></span><button className="tutorial-close" type="button" onClick={onClose} aria-label="Lewati tutorial" title="Lewati tutorial" data-tooltip="Lewati tutorial"><XIcon size={20} aria-hidden="true" /></button></div>
        <div className="tutorial-content" key={index}>
          <div className="tutorial-copy"><span className="tutorial-eyebrow">{slide.eyebrow}</span><h2 id="tutorial-title">{slide.title}</h2><p id="tutorial-body">{slide.body}</p><div className="tutorial-note"><SparkleIcon aria-hidden="true" />{slide.note || [baliName("old_thousand"), baliName("red_flower"), "dan " + baliName("white_flower")].join(", ") + " juga satu kelompok khusus."}</div></div>
          <TutorialVisual kind={slide.visual} />
        </div>
        <div className="tutorial-footer"><div className="tutorial-progress" aria-label={`Slide ${index + 1} dari ${TUTORIAL_SLIDES.length}`}><div className="tutorial-dots">{TUTORIAL_SLIDES.map((item, i) => <button key={item.title} type="button" className={i === index ? "active" : i < index ? "complete" : ""} onClick={() => setIndex(i)} aria-label={`Buka slide ${i + 1}`} />)}</div><span>{String(index + 1).padStart(2, "0")} <i>/</i> {String(TUTORIAL_SLIDES.length).padStart(2, "0")}</span></div>
          <div className="tutorial-actions"><button type="button" className="tutorial-skip" onClick={onClose}>Lewati tutorial</button><button type="button" className="tutorial-back" disabled={index === 0} onClick={() => setIndex((i) => i - 1)}><ArrowLeftIcon aria-hidden="true" /> <span>Kembali</span></button><button type="button" className="tutorial-next" onClick={() => last ? onClose() : setIndex((i) => i + 1)}>{last ? "Mulai bermain" : "Lanjut"}<span>{last ? <SparkleIcon aria-hidden="true" /> : <ArrowRightIcon aria-hidden="true" />}</span></button></div>
        </div>
      </section>
    </div>
  );
}

export default function App() {
  const [tutorialOpen, setTutorialOpen] = useState(false);
  const [splashPhase, setSplashPhase] = useState<"opening" | "closing" | null>(() => {
    const lastScreen = getBrowserValue("ceki-last-screen", "session");
    const isLandingLaunch = window.location.pathname === "/" && !getRoomCodeFromUrl() && !getProfileCodeFromUrl();
    const isHomeLaunch = !lastScreen || lastScreen === "home";
    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    return isLandingLaunch && isHomeLaunch && !reducedMotion ? "opening" : null;
  });
  useEffect(() => {
    if (splashPhase !== "opening") return;
    let finishTimer = 0;
    const closeTimer = window.setTimeout(() => {
      setSplashPhase("closing");
      finishTimer = window.setTimeout(() => setSplashPhase(null), 420);
    }, 1900);
    return () => {
      window.clearTimeout(closeTimer);
      window.clearTimeout(finishTimer);
    };
  }, [splashPhase]);
  const closeTutorial = useCallback(() => {
    setBrowserValue("ceki-tutorial-seen", "true");
    setTutorialOpen(false);
  }, []);
  return <><AppContent onOpenTutorial={() => setTutorialOpen(true)} />{tutorialOpen && <TutorialOverlay onClose={closeTutorial} />}{splashPhase && <SplashIntro exiting={splashPhase === "closing"} />}</>;
}
