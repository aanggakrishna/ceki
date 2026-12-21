import { useCardName } from "./lib/cardNames";
import { CardCatalog } from "./components/GameGuide";
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import { enableCardAudio } from "./lib/cardSound";
import type { RoomVisibility } from "@ceki/shared";
import { AccountAccess } from "./components/AccountAccess";
import { ProfileSetup } from "./components/ProfileSetup";
import { PlayerAvatar } from "./components/PlayerAvatar";
import { RankBadge } from "./components/RankBadge";
import { LearnPage } from "./components/LearnPage";
import { StorePage } from "./components/StorePage";
import { RankUpOverlay } from "./components/RankUpOverlay";
import { useApplyCosmetics } from "./lib/store";
import type { RankMatchResult } from "@ceki/shared";
import { ArrowClockwiseIcon, ArrowLeftIcon, ArrowRightIcon, BellIcon, BookOpenTextIcon, CaretRightIcon, CoinsIcon, StorefrontIcon, ClipboardTextIcon, ClubIcon, FilmStripIcon, SignOutIcon, GlobeIcon, HouseIcon, LightningIcon, LockSimpleIcon, MagnifyingGlassIcon, RobotIcon, ShareNetworkIcon, SignInIcon, SlidersHorizontalIcon, SparkleIcon, TextboxIcon, TreasureChestIcon, UserIcon, UserPlusIcon, UsersIcon, UsersThreeIcon, XIcon, CopyIcon } from "@phosphor-icons/react";
import { supabase } from "./lib/supabase";
import type { GameInviteRow } from "./components/CommunityPage";
import { AdSpace } from "./components/AdSpace";
import { CardView } from "./components/CardView";
import { RdBackdrop, RdHeader, TempleScene } from "./components/redesign/Decor";
import { SplashIntro } from "./components/SplashIntro";
import { getBrowserValue, setBrowserValue } from "./lib/browserStorage";
import { useOfflineGame } from "./hooks/useOfflineGame";
import { useOnlineGame, type FriendGameInvite } from "./hooks/useOnlineGame";
import { AVATAR_CHANGED_EVENT, useMyAvatar } from "./hooks/useMyAvatar";
import { seatAvatar } from "./lib/avatars";
import { onServiceWorkerMessage, syncPushToken } from "./lib/push";
import { preloadShareAssets } from "./lib/share";
import { WALLET_BALANCE_CHANGED, publishWalletBalance } from "./lib/walletBalance";
import { rankOf } from "@ceki/shared";
import {
  buildRoomShareUrl,
  getRoomCodeFromUrl,
  copyText,
  setRoomInUrl,
  shareRoomLink,
} from "./lib/roomLink";

type Screen =
  | "catalog"
  | "learn"
  | "store"
  | "profile"
  | "community"
  | "home"
  | "offline-setup"
  | "offline-play"
  | "online-lobby"
  | "online-play"
  | "join-link"
  | "shared-profile"
  | "quick-match"
  | "notifications"
  | "replay"
  | "live";

const SCREENS: Screen[] = ["home", "catalog", "learn", "store", "profile", "community", "offline-setup", "offline-play", "online-lobby", "online-play", "join-link", "shared-profile", "quick-match", "notifications", "replay", "live"];
const ROOM_CODE_LENGTH = 4;
const ROOM_CODE_PATTERN = /[^A-HJ-NP-Z2-9]/g;
type NavTab = "home" | "store" | "public" | "community" | "profile";

const CommunityPage = lazy(() => import("./components/CommunityPage").then((module) => ({ default: module.CommunityPage })));
const FriendInviteModal = lazy(() => import("./components/CommunityPage").then((module) => ({ default: module.FriendInviteModal })));
const FriendPickerModal = lazy(() => import("./components/CommunityPage").then((module) => ({ default: module.FriendPickerModal })));
const NotificationCenter = lazy(() => import("./components/NotificationCenter").then((module) => ({ default: module.NotificationCenter })));
const ProfilePage = lazy(() => import("./components/ProfilePage").then((module) => ({ default: module.ProfilePage })));
const GameTable = lazy(() => import("./components/GameTable").then((module) => ({ default: module.GameTable })));
const ReplayList = lazy(() => import("./components/ReplayPage").then((module) => ({ default: module.ReplayList })));
const LiveGameList = lazy(() => import("./components/ReplayPage").then((module) => ({ default: module.LiveGameList })));
const LiveViewer = lazy(() => import("./components/ReplayPage").then((module) => ({ default: module.LiveViewer })));
const ReplayViewer = lazy(() => import("./components/ReplayPage").then((module) => ({ default: module.ReplayViewer })));
const SharedProfilePage = lazy(() => import("./components/CommunityPage").then((module) => ({ default: module.SharedProfilePage })));

function getProfileCodeFromUrl(): string | null {
  const value = new URLSearchParams(window.location.search).get("profile")?.trim().toUpperCase();
  return value && /^CEKI-[A-Z0-9]{8}$/.test(value) ? value : null;
}

function isScreen(value: string | null): value is Screen {
  return Boolean(value && (SCREENS as string[]).includes(value));
}

function wait(ms: number) {
  return new Promise<void>((resolve) => window.setTimeout(resolve, ms));
}

/** Accepts a bare code or a pasted invite link and returns a clean room code. */
function extractRoomCode(text: string): string {
  const trimmed = text.trim();
  try {
    const fromUrl = new URL(trimmed).searchParams.get("room");
    if (fromUrl) return fromUrl.toUpperCase().replace(ROOM_CODE_PATTERN, "").slice(0, ROOM_CODE_LENGTH);
  } catch { /* Not a link; treat it as a typed code. */ }
  return trimmed.toUpperCase().replace(ROOM_CODE_PATTERN, "").slice(0, ROOM_CODE_LENGTH);
}

function AppContent({ onOpenTutorial }: { onOpenTutorial: () => void }) {
  const [sharedProfileCode, setSharedProfileCode] = useState<string | null>(() => getProfileCodeFromUrl());
  const [screen, setScreenState] = useState<Screen>(() => {
    const savedScreen = getBrowserValue("ceki-last-screen", "session");
    return getProfileCodeFromUrl() ? "shared-profile" : isScreen(savedScreen) ? savedScreen : "home";
  });
  const [profileInitialTab, setProfileInitialTab] = useState<"history" | "rewards">("history");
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
  const [unreadNotifications, setUnreadNotifications] = useState(0);
  const [walletCoins, setWalletCoins] = useState(0);
  const [dailyChest, setDailyChest] = useState<{ userId: string; streak: number; claimed: boolean } | null>(null);
  const [dailyChestOpen, setDailyChestOpen] = useState(false);
  const [dailyChestBusy, setDailyChestBusy] = useState(false);
  const [dailyChestAward, setDailyChestAward] = useState<number | null>(null);
  const [dailyChestError, setDailyChestError] = useState<string | null>(null);
  const [pendingDailyTasks, setPendingDailyTasks] = useState(0);
  const [rankProgressOpen, setRankProgressOpen] = useState(false);
  const [rankProgress, setRankProgress] = useState<{ season_name: string; rp: number; peak_rp: number; matches: number; wins: number; losses: number; draws: number } | null>(null);
  const [rankProgressLoading, setRankProgressLoading] = useState(false);
  const openRankProgress = useCallback(async () => {
    setRankProgressOpen(true);
    setRankProgressLoading(true);
    try {
      const { data, error } = await supabase?.rpc("get_my_rank") ?? { data: null, error: null };
      if (!error) {
        const row = (data as Array<{ season_name: string; rp: number; peak_rp: number; matches: number; wins: number; losses: number; draws: number }> | null)?.[0];
        setRankProgress(row ? { ...row, rp: Number(row.rp), peak_rp: Number(row.peak_rp), matches: Number(row.matches), wins: Number(row.wins), losses: Number(row.losses), draws: Number(row.draws) } : null);
      } else setRankProgress(null);
    } catch { setRankProgress(null); }
    finally { setRankProgressLoading(false); }
  }, []);
  useEffect(() => {
    const onWalletBalanceChanged = (event: Event) => setWalletCoins(Number((event as CustomEvent<number>).detail) || 0);
    window.addEventListener(WALLET_BALANCE_CHANGED, onWalletBalanceChanged);
    return () => window.removeEventListener(WALLET_BALANCE_CHANGED, onWalletBalanceChanged);
  }, []);
  const myAvatar = useMyAvatar();
  const [publicTab, setPublicTab] = useState<"rooms" | "replays">("rooms");
  const [replayId, setReplayId] = useState<string | null>(null);
  const [liveCode, setLiveCode] = useState<string | null>(null);
  useEffect(() => { preloadShareAssets(); }, []);
  // Push notification taps open the app with ?open=notifications.
  useEffect(() => {
    const openFromUrl = (href: string) => {
      const url = new URL(href, window.location.origin);
      if (url.searchParams.get("open") !== "notifications") return;
      setScreen("notifications");
      const current = new URL(window.location.href);
      current.searchParams.delete("open");
      window.history.replaceState({}, "", current);
    };
    openFromUrl(window.location.href);
    return onServiceWorkerMessage((message) => {
      if (message.type === "ceki-open" && message.url) openFromUrl(message.url);
      if (message.type === "ceki-push") {
        void supabase?.rpc("get_my_notifications").then(({ data }) => setUnreadNotifications(Number(data?.[0]?.unread_count ?? 0)));
      }
    });
  }, [setScreen]);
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
    const loadForUser = async (userId: string | undefined, anonymous: boolean | undefined) => {
      if (!userId) { setWalletCoins(0); setDailyChest(null); return; }
      if (!anonymous) {
        void syncPushToken();
        const { data: rewards } = await client.rpc("get_my_daily_rewards");
        const row = rewards?.[0];
        setWalletCoins(Number(row?.points ?? 0));
        setDailyChest({ userId, streak: Number(row?.current_streak ?? 0), claimed: Boolean(row?.claimed_today) });
      } else {
        setWalletCoins(0);
        setDailyChest(null);
      }
      const { data: notifications } = await client.rpc("get_my_notifications");
      setUnreadNotifications(Number(notifications?.[0]?.unread_count ?? 0));
    };
    const { data: { subscription } } = client.auth.onAuthStateChange((event, session) => {
      if (event === "INITIAL_SESSION" || event === "SIGNED_IN") {
        window.setTimeout(() => { void loadForUser(session?.user.id, session?.user.is_anonymous); }, 0);
      } else if (event === "SIGNED_OUT") {
        setUnreadNotifications(0);
        setWalletCoins(0);
        setDailyChest(null);
      }
    });
    return () => subscription.unsubscribe();
  }, []);
  useEffect(() => {
    if (screen !== "home" || !dailyChest || dailyChest.claimed) return;
    const day = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Makassar", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
    const key = `ceki-daily-chest-dismissed:${dailyChest.userId}:${day}`;
    if (getBrowserValue(key)) return;
    const timer = window.setTimeout(() => setDailyChestOpen(true), 2450);
    return () => window.clearTimeout(timer);
  }, [screen, dailyChest]);
  useEffect(() => {
    if (screen !== "home" || !supabase) return;
    let alive = true;
    void supabase.rpc("get_my_daily_challenges").then(({ data, error }) => {
      if (!alive || error) return;
      const rows = (data ?? []) as Array<{ completed: boolean; claimed: boolean }>;
      setPendingDailyTasks(rows.filter((row) => !row.claimed).length);
    });
    return () => { alive = false; };
  }, [screen]);
  const closeDailyChest = useCallback(() => {
    if (dailyChest) {
      const day = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Makassar", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
      setBrowserValue(`ceki-daily-chest-dismissed:${dailyChest.userId}:${day}`, "true");
    }
    setDailyChestOpen(false);
    setDailyChestAward(null);
  }, [dailyChest]);
  const claimDailyChest = useCallback(async () => {
    if (!supabase || dailyChestBusy || dailyChest?.claimed) return;
    setDailyChestBusy(true);
    setDailyChestError(null);
    const { data, error } = await supabase.rpc("claim_daily_checkin");
    setDailyChestBusy(false);
    if (error) { setDailyChestError(error.message); return; }
    const result = data?.[0];
    if (!result) return;
    setWalletCoins(Number(result.total_points ?? 0));
    publishWalletBalance(Number(result.total_points ?? 0));
    setDailyChest((current) => current ? { ...current, streak: Number(result.current_streak ?? current.streak), claimed: true } : current);
    if (result.claimed) setDailyChestAward(Number(result.points_awarded ?? 0));
    else closeDailyChest();
  }, [dailyChest, dailyChestBusy, closeDailyChest]);
  const claimMatchSharePoints = useCallback(async (gameId: string) => {
    if (!supabase) throw new Error("Saldo Koin belum tersedia.");
    const { data, error } = await supabase.rpc("claim_match_share_points", { p_game_id: gameId });
    if (error) throw new Error(error.message);
    const row = data?.[0];
    if (!row) throw new Error("Bonus Koin belum bisa diklaim.");
    setWalletCoins(Number(row.total_points ?? 0));
    publishWalletBalance(Number(row.total_points ?? 0));
    return {
      claimed: Boolean(row.claimed),
      pointsAwarded: Number(row.points_awarded ?? 0),
      dailyClaims: Number(row.daily_claims ?? 0),
      dailyLimit: Number(row.daily_limit ?? 5),
      reason: row.reason == null ? undefined : String(row.reason),
    };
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
  const [maxPlayers, setMaxPlayers] = useState(5);
  const [invitePicks, setInvitePicks] = useState<string[]>([]);
  const [friendPickerOpen, setFriendPickerOpen] = useState(false);
  const [creatingRoom, setCreatingRoom] = useState(false);
  const createCancelledRef = useRef(false);
  const [quickMatchBusy, setQuickMatchBusy] = useState(false);
  const [publicQuery, setPublicQuery] = useState("");
  const [publicFilter, setPublicFilter] = useState<"all" | "open" | "almost">("all");
  const [publicSortBusy, setPublicSortBusy] = useState(false);
  const [codeFocused, setCodeFocused] = useState(false);
  const [joiningCode, setJoiningCode] = useState(false);
  const [joiningLink, setJoiningLink] = useState(false);
  /** Room code from ?room=… — auto-join with the saved display name */
  const [pendingLinkCode, setPendingLinkCode] = useState<string | null>(() =>
    getRoomCodeFromUrl()
  );
  const linkScreenOpened = useRef(false);

  const offline = useOfflineGame();
  const online = useOnlineGame();
  useEffect(() => {
    if (!online.rankResult?.ranked || online.rankResult.rpAfter == null) return;
    window.dispatchEvent(new CustomEvent(AVATAR_CHANGED_EVENT, { detail: { rankRp: online.rankResult.rpAfter } }));
    void supabase?.rpc("get_my_daily_rewards").then(({ data }) => {
      const balance = Number(data?.[0]?.points ?? 0);
      setWalletCoins(balance);
      publishWalletBalance(balance);
    });
  }, [online.rankResult?.matchId, online.rankResult?.ranked, online.rankResult?.rpAfter]);
  const [accountLinked, setAccountLinked] = useState(false);
  useEffect(() => {
    const client = supabase;
    if (!client) return;
    const isLinked = (user: { is_anonymous?: boolean; email?: string; identities?: unknown[] } | null | undefined) =>
      Boolean(user && (!user.is_anonymous || user.email || user.identities?.length));
    void client.auth.getSession().then(({ data }) => setAccountLinked(isLinked(data.session?.user)));
    const { data } = client.auth.onAuthStateChange((_event, session) => setAccountLinked(isLinked(session?.user)));
    return () => data.subscription.unsubscribe();
  }, []);
  /** Online play, Ceki Kilat and community need an account; only bot practice works as a guest. */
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
    if (screen === "profile" || screen === "catalog" || screen === "learn" || screen === "store" || screen === "community" || screen === "notifications" || screen === "replay" || screen === "live") return;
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

  // The host cancelled the waiting table this player was in.
  useEffect(() => {
    if (!online.roomClosedNotice) return;
    setRoomInUrl(null);
    setPendingLinkCode(null);
    setShareHint(online.roomClosedNotice);
    setLobbyMode("public");
    setPublicTab("rooms");
    setScreen("online-lobby");
    online.clearRoomClosedNotice();
    window.setTimeout(() => setShareHint(null), 5000);
  }, [online.roomClosedNotice, online.clearRoomClosedNotice, setScreen]);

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

  const joinRoomByCode = async (roomCode: string) => {
    if (online.inRoom) return false;
    if (!await requireLinkedAccount()) return false;
    const result = await online.joinRoom(roomCode, name);
    if (!result.ok) { setShareHint(result.error ?? "Tidak dapat masuk ke meja undangan."); return false; }
    setRoomInUrl(result.code ?? roomCode);
    setScreen("online-lobby");
    return true;
  };
  const joinFriendInvite = (invite: GameInviteRow) => joinRoomByCode(invite.room_code);

  /** The room row may need a moment to be persisted before invites are accepted. */
  const inviteWithRetry = async (friendId: string, roomCode: string) => {
    let result = await online.inviteFriendToRoom(friendId, roomCode);
    for (let attempt = 0; !result.ok && attempt < 4; attempt++) {
      await wait(800);
      result = await online.inviteFriendToRoom(friendId, roomCode);
    }
    return result;
  };

  /** "Ajak Main" from Komunitas: reuse the open waiting room, or open a private one. */
  const inviteFriendToPlay = async (friendId: string): Promise<{ ok: boolean; error?: string }> => {
    if (!await requireLinkedAccount()) return { ok: false, error: "Masuk dengan akun terlebih dahulu." };
    let roomCode = online.inRoom && online.publicState?.phase === "waiting" ? online.publicState.roomCode : undefined;
    if (online.inRoom && !roomCode) return { ok: false, error: "Selesaikan permainan yang sedang berjalan terlebih dahulu." };
    if (!roomCode) {
      const created = await online.createRoom(name, { visibility: "private", roomName: `Meja ${name}`.slice(0, 32) });
      if (!created.ok || !created.code) return { ok: false, error: created.error ?? "Meja tidak dapat dibuat." };
      roomCode = created.code;
      setRoomInUrl(roomCode);
    }
    const result = await inviteWithRetry(friendId, roomCode);
    if (!result.ok) return { ok: false, error: result.error ?? "Undangan gagal dikirim." };
    setShareHint(result.delivered ? "Undangan terkirim. Tunggu temanmu bergabung." : "Undangan tersimpan. Teman akan melihatnya saat online.");
    setScreen("online-lobby");
    return { ok: true };
  };

  const openLobby = (mode: "create" | "join" | "public") => {
    setLobbyMode(mode);
    setScreen("online-lobby");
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
  const navActive: NavTab | null = screen === "store" ? "store"
    : screen === "community" ? "community"
    : screen === "profile" || screen === "shared-profile" ? "profile"
    : screen === "replay" || screen === "live" || (screen === "online-lobby" && (online.inRoom || lobbyMode === "public")) ? "public"
    : screen === "home" || screen === "learn" || screen === "catalog" || screen === "quick-match" || screen === "offline-setup" || screen === "online-lobby" ? "home"
    : null;
  const navigate = (tab: NavTab) => {
    if (tab === "public") openPublicTables();
    else { if (tab === "profile") setProfileInitialTab("history"); setScreen(tab); }
  };
  const openNotifications = () => setScreen("notifications");
  const withMobileNav = (content: ReactNode) => <div className="rd-scope">
    <RdBackdrop />
    <AdSpace placement="rail" side="left" />
    <RdMobileTopBar onNavigate={navigate} unreadCount={unreadNotifications} onOpenNotifications={openNotifications}
      notificationsActive={screen === "notifications"} rankRp={myAvatar.rankRp ?? null} walletCoins={walletCoins} onOpenRank={openRankProgress} />
    <RdTopNav active={navActive} onNavigate={navigate} unreadCount={unreadNotifications} onOpenNotifications={openNotifications}
      notificationsActive={screen === "notifications"} rankRp={myAvatar.rankRp ?? null} walletCoins={walletCoins} onOpenRank={openRankProgress} />
    <Suspense fallback={<div className="rd-loading" role="status">Memuat…</div>}>{content}</Suspense>
    <RdBottomNav active={navActive} onNavigate={navigate} />
    <Suspense fallback={null}>{incomingInviteLayer}</Suspense>
    {profileSetupLayer}{authPromptLayer}
    {rankProgressOpen && <RankProgressModal loading={rankProgressLoading} data={rankProgress} onClose={() => setRankProgressOpen(false)} />}
    {dailyChestOpen && dailyChest && <DailyChestModal streak={dailyChest.streak} busy={dailyChestBusy} award={dailyChestAward} error={dailyChestError} onClaim={() => void claimDailyChest()} onClose={closeDailyChest} />}
  </div>;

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
          onClaimSharePoints={claimMatchSharePoints}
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
          rankResult={online.rankResult}
          onClaimSharePoints={claimMatchSharePoints}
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
          tableSoundNotice={online.tableSoundNotice}
          soundCooldownUntil={online.soundCooldownUntil}
          onTableSound={online.sendTableSound}
          onRefreshRoomCosmetics={online.refreshRoomCosmetics}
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
    const ownerName = ps.players.find((p) => p.id === ps.ownerId)?.name ?? "";
    const leaveWaiting = () => {
      leaveOnline();
      if (ps.quickMatchStartedAt) setScreen("quick-match");
      else { setLobbyMode("public"); setScreen("online-lobby"); }
    };
    const countdownBanner = online.startCountdown != null && (
      <div className="rd-countdown" role="status">
        <span>Permainan dimulai dalam</span>
        <strong>{online.startCountdown}</strong>
        <small>Siapkan diri di meja!</small>
      </div>
    );
    if (ps.quickMatchStartedAt) {
      const emptySeats = Math.max(0, 5 - ps.players.length);
      return withMobileNav((
        <main className="rd-page rd-kilat">
          <RdHeader title="Ceki Kilat" onBack={leaveWaiting} backLabel="Batalkan pencarian" />
          <section className="rd-kilat-hero">
            <TempleScene />
            <span className="rd-kilat-emblem is-searching"><LightningIcon size={46} weight="fill" aria-hidden="true" /></span>
          </section>
          <h2 className="rd-kilat-title">Mencari lawan…</h2>
          <p className="rd-kilat-copy">Menyiapkan meja lima pemain untukmu.</p>
          <span className={`rd-status-pill ${online.connected ? "is-on" : ""}`} role="status"><i />{ps.players.length} dari 5 kursi terisi</span>
          <div className="rd-kilat-seats">
            {ps.players.map((p) => <span key={p.id} className="rd-kilat-seat">
              <PlayerAvatar name={p.name} {...seatAvatar(p)} className="rd-seat-avatar" />
              <RankBadge rp={p.rankRp} compact />
            </span>)}
            {Array.from({ length: emptySeats }, (_, i) => <span key={i} className="rd-seat-empty" aria-hidden="true"><UserIcon size={22} /></span>)}
          </div>
          <div className="rd-kilat-eta"><span>Perkiraan waktu tunggu</span><QuickMatchCountdown startedAt={ps.quickMatchStartedAt} waitMs={ps.quickMatchWaitMs} /></div>
          {countdownBanner}
          {online.error && <p className="rd-error" role="alert">{online.error}</p>}
          <button type="button" className="rd-btn rd-btn-outline rd-btn-block rd-push-bottom" onClick={leaveWaiting}><XIcon size={18} aria-hidden="true" />Batalkan pencarian</button>
        </main>
      ));
    }
    return withMobileNav((
      <main className="rd-page rd-waiting">
        <RdHeader
          title="Ruang Tunggu"
          subtitle={online.connected ? "Ajak teman, lalu mulai permainan." : "Menghubungkan ke server…"}
          onBack={leaveWaiting}
          backLabel="Keluar dari meja"
        />
        <section className="rd-card rd-room-summary">
          <div className="rd-room-summary-top">
            <span className="rd-icon-circle"><UsersThreeIcon size={20} aria-hidden="true" /></span>
            <div className="rd-room-info"><strong>{ps.roomName || "Meja Ceki"}</strong><small>Host: {ownerName}</small></div>
            <span className={`rd-vis-badge ${ps.visibility === "public" ? "is-public" : "is-private"}`}>
              {ps.visibility === "public" ? <GlobeIcon size={14} aria-hidden="true" /> : <LockSimpleIcon size={14} aria-hidden="true" />}
              {ps.visibility === "public" ? "Publik" : "Privat"}
            </span>
          </div>
          <span className="rd-label">Kode meja</span>
          <div className="rd-code-boxes is-static" aria-label={`Kode meja ${code}`}>
            {code.split("").map((ch, i) => <span key={i}>{ch}</span>)}
          </div>
          <div className="rd-share-row">
            <button type="button" className="rd-btn rd-btn-primary" onClick={() => void onShareRoom(code, ps.roomName)}><ShareNetworkIcon size={18} aria-hidden="true" />Bagikan</button>
            <button type="button" className="rd-btn rd-btn-outline" onClick={() => void onCopyRoom(code)}><CopyIcon size={18} aria-hidden="true" />Salin link</button>
          </div>
          <button type="button" className="rd-input rd-input-button" onClick={() => setFriendInviteOpen(true)}>
            <UserPlusIcon size={19} aria-hidden="true" /><span>Undang teman ke meja ini</span><CaretRightIcon size={18} aria-hidden="true" />
          </button>
          {shareHint && <p className="rd-hint rd-center" role="status">{shareHint}</p>}
        </section>
        {countdownBanner}
        <section className="rd-section">
          <h2 className="rd-section-label">Pemain ({ps.players.length}/{ps.maxPlayers})</h2>
          <ul className="rd-list">
            {ps.players.map((p) => (
              <li key={p.id} className="rd-list-item">
                <PlayerAvatar name={p.name} {...seatAvatar(p)} className="rd-list-avatar" />
                <div className="rd-list-text">
                  <strong className="name-with-rank"><span className="name-text">{p.name}{p.id === online.playerId ? " (Anda)" : ""}</span><RankBadge rp={p.rankRp} compact /></strong>
                  <small>{p.id === ps.ownerId ? "Host" : p.kind === "bot" ? "Bot" : "Pemain"}{p.kind !== "bot" && p.connected === false ? " · terputus, kursi ditahan 5 menit" : ""}</small>
                </div>
                {p.kind === "bot" && isOwner && (
                  <button type="button" className="rd-btn rd-btn-outline rd-btn-sm" onClick={() => online.removeBot(p.id)} aria-label={`Keluarkan ${p.name}`}>Keluarkan</button>
                )}
              </li>
            ))}
            {Array.from({ length: Math.max(0, ps.maxPlayers - ps.players.length) }, (_, i) => (
              <li key={`empty-${i}`} className="rd-list-item is-empty">
                <span className="rd-seat-empty" aria-hidden="true"><UserIcon size={18} /></span>
                <div className="rd-list-text"><strong>Kursi kosong</strong><small>Menunggu pemain</small></div>
              </li>
            ))}
          </ul>
        </section>
        {isOwner && ps.players.length < ps.maxPlayers && (
          <button type="button" className="rd-btn rd-btn-outline rd-btn-block" onClick={online.addBot}>
            <RobotIcon size={18} aria-hidden="true" />Tambah bot ({ps.maxPlayers - ps.players.length} kursi kosong)
          </button>
        )}
        {online.error && <p className="rd-error" role="alert">{online.error}</p>}
        {isOwner ? (
          <button
            type="button"
            className="rd-btn rd-btn-primary rd-btn-block rd-btn-lg"
            disabled={ps.players.length < 2 || online.startCountdown != null}
            onClick={() => online.startRoom()}
          >
            {online.startCountdown != null ? `Mulai dalam ${online.startCountdown}…` : `Mulai permainan (${ps.players.length})`}
          </button>
        ) : <p className="rd-hint rd-center">Menunggu host memulai permainan…</p>}
        <div className="rd-share-row">
          <button type="button" className="rd-btn rd-btn-outline" onClick={leaveWaiting} disabled={online.startCountdown != null}>
            <SignOutIcon size={18} aria-hidden="true" />Keluar dari meja
          </button>
          {isOwner && <button type="button" className="rd-btn rd-btn-danger" disabled={online.startCountdown != null} onClick={() => {
            const others = ps.players.filter((p) => p.kind === "human" && p.id !== online.playerId).length;
            if (others && !window.confirm(`Batalkan meja? ${others} pemain lain akan dikeluarkan.`)) return;
            void online.closeRoom().then((result) => {
              if (!result.ok) return;
              setRoomInUrl(null);
              setPendingLinkCode(null);
              setShareHint(null);
              setLobbyMode("create");
              setScreen("online-lobby");
            });
          }}>
            <XIcon size={18} aria-hidden="true" />Batalkan meja
          </button>}
        </div>
        <p className="rd-hint rd-center">
          Host bisa memulai mulai 2 pemain (bot ikut dihitung), maksimal {ps.maxPlayers}. Bot otomatis keluar saat ada pemain lain yang masuk. Keluar dari meja menyerahkan peran host ke pemain lain; Batalkan meja menutupnya untuk semua.
        </p>
        {friendInviteOpen && <FriendInviteModal roomCode={code} onClose={() => setFriendInviteOpen(false)} friendPresence={online.friendPresence} watchFriends={online.watchFriends} onInvite={(playerId) => online.inviteFriendToRoom(playerId, code)} />}
      </main>
    ));
  }

  // ── Join via share link ───────────────────────────────────
  if (screen === "join-link" && pendingLinkCode && !online.inRoom) {
    const failed = !joiningLink && Boolean(shareHint || online.error);
    const closeLink = () => {
      setRoomInUrl(null);
      setPendingLinkCode(null);
      setShareHint(null);
      setScreen("home");
    };
    return withMobileNav((
      <main className="rd-page rd-kilat">
        <RdHeader title="Undangan Meja" onBack={joiningLink ? undefined : closeLink} />
        <section className="rd-kilat-hero">
          <TempleScene />
          <span className={`rd-kilat-emblem ${joiningLink ? "is-searching" : ""}`}><ClubIcon size={40} weight="fill" aria-hidden="true" /></span>
        </section>
        <h2 className="rd-kilat-title">{failed ? "Tidak bisa masuk" : "Masuk ke meja…"}</h2>
        <p className="rd-kilat-copy">Meja <strong>{pendingLinkCode}</strong>{name ? ` · sebagai ${name}` : ""}</p>
        {failed && <p className="rd-error" role="alert">{shareHint || online.error}</p>}
        {joiningLink
          ? <span className="rd-status-pill is-on" role="status"><i />Menghubungkan ke meja undangan…</span>
          : <div className="rd-stack rd-push-bottom">
            <AccountAccess openRequest={accountPromptVersion} />
            <button type="button" className="rd-btn rd-btn-primary rd-btn-block rd-btn-lg" onClick={confirmJoinFromLink}><SignInIcon size={20} aria-hidden="true" />Coba gabung lagi</button>
          </div>}
      </main>
    ));
  }

  // ── Offline setup ─────────────────────────────────────────
  if (screen === "offline-setup") {
    return withMobileNav((
      <main className="rd-page rd-form-page">
        <RdHeader title="Latihan Lawan Bot" subtitle="Main offline di browser, tanpa internet." onBack={() => setScreen("home")} />
        <div className="rd-form">
          <label className="rd-label" htmlFor="rd-offline-name">Nama Anda</label>
          <div className="rd-input"><UserIcon size={19} aria-hidden="true" /><input id="rd-offline-name" value={name} onChange={(e) => saveName(e.target.value)} maxLength={20} /></div>
          <span className="rd-label" id="rd-bot-count-label">Jumlah Bot</span>
          <div className="rd-seg-buttons" role="group" aria-labelledby="rd-bot-count-label">
            {[1, 2, 3, 4].map((n) => <button key={n} type="button" className={botCount === n ? "is-active" : ""} aria-pressed={botCount === n} onClick={() => setBotCount(n)}>{n}</button>)}
          </div>
          <p className="rd-hint">Total {botCount + 1} pemain di meja.</p>
        </div>
        <button
          type="button"
          className="rd-btn rd-btn-primary rd-btn-block rd-btn-lg rd-push-bottom"
          onClick={() => {
            offline.start({ name, botCount, avatarStyle: myAvatar.style, avatarSeed: myAvatar.seed });
            setScreen("offline-play");
          }}
        >
          <RobotIcon size={20} aria-hidden="true" />Mulai Latihan
        </button>
      </main>
    ));
  }

  // ── Ceki Kilat intro ──────────────────────────────────────
  if (screen === "quick-match") {
    return withMobileNav((
      <QuickMatchIntro
        name={name}
        linked={accountLinked}
        connected={online.connected}
        busy={quickMatchBusy}
        error={online.error}
        onBack={() => setScreen("home")}
        onStart={() => {
          void requireLinkedAccount().then((allowed) => {
            if (!allowed) return;
            setQuickMatchBusy(true);
            void online.quickMatch(name).then((result) => {
              setQuickMatchBusy(false);
              if (result.ok) setScreen("online-lobby");
            });
          });
        }}
        accountLayer={<AccountAccess openRequest={accountPromptVersion} hideTrigger />}
      />
    ));
  }

  // ── Online lobby entry ────────────────────────────────────
  if (screen === "online-lobby" && !online.inRoom) {
    const accountLayer = <AccountAccess openRequest={accountPromptVersion} hideTrigger />;
    const errorLine = online.error ? <p className="rd-error" role="alert">{online.error}</p> : null;

    if (lobbyMode === "create") {
      const cancelCreate = () => {
        if (creatingRoom) {
          // The server may still answer; the room is closed as soon as it exists.
          createCancelledRef.current = true;
          setCreatingRoom(false);
        }
        setInvitePicks([]);
        setRoomName("");
        setScreen("home");
      };
      const submit = () => {
        void requireLinkedAccount().then(async (allowed) => {
          if (!allowed) return;
          createCancelledRef.current = false;
          setCreatingRoom(true);
          const res = await online.createRoom(name, { visibility, roomName: roomName.trim() || undefined, maxPlayers });
          if (createCancelledRef.current) {
            createCancelledRef.current = false;
            if (res.ok) await online.closeRoom();
            setRoomInUrl(null);
            setScreen("home");
            return;
          }
          if (res.ok && res.code) {
            const createdCode = res.code;
            setRoomInUrl(createdCode);
            setPendingLinkCode(null);
            if (invitePicks.length) {
              const picks = invitePicks;
              setInvitePicks([]);
              const results = await Promise.all(picks.map((id) => inviteWithRetry(id, createdCode)));
              const sent = results.filter((result) => result.ok).length;
              setShareHint(sent === picks.length ? `Undangan terkirim ke ${sent} teman.` : `Undangan terkirim ke ${sent} dari ${picks.length} teman.`);
              window.setTimeout(() => setShareHint(null), 4000);
            }
          }
          setCreatingRoom(false);
        });
      };
      return withMobileNav((
        <main className="rd-page rd-form-page">
          <RdHeader title="Buat Meja" subtitle="Atur meja sesuai keinginanmu." onBack={cancelCreate} backLabel="Batal buat meja" />
          {accountLayer}
          <div className="rd-form">
            <label className="rd-label" htmlFor="rd-room-name">Nama Meja</label>
            <div className="rd-input">
              <TextboxIcon size={19} aria-hidden="true" />
              <input id="rd-room-name" value={roomName} onChange={(e) => setRoomName(e.target.value)} placeholder="Contoh: Meja Teman" maxLength={32} />
            </div>
            <span className="rd-label" id="rd-room-type">Tipe Meja</span>
            <div className="rd-type-grid" role="group" aria-labelledby="rd-room-type">
              <button type="button" className={visibility === "public" ? "is-active" : ""} aria-pressed={visibility === "public"} onClick={() => setVisibility("public")}>
                <GlobeIcon size={26} aria-hidden="true" /><strong>Publik</strong><small>Bisa ditemukan oleh semua pemain</small>
              </button>
              <button type="button" className={visibility === "private" ? "is-active" : ""} aria-pressed={visibility === "private"} onClick={() => setVisibility("private")}>
                <LockSimpleIcon size={26} aria-hidden="true" /><strong>Privat</strong><small>Hanya bisa dengan kode</small>
              </button>
            </div>
            <span className="rd-label" id="rd-room-size">Jumlah Pemain</span>
            <div className="rd-seg-buttons" role="group" aria-labelledby="rd-room-size">
              {[2, 3, 4, 5].map((n) => <button key={n} type="button" className={maxPlayers === n ? "is-active" : ""} aria-pressed={maxPlayers === n} onClick={() => setMaxPlayers(n)}>{n}</button>)}
            </div>
            <span className="rd-label">Undang Teman <em>(Opsional)</em></span>
            <button
              type="button"
              className="rd-input rd-input-button"
              onClick={() => void requireLinkedAccount().then((allowed) => { if (allowed) setFriendPickerOpen(true); })}
            >
              <UserPlusIcon size={19} aria-hidden="true" />
              <span>{invitePicks.length ? `${invitePicks.length} teman dipilih` : "Pilih teman untuk diundang"}</span>
              <CaretRightIcon size={18} aria-hidden="true" />
            </button>
          </div>
          {errorLine}
          <button type="button" className="rd-btn rd-btn-primary rd-btn-block rd-btn-lg" disabled={!online.connected || creatingRoom} onClick={submit}>
            <UserPlusIcon size={20} aria-hidden="true" />{creatingRoom ? "Membuat meja…" : "Buat Meja"}
          </button>
          <button type="button" className="rd-btn rd-btn-outline rd-btn-block" onClick={cancelCreate}>
            <XIcon size={18} aria-hidden="true" />{creatingRoom ? "Batalkan pembuatan meja" : "Batal"}
          </button>
          {!online.connected && <p className="rd-hint rd-center">Menghubungkan ke server…</p>}
          <p className="rd-switch-link">Sudah punya kode? <button type="button" onClick={() => setLobbyMode("join")}>Pakai Kode</button></p>
          {friendPickerOpen && (
            <FriendPickerModal
              selected={invitePicks}
              onClose={() => setFriendPickerOpen(false)}
              onConfirm={(ids) => { setInvitePicks(ids); setFriendPickerOpen(false); }}
              friendPresence={online.friendPresence}
              watchFriends={online.watchFriends}
            />
          )}
        </main>
      ));
    }

    if (lobbyMode === "join") {
      const submitCode = () => {
        void requireLinkedAccount().then(async (allowed) => {
          if (!allowed) return;
          setJoiningCode(true);
          const res = await online.joinRoom(joinCode, name);
          setJoiningCode(false);
          if (res.ok) {
            setRoomInUrl(res.code ?? joinCode);
            setPendingLinkCode(null);
          }
        });
      };
      const pasteCode = async () => {
        try {
          const pasted = extractRoomCode(await navigator.clipboard.readText());
          if (pasted) { setJoinCode(pasted); setShareHint(null); }
          else setShareHint("Clipboard tidak berisi kode meja.");
        } catch {
          setShareHint("Izinkan akses clipboard, atau ketik kodenya.");
        }
      };
      const currentBox = Math.min(joinCode.length, ROOM_CODE_LENGTH - 1);
      return withMobileNav((
        <main className="rd-page rd-form-page">
          <RdHeader title="Pakai Kode" subtitle={`Gabung ke meja yang sudah dibuat dengan kode ${ROOM_CODE_LENGTH} karakter.`} onBack={() => setLobbyMode("create")} />
          {accountLayer}
          <label className="rd-code-entry">
            <span className="rd-visually-hidden">Kode meja</span>
            <input
              value={joinCode}
              inputMode="text"
              autoCapitalize="characters"
              autoComplete="off"
              autoCorrect="off"
              spellCheck={false}
              maxLength={ROOM_CODE_LENGTH}
              onFocus={() => setCodeFocused(true)}
              onBlur={() => setCodeFocused(false)}
              onChange={(e) => setJoinCode(extractRoomCode(e.target.value))}
              onKeyDown={(e) => { if (e.key === "Enter" && joinCode.length === ROOM_CODE_LENGTH) submitCode(); }}
            />
            <span className="rd-code-boxes" aria-hidden="true">
              {Array.from({ length: ROOM_CODE_LENGTH }, (_, i) => (
                <span key={i} className={codeFocused && i === currentBox ? "is-current" : joinCode[i] ? "is-filled" : ""}>{joinCode[i] ?? ""}</span>
              ))}
            </span>
          </label>
          <button type="button" className="rd-btn rd-btn-outline rd-btn-pill rd-center-self" onClick={() => void pasteCode()}>
            <ClipboardTextIcon size={18} aria-hidden="true" />Tempel dari Clipboard
          </button>
          <p className="rd-hint rd-center">Ketuk kotak di atas untuk mengetik. Kode berisi huruf dan angka dari undangan temanmu.</p>
          {shareHint && <p className="rd-hint rd-center" role="status">{shareHint}</p>}
          {errorLine}
          <button
            type="button"
            className="rd-btn rd-btn-primary rd-btn-block rd-btn-lg rd-push-bottom"
            disabled={!online.connected || joinCode.length < ROOM_CODE_LENGTH || joiningCode}
            onClick={submitCode}
          >
            <SignInIcon size={20} aria-hidden="true" />{joiningCode ? "Menghubungkan…" : "Gabung ke Meja"}
          </button>
        </main>
      ));
    }

    const query = publicQuery.trim().toLowerCase();
    const rooms = online.publicRooms
      .filter((r) => !query || r.roomName.toLowerCase().includes(query) || r.ownerName.toLowerCase().includes(query) || r.code.toLowerCase().includes(query))
      .filter((r) => {
        const free = r.maxPlayers - r.playerCount;
        return publicFilter === "all" ? true : publicFilter === "open" ? free >= 2 : free === 1;
      })
      .sort((a, b) => publicSortBusy ? b.playerCount / b.maxPlayers - a.playerCount / a.maxPlayers : 0);
    return withMobileNav((
      <main className="rd-page rd-public">
        <RdHeader
          icon={<UsersThreeIcon size={26} />}
          title="Meja Publik"
          subtitle="Pilih meja yang tersedia dan langsung main."
          action={<button type="button" className="rd-text-action" disabled={!online.connected} onClick={() => online.refreshLobby()}><ArrowClockwiseIcon size={18} aria-hidden="true" />Muat Ulang</button>}
        />
        {accountLayer}
        <nav className="rd-seg" aria-label="Meja publik">
          <button type="button" className={publicTab === "rooms" ? "is-active" : ""} aria-pressed={publicTab === "rooms"} onClick={() => setPublicTab("rooms")}><UsersThreeIcon size={17} aria-hidden="true" />Meja Tersedia</button>
          <button type="button" className={publicTab === "replays" ? "is-active" : ""} aria-pressed={publicTab === "replays"} onClick={() => setPublicTab("replays")}><FilmStripIcon size={17} aria-hidden="true" />Tonton</button>
        </nav>
        {publicTab === "replays" ? <>
          <LiveGameList connected={online.connected} listLiveGames={online.listLiveGames} onWatch={(code) => { setLiveCode(code); setScreen("live"); }} />
          <h2 className="rd-section-label"><i />Replay selesai</h2>
          <ReplayList onOpen={(id) => { setReplayId(id); setScreen("replay"); }} />
        </> : <>
        <div className="rd-search-row">
          <label className="rd-input">
            <MagnifyingGlassIcon size={19} aria-hidden="true" />
            <span className="rd-visually-hidden">Cari meja</span>
            <input type="search" value={publicQuery} onChange={(e) => setPublicQuery(e.target.value)} placeholder="Cari meja atau host…" />
          </label>
          <button
            type="button"
            className={`rd-icon-square ${publicSortBusy ? "is-active" : ""}`}
            aria-pressed={publicSortBusy}
            onClick={() => setPublicSortBusy((value) => !value)}
            aria-label="Urutkan dari meja paling ramai"
            title="Urutkan dari meja paling ramai"
            data-tooltip="Urutkan dari meja paling ramai"
          >
            <SlidersHorizontalIcon size={20} aria-hidden="true" />
          </button>
        </div>
        <div className="rd-chips" role="group" aria-label="Saring meja">
          {([["all", "Semua"], ["open", "Tersedia"], ["almost", "Hampir Penuh"]] as const).map(([id, label]) => (
            <button key={id} type="button" className={publicFilter === id ? "is-active" : ""} aria-pressed={publicFilter === id} onClick={() => setPublicFilter(id)}>{label}</button>
          ))}
        </div>
        {shareHint && <p className="rd-error" role="status">{shareHint}</p>}
        {rooms.length > 0 ? (
          <ul className="rd-room-list">
            {rooms.map((r) => (
              <li key={r.code} className="rd-room-item">
                <span className="rd-icon-circle"><UsersThreeIcon size={20} aria-hidden="true" /></span>
                <div className="rd-room-info">
                  <strong>{r.roomName}</strong>
                  <small>Host: {r.ownerName}{r.botCount ? ` · ${r.botCount} bot` : ""}</small>
                </div>
                <div className="rd-room-side">
                  <span className="rd-room-count"><UsersIcon size={15} aria-hidden="true" />{r.playerCount} / {r.maxPlayers}</span>
                  <button
                    type="button"
                    className="rd-btn rd-btn-primary rd-btn-sm"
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
                </div>
              </li>
            ))}
          </ul>
        ) : (
          <div className="rd-empty-card">
            <UsersThreeIcon size={30} aria-hidden="true" />
            <strong>{online.publicRooms.length ? "Tidak ada meja yang cocok." : "Belum ada meja lain."}</strong>
            <span>Coba ubah filter atau muat ulang.</span>
          </div>
        )}
        <div className="rd-inline-actions">
          <button type="button" className="rd-btn rd-btn-outline" onClick={() => void requireLinkedAccount().then((allowed) => { if (allowed) setLobbyMode("create"); })}><UserPlusIcon size={18} aria-hidden="true" />Buat Meja</button>
          <button type="button" className="rd-btn rd-btn-outline" onClick={() => void requireLinkedAccount().then((allowed) => { if (allowed) setLobbyMode("join"); })}><SignInIcon size={18} aria-hidden="true" />Pakai Kode</button>
        </div>
        <span className={`rd-server-status ${online.connected ? "is-on" : ""}`}><i />{online.connected ? "Server terhubung" : "Menghubungkan ke server…"}</span>
        {errorLine}
        </>}
      </main>
    ));
  }

  const closeSpectator = () => { setLobbyMode("public"); setPublicTab("replays"); setScreen("online-lobby"); };
  if (screen === "live" && liveCode) {
    return <Suspense fallback={<div className="community-loading" role="status">Menyiapkan meja…</div>}>
      <LiveViewer code={liveCode} connected={online.connected} watchLiveGame={online.watchLiveGame} onClose={closeSpectator} />
      {incomingInviteLayer}
    </Suspense>;
  }
  if (screen === "replay" && replayId) {
    return <Suspense fallback={<div className="community-loading" role="status">Menyiapkan meja…</div>}>
      <ReplayViewer replayId={replayId} onClose={closeSpectator} />
      {incomingInviteLayer}
    </Suspense>;
  }

  if (screen === "profile") return withMobileNav(<ProfilePage onClose={() => setScreen("home")} onNameChange={saveName} initialTab={profileInitialTab} />);
  if (screen === "shared-profile" && sharedProfileCode) return withMobileNav(<SharedProfilePage playerCode={sharedProfileCode} onClose={() => setScreen("home")} />);
  if (screen === "catalog") return withMobileNav(<CardCatalog onClose={() => setScreen("learn")} />);
  if (screen === "learn") return withMobileNav(<LearnPage onClose={() => setScreen("home")} onOpenTutorial={onOpenTutorial} onOpenCards={() => setScreen("catalog")} />);
  if (screen === "store") return withMobileNav(<StorePage onClose={() => setScreen("home")} />);
  if (screen === "notifications") return withMobileNav(<NotificationCenter onClose={() => setScreen("home")} onUnreadCountChange={setUnreadNotifications} onJoinRoom={joinRoomByCode} />);
  if (screen === "community") return withMobileNav(<CommunityPage
    onClose={() => setScreen("home")}
    friendPresence={online.friendPresence}
    watchFriends={online.watchFriends}
    onJoinInvite={joinFriendInvite}
    onInviteFriend={inviteFriendToPlay}
  />);

  // ── Home ──────────────────────────────────────────────────
  return withMobileNav((
    <main className="rd-page rd-home">
      <section className="rd-home-hero">
        <TempleScene />
        <div className="rd-home-fan" aria-hidden="true">
          <CardView card={{ instanceId: "home-card-1", cardId: "red_flower" }} />
          <CardView card={{ instanceId: "home-card-2", cardId: "old_thousand" }} />
          <CardView card={{ instanceId: "home-card-3", cardId: "white_flower" }} />
        </div>
      </section>
      <div className="rd-home-welcome">
        <h2>Selamat Datang<br />di Ceki Bali</h2>
        <p>Main Ceki secara online, mudah, cepat, dan bersama komunitas.</p>
      </div>
      <div className="rd-home-actions">
        <button type="button" className="rd-action-card is-primary" onClick={() => void requireLinkedAccount().then((allowed) => { if (allowed) setScreen("quick-match"); })}>
          <span className="rd-action-icon"><LightningIcon size={26} weight="fill" aria-hidden="true" /></span>
          <span className="rd-action-text"><strong>Ceki Kilat</strong><small>{accountLinked ? "Cari lawan otomatis sekarang" : "Daftar / masuk dulu untuk main"}</small></span>
          <CaretRightIcon size={22} aria-hidden="true" />
        </button>
        <button type="button" className="rd-action-card" onClick={() => void requireLinkedAccount().then((allowed) => { if (allowed) openLobby("create"); })}>
          <span className="rd-action-icon"><UsersThreeIcon size={26} aria-hidden="true" /></span>
          <span className="rd-action-text"><strong>Buat / Gabung Meja</strong><small>{accountLinked ? "Buat meja baru atau pakai kode" : "Daftar / masuk dulu untuk main"}</small></span>
          <CaretRightIcon size={22} aria-hidden="true" />
        </button>
        <button type="button" className="rd-action-card is-quiet" onClick={() => setScreen("offline-setup")}>
          <span className="rd-action-icon"><RobotIcon size={24} aria-hidden="true" /></span>
          <span className="rd-action-text"><strong>Latihan Lawan Bot</strong><small>Tanpa akun · main offline melawan 1–4 bot</small></span>
          <CaretRightIcon size={22} aria-hidden="true" />
        </button>
        <button type="button" className="rd-action-card rd-daily-task-link" onClick={() => { setProfileInitialTab("rewards"); setScreen("profile"); }}>
          <span className="rd-action-icon"><ClipboardTextIcon size={24} aria-hidden="true" /></span>
          <span className="rd-action-text"><strong>Tugas harian</strong><small>{pendingDailyTasks ? `${pendingDailyTasks} tugas menunggu · lihat hadiah` : "Lihat progres dan hadiah hari ini"}</small></span>
          {pendingDailyTasks > 0 && <i className="rd-task-alert" aria-label={`${pendingDailyTasks} tugas belum diklaim`} />}
          <CaretRightIcon size={22} aria-hidden="true" />
        </button>
      </div>
      <nav className="rd-home-links" aria-label="Panduan dan akun">
        <button type="button" onClick={() => setScreen("learn")}><BookOpenTextIcon size={17} aria-hidden="true" />Cara bermain &amp; kartu</button>
        <AccountAccess onOpenProfile={() => setScreen("profile")} openRequest={accountPromptVersion} hideTrigger={accountLinked} />
      </nav>
      <p className="rd-culture-note">
        <strong>Ceki adalah warisan budaya Bali.</strong> Platform ini untuk bermain sehat sambil belajar, tanpa taruhan atau hadiah uang.
      </p>
    </main>
  ));
}

function QuickMatchIntro({ name, linked, connected, busy, error, onBack, onStart, accountLayer }: {
  name: string;
  linked: boolean;
  connected: boolean;
  busy: boolean;
  error: string | null;
  onBack: () => void;
  onStart: () => void;
  accountLayer: ReactNode;
}) {
  const avatar = useMyAvatar();
  return (
    <main className="rd-page rd-kilat">
      <RdHeader title="Ceki Kilat" onBack={onBack} />
      {accountLayer}
      <section className="rd-kilat-hero">
        <TempleScene />
        <span className="rd-kilat-emblem"><LightningIcon size={46} weight="fill" aria-hidden="true" /></span>
      </section>
      <h2 className="rd-kilat-title">Ceki Kilat</h2>
      <p className="rd-kilat-copy">Cari lawan secara otomatis dan langsung main!</p>
      <span className={`rd-status-pill ${connected ? "is-on" : ""}`} role="status"><i />{connected ? "Siap mencarikan lawan…" : "Menghubungkan ke server…"}</span>
      <div className="rd-kilat-seats" aria-label="Kursi meja Ceki Kilat">
        <span className="rd-kilat-seat">
          <PlayerAvatar name={name} avatar_style={avatar.style} avatar_seed={avatar.seed} frame={avatar.frame} rank_rp={avatar.rankRp} className="rd-seat-avatar" />
          <RankBadge rp={avatar.rankRp} compact />
        </span>
        {[0, 1, 2].map((i) => <span key={i} className="rd-seat-empty" aria-hidden="true"><UserIcon size={22} /></span>)}
        <span className="rd-seat-empty is-more" aria-hidden="true">•••</span>
      </div>
      <div className="rd-kilat-eta">
        <span>Perkiraan waktu tunggu</span>
        <strong>maks. 2 menit</strong>
        <small>Kursi yang belum terisi akan diisi bot.</small>
      </div>
      {error && <p className="rd-error" role="alert">{error}</p>}
      {!linked && <p className="rd-hint rd-center">Ceki Kilat perlu akun. Daftar atau masuk dengan Google, gratis.</p>}
      <button type="button" className="rd-btn rd-btn-primary rd-btn-block rd-btn-lg rd-push-bottom" disabled={linked && (!connected || busy)} onClick={onStart}>
        {linked ? <LightningIcon size={20} weight="fill" aria-hidden="true" /> : <SignInIcon size={20} aria-hidden="true" />}
        {!linked ? "Daftar / Masuk untuk main" : busy ? "Mencari meja…" : "Mulai Ceki Kilat"}
      </button>
    </main>
  );
}

function QuickMatchCountdown({ startedAt, waitMs = 120_000 }: { startedAt: number; waitMs?: number }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  const seconds = Math.max(0, Math.ceil((startedAt + waitMs - now) / 1000));
  return <>
    <strong>{Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, "0")}</strong>
    <small>Kursi yang belum terisi diisi bot saat waktu habis.</small>
  </>;
}

const NAV_ITEMS: { id: NavTab; label: string; Icon: typeof HouseIcon }[] = [
  { id: "home", label: "Beranda", Icon: HouseIcon },
  { id: "store", label: "Store", Icon: StorefrontIcon },
  { id: "public", label: "Meja Publik", Icon: UsersThreeIcon },
  { id: "community", label: "Komunitas", Icon: UsersIcon },
  { id: "profile", label: "Profil", Icon: UserIcon },
];

function RdBottomNav({ active, onNavigate }: { active: NavTab | null; onNavigate: (tab: NavTab) => void }) {
  return <nav className="rd-bottomnav" aria-label="Navigasi utama">
    {NAV_ITEMS.map(({ id, label, Icon }) => (
      <button key={id} type="button" className={active === id ? "is-active" : ""} aria-current={active === id ? "page" : undefined} onClick={() => onNavigate(id)}>
        <Icon size={23} weight={active === id ? "fill" : "regular"} aria-hidden="true" /><span>{label}</span>
      </button>
    ))}
  </nav>;
}

function AnimatedCurrency({ value }: { value: number }) {
  const [display, setDisplay] = useState(value);
  const [bump, setBump] = useState(false);
  const current = useRef(value);
  useEffect(() => {
    const from = current.current;
    if (from === value) return;
    current.current = value;
    const started = performance.now();
    const duration = 620;
    if (value > from) setBump(true);
    let frame = 0;
    const tick = (time: number) => {
      const t = Math.min(1, (time - started) / duration);
      const eased = 1 - (1 - t) ** 3;
      setDisplay(Math.round(from + (value - from) * eased));
      if (t < 1) frame = requestAnimationFrame(tick);
      else window.setTimeout(() => setBump(false), 260);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [value]);
  return <span className={`rd-currency-number ${bump ? "is-bumping" : ""}`} aria-live="polite">{display.toLocaleString("id-ID")}</span>;
}

function DailyChestModal({ streak, busy, award, error, onClaim, onClose }: {
  streak: number; busy: boolean; award: number | null; error: string | null; onClaim: () => void; onClose: () => void;
}) {
  return <div className="community-modal-backdrop daily-chest-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget && !busy) onClose(); }}>
    <section className={`community-player-modal daily-chest-modal ${award != null ? "has-award" : ""}`} role="dialog" aria-modal="true" aria-labelledby="daily-chest-title">
      <button className="community-modal-close" type="button" onClick={onClose} aria-label="Tutup" title="Tutup"><XIcon size={20} aria-hidden="true" /></button>
      <span className="home-eyebrow">HADIAH HARIAN</span>
      <h2 id="daily-chest-title">Peti kejutan hari ini</h2>
      <p className="daily-chest-copy">Check-in setiap hari dan jaga streak-mu. Setiap hari berisi 1–10 koin acak.</p>
      <div className={`daily-chest-art ${busy ? "is-opening" : ""} ${award != null ? "is-opened" : ""}`} aria-hidden="true">
        <span className="daily-chest-rays" />
        <TreasureChestIcon size={104} weight="duotone" />
        {award != null && <strong className="daily-chest-reward">+{award}</strong>}
      </div>
      <div className="daily-chest-streak"><span>Streak check-in</span><strong>{streak} hari</strong><small>{streak % 7 === 6 ? "Besok streak 7 hari, bonus +10 koin!" : `Setiap 7 hari berturut-turut ada bonus +10 koin · ${7 - (streak % 7)} hari lagi`}</small></div>
      {error && <p className="rd-error" role="alert">{error}</p>}
      {award != null && <p className="daily-chest-success">Kamu mendapat <strong>{award} koin</strong>. Saldo di navbar sudah diperbarui.</p>}
      <div className="community-modal-actions">
        {award == null ? <><button type="button" className="secondary" onClick={onClose} disabled={busy}>Nanti</button><button type="button" onClick={onClaim} disabled={busy}><TreasureChestIcon size={18} aria-hidden="true" />{busy ? "Membuka peti…" : "Buka peti"}</button></> : <button type="button" onClick={onClose}>Selesai</button>}
      </div>
    </section>
  </div>;
}

function RankProgressModal({ loading, data, onClose }: {
  loading: boolean;
  data: { season_name: string; rp: number; peak_rp: number; matches: number; wins: number; losses: number; draws: number } | null;
  onClose: () => void;
}) {
  const current = rankOf(data?.rp ?? 0);
  const next = current.nextAt == null ? null : rankOf(current.nextAt);
  const remaining = current.nextAt == null ? 0 : Math.max(0, current.nextAt - current.rp);
  return <div className="community-modal-backdrop rank-progress-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
    <section className="community-player-modal rank-progress-modal" role="dialog" aria-modal="true" aria-labelledby="rank-progress-title">
      <button className="community-modal-close" type="button" onClick={onClose} aria-label="Tutup" title="Tutup"><XIcon size={20} aria-hidden="true" /></button>
      <span className="home-eyebrow">{data?.season_name || "MUSIM INI"}</span>
      <h2 id="rank-progress-title">Progres Poin Rank</h2>
      {loading ? <p className="rd-hint">Memuat progres musim…</p> : data ? <>
        <div className="rank-progress-route">
          <div><RankBadge rp={current.rp} className="is-large" /><strong>{current.label}</strong><small>{current.rp.toLocaleString("id-ID")} RP</small></div>
          <ArrowRightIcon size={24} weight="bold" aria-hidden="true" />
          <div>{next ? <><RankBadge rp={current.nextAt} className="is-large" /><strong>{next.label}</strong><small>{current.nextAt?.toLocaleString("id-ID")} RP</small></> : <><RankBadge rp={current.rp} className="is-large" /><strong>Puncak musim</strong><small>Raja Ceki</small></>}</div>
        </div>
        <div className="rank-progress-meter-label"><span>Progress rank</span><strong>{next ? `${remaining.toLocaleString("id-ID")} RP lagi` : "Rank tertinggi"}</strong></div>
        <div className="rank-progress-meter" role="progressbar" aria-valuenow={Math.round(current.progress * 100)} aria-valuemin={0} aria-valuemax={100}><i style={{ width: `${Math.round(current.progress * 100)}%` }} /></div>
        <div className="rank-season-stats">
          <div><strong>{data.matches}</strong><span>Main</span></div><div><strong>{data.wins}</strong><span>Menang</span></div>
          <div><strong>{data.losses}</strong><span>Kalah</span></div><div><strong>{data.draws}</strong><span>Nyapih</span></div>
          <div><strong>{data.peak_rp.toLocaleString("id-ID")}</strong><span>RP tertinggi</span></div>
        </div>
        <p className="rd-hint">Poin Rank diperoleh dari pertandingan online pada musim ini. RP adalah nilai peringkat dan tidak digunakan untuk belanja.</p>
      </> : <p className="rd-hint">Progres rank musim ini hanya tersedia setelah masuk dengan akun.</p>}
      <div className="community-modal-actions"><button type="button" onClick={onClose}>Tutup</button></div>
    </section>
  </div>;
}

function CurrencySummary({ rankRp, walletCoins, onOpenRank }: { rankRp: number | null; walletCoins: number; onOpenRank: () => void }) {
  const rp = rankRp ?? 0;
  return <div className="rd-currency-summary" role="group" aria-label="Poin pemain">
    <button type="button" className="rd-currency-chip rd-currency-rank" onClick={onOpenRank} data-tooltip="Lihat progres rank" aria-label={`Poin Rank ${rp.toLocaleString("id-ID")}, lihat progres rank`}>
      <RankBadge rp={rp} compact />
      <span className="rd-currency-amount"><AnimatedCurrency value={rp} /><small>RP</small></span>
    </button>
    <span className="rd-currency-chip" aria-label={`Saldo Koin belanja ${walletCoins.toLocaleString("id-ID")}`}>
      <CoinsIcon size={19} weight="duotone" aria-hidden="true" />
      <span className="rd-currency-amount"><AnimatedCurrency value={walletCoins} /><small>Koin</small></span>
    </span>
  </div>;
}

function RdMobileTopBar({ onNavigate, unreadCount, onOpenNotifications, notificationsActive, rankRp, walletCoins, onOpenRank }: {
  onNavigate: (tab: NavTab) => void;
  unreadCount: number;
  onOpenNotifications: () => void;
  notificationsActive: boolean;
  rankRp: number | null;
  walletCoins: number;
  onOpenRank: () => void;
}) {
  return <header className="rd-mobile-topbar">
    <button type="button" className="rd-mobile-topbar-brand" onClick={() => onNavigate("home")} aria-label="Ceki Bali, beranda">
      <img src="/ceki-logo.png" alt="" />
    </button>
    <CurrencySummary rankRp={rankRp} walletCoins={walletCoins} onOpenRank={onOpenRank} />
    <button type="button" className={`rd-icon-btn rd-bell ${notificationsActive ? "is-active" : ""}`} onClick={onOpenNotifications}
      aria-label={`Notifikasi${unreadCount ? `, ${unreadCount} belum dibaca` : ""}`} title="Notifikasi" data-tooltip="Notifikasi">
      <BellIcon size={23} aria-hidden="true" />
      {unreadCount > 0 && <i>{unreadCount > 9 ? "9+" : unreadCount}</i>}
    </button>
  </header>;
}

function RdTopNav({ active, onNavigate, unreadCount, onOpenNotifications, notificationsActive, rankRp, walletCoins, onOpenRank }: {
  active: NavTab | null;
  onNavigate: (tab: NavTab) => void;
  unreadCount: number;
  onOpenNotifications: () => void;
  notificationsActive: boolean;
  rankRp: number | null;
  walletCoins: number;
  onOpenRank: () => void;
}) {
  return <header className="rd-topnav">
    <button type="button" className="rd-topnav-brand" onClick={() => onNavigate("home")} aria-label="Ceki Bali, beranda">
      <img className="rd-brand-mark" src="/ceki-logo.png" alt="" />
    </button>
    <nav aria-label="Navigasi utama">
      {NAV_ITEMS.map(({ id, label, Icon }) => (
        <button key={id} type="button" className={active === id ? "is-active" : ""} aria-current={active === id ? "page" : undefined} onClick={() => onNavigate(id)}>
          <Icon size={20} weight={active === id ? "fill" : "regular"} aria-hidden="true" />{label}
        </button>
      ))}
    </nav>
    <div className="rd-topnav-tools">
    <CurrencySummary rankRp={rankRp} walletCoins={walletCoins} onOpenRank={onOpenRank} />
    <button
      type="button"
      className={`rd-icon-btn rd-bell ${notificationsActive ? "is-active" : ""}`}
      onClick={onOpenNotifications}
      aria-label={`Notifikasi${unreadCount ? `, ${unreadCount} belum dibaca` : ""}`}
      title="Notifikasi"
      data-tooltip="Notifikasi"
    >
      <BellIcon size={23} aria-hidden="true" />
      {unreadCount > 0 && <i>{unreadCount > 9 ? "9+" : unreadCount}</i>}
    </button>
    </div>
  </header>;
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
    body: "Mecari perlu 1 soca, 2 serigat dan sepasang kartu kembar. Nyaga perlu 2 atau 3 soca dan dua kartu setepi.",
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
    title: "Dua pasangan ditunggu",
    body: "Jika lima kartu setepi terdiri dari dua pasang kembar dan satu penyelah, kedua pasangan sama-sama ditunggu. Pasangan yang tidak lengkap ikut penyelah menjadi serigat dua.",
    visual: "discard",
    note: "Contoh A A B B C: kartu A ketiga atau B ketiga sama-sama membuatmu menang.",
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
  useApplyCosmetics();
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
  const [rankUpDemo, setRankUpDemo] = useState(() => rankUpDemoFromUrl());
  const closeRankUpDemo = useCallback(() => {
    setRankUpDemo(null);
    const url = new URL(window.location.href);
    url.searchParams.delete("demo");
    window.history.replaceState(null, "", url);
  }, []);
  return <>
    <AppContent onOpenTutorial={() => setTutorialOpen(true)} />
    {tutorialOpen && <TutorialOverlay onClose={closeTutorial} />}
    {splashPhase && <SplashIntro exiting={splashPhase === "closing"} />}
    {rankUpDemo && splashPhase !== "opening" && <RankUpOverlay key={rankUpDemo.rpAfter} result={rankUpDemo} onClose={closeRankUpDemo} />}
  </>;
}

/**
 * Preview of the promotion overlay on a local server only, without playing:
 * /?demo=naik-tier (Slaka I → Mas III) or /?demo=naik-divisi (Mas III → Mas II).
 */
function rankUpDemoFromUrl(): RankMatchResult | null {
  const local = import.meta.env.DEV || ["localhost", "127.0.0.1"].includes(window.location.hostname);
  const demo = new URLSearchParams(window.location.search).get("demo");
  if (!local || (demo !== "naik-tier" && demo !== "naik-divisi")) return null;
  const [rpBefore, rpAfter] = demo === "naik-tier" ? [480, 520] : [620, 640];
  return { matchId: null, ranked: true, outcome: "Ngambah", delta: rpAfter - rpBefore, rpBefore, rpAfter, reasons: ["ngambah"] };
}
