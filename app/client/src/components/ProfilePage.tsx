import { useEffect, useMemo, useState } from "react";
import type { User } from "@supabase/supabase-js";
import { supabase } from "../lib/supabase";
import { getBrowserValue, removeBrowserValue, setBrowserValue } from "../lib/browserStorage";
import { AVATAR_STYLES, randomAvatarSeed, type AvatarStyleId } from "../lib/avatars";
import { PlayerAvatar } from "./PlayerAvatar";
import { RankBadge } from "./RankBadge";
import { SeasonPanel, toMyRank, type FrameRow, type MyRank } from "./SeasonPanel";
import { rankOf } from "@ceki/shared";
import { usePublicSettings } from "../lib/publicSettings";
import { AccountAccess } from "./AccountAccess";
import { RdHeader } from "./redesign/Decor";
import { PermissionSettings } from "./PermissionSettings";
import { AVATAR_CHANGED_EVENT } from "../hooks/useMyAvatar";
import { ShareSheet } from "./ShareSheet";
import { SITE_URL, logoFile, nativeShare, type ShareStatus } from "../lib/share";
import { seasonName } from "../lib/season";
import { publishWalletBalance } from "../lib/walletBalance";
import { CaretRightIcon, CheckIcon, ClockCounterClockwiseIcon, CoinsIcon, CopyIcon, DiceFiveIcon, EqualsIcon, FireIcon, GearSixIcon, GiftIcon, LockSimpleIcon, MapPinIcon, MedalIcon, ShareNetworkIcon, SignOutIcon, TrophyIcon, UserIcon, XIcon } from "@phosphor-icons/react";

type GameOutcome = "Ngandang" | "Ngambah" | "Kalah" | "Nyapih";
type GameHistoryRow = {
  game_key: string;
  mode: "online" | "offline";
  room_code: string | null;
  outcome: GameOutcome;
  opponent_count: number;
  opponents: string[];
  played_at: string;
};
type GameStats = { total: number; wins: number; losses: number; nyapih: number; ngandang: number; ngambah: number; online: number; offline: number };
type DailyRewards = { points: number; current_streak: number; best_streak: number; last_claim_day: string | null; claimed_today: boolean };
function toDailyRewards(row: DailyRewards): DailyRewards {
  return { points: Number(row.points), current_streak: Number(row.current_streak), best_streak: Number(row.best_streak), last_claim_day: row.last_claim_day, claimed_today: row.claimed_today };
}
type DailyChallenge = { challenge_code: string; title: string; description: string; target: number; progress: number; reward: number; completed: boolean; claimed: boolean };
const BALI_REGIONS = ["Denpasar", "Badung", "Gianyar", "Tabanan", "Bangli", "Klungkung", "Karangasem", "Buleleng", "Jembrana"];
type ProfileTab = "history" | "season" | "rewards" | "badges" | "settings";
const PROFILE_TABS: { id: Exclude<ProfileTab, "settings">; label: string; Icon: typeof UserIcon }[] = [
  { id: "history", label: "Riwayat", Icon: ClockCounterClockwiseIcon },
  { id: "season", label: "Musim", Icon: TrophyIcon },
  { id: "rewards", label: "Hadiah", Icon: GiftIcon },
  { id: "badges", label: "Lencana", Icon: MedalIcon },
];

export function ProfilePage({ onClose, onNameChange, initialTab = "history" }: { onClose: () => void; onNameChange: (name: string) => void; initialTab?: ProfileTab }) {
  const [user, setUser] = useState<User | null>(null);
  const [playerCode, setPlayerCode] = useState<string | null>(null);
  const [playerName, setPlayerName] = useState(() => getBrowserValue("ceki-name") || "Pemain");
  const [nameDraft, setNameDraft] = useState(() => getBrowserValue("ceki-name") || "Pemain");
  const [savingName, setSavingName] = useState(false);
  const [profileNotice, setProfileNotice] = useState<string | null>(null);
  const [codeCopied, setCodeCopied] = useState(false);
  const [matches, setMatches] = useState<GameHistoryRow[]>([]);
  const [stats, setStats] = useState<GameStats>({ total: 0, wins: 0, losses: 0, nyapih: 0, ngandang: 0, ngambah: 0, online: 0, offline: 0 });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [signingOut, setSigningOut] = useState(false);
  const [avatarStyle, setAvatarStyle] = useState<AvatarStyleId>("lorelei-neutral");
  const [avatarSeed, setAvatarSeed] = useState("ceki-player");
  const [avatarPickerOpen, setAvatarPickerOpen] = useState(false);
  const [savingAvatar, setSavingAvatar] = useState(false);
  const [dailyRewards, setDailyRewards] = useState<DailyRewards>({ points: 0, current_streak: 0, best_streak: 0, last_claim_day: null, claimed_today: false });
  const [claimingDaily, setClaimingDaily] = useState(false);
  const [challenges, setChallenges] = useState<DailyChallenge[]>([]);
  const [myRank, setMyRank] = useState<MyRank | null>(null);
  const publicSettings = usePublicSettings();
  const [frames, setFrames] = useState<FrameRow[]>([]);
  const equippedFrame = frames.find((frame) => frame.equipped)?.frame_code ?? null;
  const rankRp = myRank?.eligible ? myRank.rp : null;
  const [locationRegion, setLocationRegion] = useState("");
  const [locationShared, setLocationShared] = useState(false);
  const [locationSaving, setLocationSaving] = useState(false);
  const [activeTab, setActiveTab] = useState<ProfileTab>(initialTab);
  const [shareOpen, setShareOpen] = useState(false);
  const shareStatus = useMemo<ShareStatus>(() => {
    const url = new URL(SITE_URL);
    if (playerCode) url.searchParams.set("profile", playerCode);
    return {
      eyebrow: `${playerName || "Pemain"} · ${seasonName()}`,
      headline: `${stats.wins} kemenangan di Ceki Bali`,
      // The rank is drawn as a badge under the name, so the chips carry the other numbers.
      facts: [`${stats.total} main`, `Streak ${dailyRewards.current_streak} hari`, ...(playerCode ? [playerCode] : [])],
      text: `Aku sudah ${stats.wins} kali menang dari ${stats.total} pertandingan Ceki Bali${rankRp != null ? ` dan sekarang di rank ${rankOf(rankRp).label}` : ""}. Ayo main bareng!`,
      url: url.toString(),
      player: { name: playerName || "Pemain", avatarStyle, avatarSeed, frame: equippedFrame, rankRp, place: myRank?.place ?? null },
    };
  }, [playerCode, playerName, stats.wins, stats.total, rankRp, dailyRewards.current_streak, avatarStyle, avatarSeed, equippedFrame, myRank?.place]);

  useEffect(() => {
    const previousTitle = document.title;
    document.title = `${playerName || "Pemain"} · Profil Ceki Bali`;
    return () => { document.title = previousTitle; };
  }, [playerName]);

  useEffect(() => {
    let alive = true;
    const load = async () => {
      if (!supabase) {
        setError("Akun cloud belum aktif.");
        setLoading(false);
        return;
      }
      setLoading(true);
      setError(null);
      const { data: authData, error: authError } = await supabase.auth.getUser();
      if (!alive) return;
      const user = authData.user;
      const hasLinkedIdentity = Boolean(user?.email || user?.identities?.length);
      if (authError || !user || (user.is_anonymous && !hasLinkedIdentity)) {
        setUser(authData.user);
        setLoading(false);
        setError("Masuk dengan Google untuk melihat profil.");
        return;
      }
      setUser(authData.user);
      const dailyNotice = getBrowserValue("ceki-daily-reward-notice");
      if (dailyNotice) {
        setProfileNotice(dailyNotice);
        removeBrowserValue("ceki-daily-reward-notice");
      }
      const [history, summary] = await Promise.all([
        supabase.from("game_history")
          .select("game_key,mode,room_code,outcome,opponent_count,opponents,played_at")
          .eq("mode", "online").order("played_at", { ascending: false }).limit(60),
        supabase.rpc("get_my_game_stats"),
      ]);
      const [playerProfile, rewardData] = await Promise.all([
        supabase.from("profiles").select("player_code,display_name,avatar_style,avatar_seed").eq("id", user.id).maybeSingle(),
        supabase.rpc("get_my_daily_rewards"),
      ]);
      const [locationData, challengeData] = await Promise.all([
        supabase.from("profiles").select("location_region,location_lat,location_lng").eq("id", user.id).maybeSingle(),
        supabase.rpc("get_my_daily_challenges"),
      ]);
      const [rankData, frameData] = await Promise.all([supabase.rpc("get_my_rank"), supabase.rpc("get_my_frames")]);
      if (!alive) return;
      if (!rankData.error && rankData.data?.[0]) setMyRank(toMyRank(rankData.data[0] as MyRank));
      if (!frameData.error) setFrames((frameData.data ?? []) as FrameRow[]);
      let loadedProfile = playerProfile.data;
      if (!playerProfile.error && !loadedProfile) {
        const { data: sessionData } = await supabase.auth.getSession();
        if (sessionData.session) {
          try {
            const response = await fetch("/api/profile/ensure", {
              method: "POST",
              headers: { "Content-Type": "application/json", Authorization: `Bearer ${sessionData.session.access_token}` },
              body: JSON.stringify({ displayName: getBrowserValue("ceki-name") || "Pemain" }),
            });
            const result = await response.json() as { profile?: typeof playerProfile.data; error?: string };
            if (response.ok && result.profile) loadedProfile = result.profile;
            else setProfileNotice(result.error || "Profil pemain belum dapat dimuat. Coba muat ulang halaman.");
          } catch {
            setProfileNotice("Tidak bisa menghubungi server untuk menyiapkan profil. Coba muat ulang halaman.");
          }
        }
      }
      if (!playerProfile.error && loadedProfile) {
        const savedName = loadedProfile.display_name || getBrowserValue("ceki-name") || "Pemain";
        const savedAvatarStyle = "avatar_style" in loadedProfile ? loadedProfile.avatar_style : null;
        setPlayerCode(loadedProfile.player_code);
        setAvatarStyle(AVATAR_STYLES.some((style) => style.id === savedAvatarStyle) ? savedAvatarStyle as AvatarStyleId : "lorelei-neutral");
        setAvatarSeed(("avatar_seed" in loadedProfile ? loadedProfile.avatar_seed : null) || "ceki-player");
        setPlayerName(savedName);
        setNameDraft(savedName);
        setBrowserValue("ceki-name", savedName);
        onNameChange(savedName);
      } else if (playerProfile.error) {
        setProfileNotice(playerProfile.error.code === "42703" || playerProfile.error.code === "PGRST204"
          ? "Profil pemain belum lengkap. Terapkan migrasi 0003_public_player_identity.sql dan 0005_rewards_and_avatars.sql di Supabase."
          : playerProfile.error.message);
      } else if (!loadedProfile) {
        setProfileNotice("Profil pemain belum dapat dimuat. Coba muat ulang halaman.");
      }
      if (!locationData.error && locationData.data) {
        setLocationRegion(locationData.data.location_region ?? "");
        setLocationShared(locationData.data.location_lat != null && locationData.data.location_lng != null);
      }
      if (!challengeData.error) setChallenges((challengeData.data ?? []) as DailyChallenge[]);
      else if (challengeData.error.code === "PGRST202" || challengeData.error.code === "42883") setProfileNotice("Tantangan dan lokasi sekitar tersedia setelah migrasi 0006_notifications_location_challenges.sql diterapkan.");
      if (!rewardData.error && rewardData.data?.[0]) {
        const rewards = toDailyRewards(rewardData.data[0] as DailyRewards);
        setDailyRewards(rewards);
        publishWalletBalance(rewards.points);
      } else if (rewardData.error && (rewardData.error.code === "PGRST202" || rewardData.error.code === "42883")) {
        setProfileNotice("Poin harian belum aktif. Terapkan migrasi 0005_rewards_and_avatars.sql di Supabase.");
      }
      if (history.error || summary.error) {
        const missingMigration = [history.error?.code, summary.error?.code].some(code => code === "PGRST205" || code === "PGRST202" || code === "42P01");
        setError(missingMigration
          ? "Riwayat profil belum disiapkan di database. Terapkan migrasi 0002_player_game_history.sql di Supabase."
          : (history.error ?? summary.error)?.message ?? "Riwayat gagal dimuat.");
      } else {
        setMatches((history.data ?? []) as GameHistoryRow[]);
        const totals = summary.data?.[0] as GameStats | undefined;
        if (totals) setStats({
          total: Number(totals.total), wins: Number(totals.wins), losses: Number(totals.losses),
          nyapih: Number(totals.nyapih), ngandang: Number(totals.ngandang), ngambah: Number(totals.ngambah),
          online: Number(totals.online), offline: Number(totals.offline),
        });
      }
      setLoading(false);
    };
    void load();
    return () => { alive = false; };
  }, [onNameChange]);

  const savePlayerName = async () => {
    const normalizedName = nameDraft.trim();
    if (!normalizedName || normalizedName.length > 20) {
      setProfileNotice("Nama pemain harus berisi 1 sampai 20 karakter.");
      return;
    }
    if (!supabase || !user) return;
    setSavingName(true);
    setProfileNotice(null);
    const { error: updateError } = await supabase.from("profiles").update({ display_name: normalizedName }).eq("id", user.id);
    setSavingName(false);
    if (updateError) {
      setProfileNotice(updateError.message);
      return;
    }
    setPlayerName(normalizedName);
    setNameDraft(normalizedName);
    setBrowserValue("ceki-name", normalizedName);
    onNameChange(normalizedName);
    setProfileNotice("Nama pemain berhasil disimpan.");
  };

  const copyPlayerCode = async () => {
    if (!playerCode) return;
    try {
      await navigator.clipboard.writeText(playerCode);
      setCodeCopied(true);
      window.setTimeout(() => setCodeCopied(false), 1800);
    } catch {
      setProfileNotice("Kode pemain tidak dapat disalin pada browser ini.");
    }
  };
  const sharePlayerProfile = async () => {
    if (!playerCode) return;
    const url = new URL(window.location.origin);
    url.searchParams.set("profile", playerCode);
    const shareData = { title: `${playerName} · Profil Ceki Bali`, text: `Lihat profil ${playerName} di komunitas Ceki Bali dan ajak berteman.`, url: url.toString() };
    try {
      const outcome = await nativeShare({ ...shareData, file: await logoFile() });
      if (outcome === "unsupported") { await navigator.clipboard.writeText(shareData.url); setProfileNotice("Link profil disalin. Siapa pun yang membukanya akan langsung melihat profilmu."); }
    } catch (shareError) {
      if (shareError instanceof Error && shareError.name === "AbortError") return;
      try { await navigator.clipboard.writeText(shareData.url); setProfileNotice("Link profil disalin ke clipboard."); }
      catch { setProfileNotice("Link profil tidak bisa dibagikan dari browser ini."); }
    }
  };

  const saveAvatar = async (style: AvatarStyleId, seed: string) => {
    if (!supabase || !user) return;
    setSavingAvatar(true);
    const { error: updateError } = await supabase.from("profiles").update({ avatar_style: style, avatar_seed: seed }).eq("id", user.id);
    setSavingAvatar(false);
    if (updateError) { setProfileNotice(updateError.message); return; }
    setAvatarStyle(style);
    setAvatarSeed(seed);
    setAvatarPickerOpen(false);
    window.dispatchEvent(new CustomEvent(AVATAR_CHANGED_EVENT, { detail: { style, seed } }));
    setProfileNotice("Avatar berhasil diperbarui.");
  };

  const claimDaily = async () => {
    if (!supabase || claimingDaily || dailyRewards.claimed_today) return;
    setClaimingDaily(true);
    setProfileNotice(null);
    const { data, error: claimError } = await supabase.rpc("claim_daily_checkin");
    setClaimingDaily(false);
    if (claimError) { setProfileNotice(claimError.message); return; }
    const result = data?.[0];
    const { data: latest } = await supabase.rpc("get_my_daily_rewards");
    if (latest?.[0]) {
      const rewards = toDailyRewards(latest[0] as DailyRewards);
      setDailyRewards(rewards);
      publishWalletBalance(rewards.points);
    }
    setProfileNotice(result?.claimed ? `Check-in berhasil. +${result.points_awarded} koin, streak ${result.current_streak} hari.` : "Koin hari ini sudah diambil.");
  };

  const saveRegion = async (region: string) => {
    setLocationRegion(region);
    if (!supabase || !user) return;
    setLocationSaving(true);
    const { error: updateError } = await supabase.from("profiles").update({ location_region: region || null }).eq("id", user.id);
    setLocationSaving(false);
    setProfileNotice(updateError ? updateError.message : region ? `Daerah ${region} disimpan.` : "Daerah profil dihapus.");
  };
  const shareNearbyLocation = async () => {
    if (!navigator.geolocation || !supabase || !user) { setProfileNotice("Browser ini tidak mendukung lokasi."); return; }
    setLocationSaving(true);
    navigator.geolocation.getCurrentPosition(async ({ coords }) => {
      const lat = Math.round(coords.latitude * 10) / 10;
      const lng = Math.round(coords.longitude * 10) / 10;
      const { error: updateError } = await supabase!.from("profiles").update({ location_lat: lat, location_lng: lng }).eq("id", user!.id);
      setLocationSaving(false);
      setLocationShared(!updateError);
      setProfileNotice(updateError ? updateError.message : "Lokasi sekitar diaktifkan. Yang disimpan berupa area kasar, bukan titik GPS persis.");
    }, (geoError) => { setLocationSaving(false); setProfileNotice(geoError.code === geoError.PERMISSION_DENIED ? "Izin lokasi ditolak. Kamu tetap bisa memilih daerah secara manual." : "Lokasi tidak tersedia. Coba lagi atau pilih daerah secara manual."); }, { enableHighAccuracy: false, timeout: 8000, maximumAge: 300000 });
  };
  const removeNearbyLocation = async () => {
    if (!supabase || !user) return;
    setLocationSaving(true);
    const { error: updateError } = await supabase.from("profiles").update({ location_lat: null, location_lng: null }).eq("id", user.id);
    setLocationSaving(false);
    setLocationShared(false);
    setProfileNotice(updateError ? updateError.message : "Lokasi sekitar dihapus.");
  };
  const claimChallenge = async (code: string) => {
    if (!supabase) return;
    const { data, error: claimError } = await supabase.rpc("claim_daily_challenge", { p_code: code });
    if (claimError) { setProfileNotice(claimError.message); return; }
    const { data: fresh } = await supabase.rpc("get_my_daily_challenges");
    setChallenges((fresh ?? []) as DailyChallenge[]);
    if (data?.[0]?.claimed) {
      const { data: rewards } = await supabase.rpc("get_my_daily_rewards");
      if (rewards?.[0]) {
        const points = Number(rewards[0].points);
        setDailyRewards((current) => ({ ...current, points }));
        publishWalletBalance(points);
      }
      setProfileNotice(`Tantangan selesai. +${data[0].points_awarded} koin!`);
    } else setProfileNotice("Hadiah tantangan sudah diambil.");
  };

  const changeFrame = async (code: string) => {
    if (!supabase) return;
    const { error: frameError } = await supabase.rpc("set_my_frame", { p_code: code });
    if (frameError) { setProfileNotice(frameError.message); return; }
    setFrames((items) => items.map((item) => ({ ...item, equipped: item.frame_code === code })));
    window.dispatchEvent(new CustomEvent(AVATAR_CHANGED_EVENT, { detail: { frame: code } }));
    setProfileNotice(`Bingkai diganti: ${code === "rank" ? "ikuti rank" : code === "none" ? "tanpa bingkai" : "bingkai musim"}.`);
  };

  const badges = useMemo(() => [
    { id: "first-game", title: "Pemain Baru", detail: "Selesaikan pertandingan pertama", earned: stats.total >= 1 },
    { id: "first-win", title: "Kemenangan", detail: "Raih kemenangan pertama", earned: stats.wins >= 1 },
    { id: "regular", title: "Langganan Meja", detail: "Main 25 pertandingan", earned: stats.total >= 25 },
    { id: "ten-wins", title: "Jago Ceki", detail: "Menang 10 pertandingan", earned: stats.wins >= 10 },
    { id: "online", title: "Kawan Daring", detail: "Main 10 pertandingan online", earned: stats.online >= 10 },
    { id: "streak", title: "Rajin Hadir", detail: "Check-in 7 hari beruntun", earned: dailyRewards.best_streak >= 7 },
  ], [stats, dailyRewards.best_streak]);

  const signOut = async () => {
    if (!supabase) return;
    setSigningOut(true);
    const { error: signOutError } = await supabase.auth.signOut();
    setSigningOut(false);
    if (signOutError) setError(signOutError.message);
    else onClose();
  };

  const title = playerName || "Pemain Ceki";
  const isGuest = !loading && (!user || (user.is_anonymous && !user.email && !user.identities?.length));
  const outcomeView = (outcome: GameOutcome) => outcome === "Kalah"
    ? { label: "Kalah", tone: "loss", Icon: XIcon }
    : outcome === "Nyapih"
      ? { label: "Nyapih (seri)", tone: "draw", Icon: EqualsIcon }
      : { label: `Menang · ${outcome}`, tone: "win", Icon: TrophyIcon };
  return <main className="rd-page rd-profile">
    <RdHeader
      title={activeTab === "settings" ? "Pengaturan Profil" : "Profil"}
      onBack={activeTab === "settings" ? () => setActiveTab("history") : undefined}
      action={activeTab === "settings" ? undefined : <button type="button" className="rd-icon-btn" onClick={() => setActiveTab("settings")} aria-label="Pengaturan profil" title="Pengaturan profil" data-tooltip="Pengaturan profil"><GearSixIcon size={24} aria-hidden="true" /></button>}
    />

    <section className="rd-profile-hero">
      <button type="button" className="rd-avatar-wrap rd-profile-avatar-wrap" onClick={() => setAvatarPickerOpen(true)} disabled={isGuest} aria-label="Ubah avatar" title="Ubah avatar">
        <PlayerAvatar name={title} avatar_style={avatarStyle} avatar_seed={avatarSeed} frame={equippedFrame} rank_rp={rankRp} className="rd-profile-avatar" />
        {!isGuest && <i className="rd-presence is-online" />}
      </button>
      <div className="rd-profile-id">
        <h2 className="name-with-rank">{title}<RankBadge rp={rankRp} place={myRank?.place} /></h2>
        <span>Kode Pemain</span>
        <div className="rd-code-row">
          <button type="button" className="rd-code-pill" onClick={() => void copyPlayerCode()} disabled={!playerCode} aria-label="Salin kode pemain">
            <strong>{playerCode || "—"}</strong>{codeCopied ? <CheckIcon size={16} aria-hidden="true" /> : <CopyIcon size={16} aria-hidden="true" />}
          </button>
          <button type="button" className="rd-icon-square" onClick={() => void sharePlayerProfile()} disabled={!playerCode} aria-label="Bagikan profil" title="Bagikan profil" data-tooltip="Bagikan profil"><ShareNetworkIcon size={19} aria-hidden="true" /></button>
        </div>
        {!isGuest && <div className="rd-points-pill" aria-label={`${dailyRewards.points} koin`}>
          <CoinsIcon size={17} weight="fill" aria-hidden="true" />
          <strong>{dailyRewards.points.toLocaleString("id-ID")} koin</strong>
          <small>Tidak hangus · {myRank?.season_name ?? seasonName()}</small>
        </div>}
      </div>
    </section>
    {!isGuest && <button type="button" className="rd-btn rd-btn-outline rd-btn-block" onClick={() => setShareOpen(true)} disabled={loading}>
      <ShareNetworkIcon size={18} aria-hidden="true" />Bagikan status ke medsos
    </button>}

    {isGuest && <section className="rd-card rd-guest-card">
      <strong>Daftar / Masuk dulu</strong>
      <p>Masuk dengan Google untuk melihat statistik, riwayat, hadiah, dan kode pemain. Belum punya akun? Akun dibuat otomatis.</p>
      <AccountAccess />
    </section>}

    <section className="rd-stat-strip" aria-label="Statistik pertandingan">
      <div><strong>{stats.total}</strong><span>Dimainkan</span></div>
      <div><strong>{stats.wins}</strong><span>Menang</span></div>
      <div><strong>{stats.losses}</strong><span>Kalah</span></div>
      <div><strong>{(rankRp ?? 0).toLocaleString("id-ID")}</strong><span>Poin Rank</span></div>
    </section>

    {activeTab !== "settings" && <nav className="rd-seg" role="tablist" aria-label="Bagian profil">
      {PROFILE_TABS.map(({ id, label, Icon }, index) => <button key={id} type="button" role="tab" id={`profile-tab-${id}`}
        aria-selected={activeTab === id} aria-controls="profile-tab-panel" tabIndex={activeTab === id ? 0 : -1}
        className={activeTab === id ? "is-active" : ""} onClick={() => setActiveTab(id)} onKeyDown={(event) => {
          const nextIndex = event.key === "ArrowRight" ? (index + 1) % PROFILE_TABS.length
            : event.key === "ArrowLeft" ? (index - 1 + PROFILE_TABS.length) % PROFILE_TABS.length
            : event.key === "Home" ? 0 : event.key === "End" ? PROFILE_TABS.length - 1 : -1;
          if (nextIndex >= 0) {
            event.preventDefault();
            const nextTab = PROFILE_TABS[nextIndex]!.id;
            setActiveTab(nextTab);
            requestAnimationFrame(() => document.getElementById(`profile-tab-${nextTab}`)?.focus());
          }
        }}>
        <Icon size={17} weight={activeTab === id ? "fill" : "regular"} aria-hidden="true" /><span>{label}</span>
      </button>)}
    </nav>}
    {profileNotice && <p className="rd-notice" role="status">{profileNotice}</p>}

    <div className="rd-tab-panel" role="tabpanel" id="profile-tab-panel" aria-labelledby={activeTab === "settings" ? undefined : `profile-tab-${activeTab}`} key={activeTab}>
    {activeTab === "history" && <>
      <div className="rd-mini-stats" aria-label="Rincian pertandingan">
        <span>Ngandang <strong>{stats.ngandang}</strong></span>
        <span>Ngambah <strong>{stats.ngambah}</strong></span>
        <span>Nyapih <strong>{stats.nyapih}</strong></span>
      </div>
      {loading ? <div className="rd-empty-card">Memuat riwayat…</div> : error ? <div className="rd-empty-card" role="status">{error}</div> : matches.length === 0
        ? <div className="rd-empty-card"><ClockCounterClockwiseIcon size={28} aria-hidden="true" /><strong>Belum ada pertandingan.</strong><span>Hasil permainan online berikutnya akan muncul di sini.</span></div>
        : <div className="rd-list">{matches.map((match) => {
          const view = outcomeView(match.outcome);
          const played = formatPlayedAt(match.played_at);
          return <article className={`rd-list-item rd-history-item tone-${view.tone}`} key={`${match.game_key}-${match.played_at}`}>
            <span className="rd-icon-circle"><view.Icon size={19} weight="fill" aria-hidden="true" /></span>
            <div className="rd-list-text">
              <strong>{view.label}</strong>
              <small>{match.opponents.length ? `vs ${match.opponents.join(", ")}` : match.room_code ? `Meja ${match.room_code}` : `${match.opponent_count} lawan`}</small>
            </div>
            <time dateTime={match.played_at}><span>{played.day}</span><span>{played.time}</span></time>
          </article>;
        })}</div>}
    </>}

    {activeTab === "season" && <SeasonPanel rank={myRank} frames={frames} avatar={{ style: avatarStyle, seed: avatarSeed }} name={title}
      onFrameChange={changeFrame} onNotice={setProfileNotice} />}

    {activeTab === "rewards" && <>
      <section className="rd-card rd-reward-card" aria-label="Koin dan check-in harian">
        <div className="rd-reward-top">
          <div><span className="rd-label">Hadiah login harian</span><strong className="rd-reward-streak">{dailyRewards.current_streak} hari <FireIcon size={20} weight="fill" aria-hidden="true" /></strong></div>
          <div className="rd-reward-points"><strong>{dailyRewards.points.toLocaleString("id-ID")}</strong><span>koin</span></div>
        </div>
        <p className="rd-hint">Login setiap hari untuk menerima koin. Bonus streak bertambah setiap 3 hari, lebih besar setiap 7 hari. Rekor streak {dailyRewards.best_streak} hari.</p>
        <p className="rd-hint">Koin check-in, tantangan, berbagi hasil, dan hadiah RP masuk ke saldo Store yang sama. Setiap RP positif dari pertandingan online memberi jumlah Koin yang sama. Koin tidak hangus, sedangkan RP hanya untuk rank musim ini.</p>
        <button type="button" className="rd-btn rd-btn-primary rd-btn-block" onClick={() => void claimDaily()} disabled={claimingDaily || dailyRewards.claimed_today || loading || isGuest}>
          <GiftIcon size={18} aria-hidden="true" />{claimingDaily ? "Mengambil koin…" : dailyRewards.claimed_today ? "Hadiah hari ini sudah masuk" : `Ambil hadiah +${publicSettings.checkin_base} koin`}
        </button>
      </section>
      <h2 className="rd-section-label">Tantangan hari ini <em>koin non-tunai</em></h2>
      {challenges.length ? <div className="rd-list">{challenges.map((challenge) => <article key={challenge.challenge_code} className="rd-list-item rd-challenge-item">
        <div className="rd-list-text">
          <strong>{challenge.title}</strong>
          <small>{challenge.description}</small>
          <span className="rd-progress"><i style={{ width: `${Math.min(100, (challenge.progress / Math.max(1, challenge.target)) * 100)}%` }} /></span>
        </div>
        <div className="rd-challenge-side">
          <span>{challenge.progress}/{challenge.target}</span>
          <button type="button" className="rd-btn rd-btn-primary rd-btn-sm" disabled={!challenge.completed || challenge.claimed} onClick={() => void claimChallenge(challenge.challenge_code)}>
            {challenge.claimed ? <>+{challenge.reward} <CheckIcon size={13} aria-hidden="true" /></> : challenge.completed ? `Ambil +${challenge.reward}` : `+${challenge.reward} koin`}
          </button>
        </div>
      </article>)}</div> : <div className="rd-empty-card">Tantangan harian akan muncul setelah migrasi 0006 diterapkan.</div>}
    </>}

    {activeTab === "badges" && <>
      <h2 className="rd-section-label">Lencana <em>{badges.filter((badge) => badge.earned).length}/{badges.length} terbuka</em></h2>
      <div className="rd-badge-grid">{badges.map((badge) => <article className={`rd-badge ${badge.earned ? "is-earned" : "is-locked"}`} key={badge.id}>
        <span className="rd-icon-circle">{badge.earned ? <MedalIcon size={22} weight="fill" aria-hidden="true" /> : <LockSimpleIcon size={20} aria-hidden="true" />}</span>
        <strong>{badge.title}</strong><small>{badge.detail}</small>
      </article>)}</div>
    </>}

    {activeTab === "settings" && <>
      <section className="rd-form" aria-label="Nama pemain">
        <label className="rd-label" htmlFor="profile-player-name">Nama yang terlihat pemain lain</label>
        <div className="rd-input-with-action">
          <div className="rd-input"><UserIcon size={19} aria-hidden="true" /><input id="profile-player-name" value={nameDraft} maxLength={20} onChange={(event) => setNameDraft(event.target.value)} /></div>
          <button type="button" className="rd-btn rd-btn-primary" onClick={() => void savePlayerName()} disabled={savingName || nameDraft.trim() === playerName || isGuest}>{savingName ? "Menyimpan…" : "Simpan"}</button>
        </div>
        <span className="rd-label">Avatar</span>
        <button type="button" className="rd-input rd-input-button" onClick={() => setAvatarPickerOpen(true)} disabled={isGuest}>
          <PlayerAvatar name={title} avatar_style={avatarStyle} avatar_seed={avatarSeed} className="rd-inline-avatar" /><span>Ubah gaya avatar</span><CaretRightIcon size={18} aria-hidden="true" />
        </button>
        <span className="rd-label">Rincian pertandingan</span>
        <div className="rd-mini-stats">
          <span>Ngandang <strong>{stats.ngandang}</strong></span>
          <span>Ngambah <strong>{stats.ngambah}</strong></span>
          <span>Online <strong>{stats.online}</strong></span>
        </div>
        <span className="rd-label">Komunitas sekitar</span>
        <p className="rd-hint">Pilih kabupaten/kota agar bisa ditemukan di komunitas. Lokasi sekitar bersifat opsional dan disimpan sebagai area kasar, bukan titik GPS persis.</p>
        <label className="rd-select"><span className="rd-visually-hidden">Daerah</span><select id="profile-region" value={locationRegion} onChange={(event) => void saveRegion(event.target.value)} disabled={locationSaving || isGuest}><option value="">Pilih daerah Bali</option>{BALI_REGIONS.map((region) => <option key={region}>{region}</option>)}</select></label>
        {!locationShared
          ? <button type="button" className="rd-btn rd-btn-outline rd-btn-block" disabled={locationSaving || isGuest} onClick={() => void shareNearbyLocation()}><MapPinIcon size={18} aria-hidden="true" />{locationSaving ? "Meminta izin…" : "Aktifkan area sekitar"}</button>
          : <button type="button" className="rd-btn rd-btn-outline rd-btn-block" disabled={locationSaving} onClick={() => void removeNearbyLocation()}><MapPinIcon size={18} aria-hidden="true" />Hapus lokasi sekitar</button>}
      </section>
      <PermissionSettings disabled={Boolean(isGuest)} onNotice={setProfileNotice} />
      {!isGuest && <button type="button" className="rd-btn rd-btn-danger rd-btn-block" onClick={() => void signOut()} disabled={signingOut}><SignOutIcon size={18} aria-hidden="true" />{signingOut ? "Keluar…" : "Keluar akun"}</button>}
    </>}
    </div>
    {shareOpen && <ShareSheet title="Bagikan status" status={shareStatus} onClose={() => setShareOpen(false)} />}
    {avatarPickerOpen && <AvatarPicker initialStyle={avatarStyle} initialSeed={avatarSeed} saving={savingAvatar} onClose={() => setAvatarPickerOpen(false)} onSave={(style, seed) => void saveAvatar(style, seed)} />}
  </main>;
}

function AvatarPicker({ initialStyle, initialSeed, saving, onClose, onSave }: {
  initialStyle: AvatarStyleId; initialSeed: string; saving: boolean; onClose: () => void; onSave: (style: AvatarStyleId, seed: string) => void;
}) {
  const [style, setStyle] = useState<AvatarStyleId>(initialStyle);
  const [seed, setSeed] = useState(initialSeed);
  // Six characters of the chosen style, so the player picks a face instead of guessing seeds.
  const [choices, setChoices] = useState<string[]>(() => [initialSeed, ...Array.from({ length: 5 }, randomAvatarSeed)]);
  return <div className="community-modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
    <section className="community-player-modal rd-avatar-picker" role="dialog" aria-modal="true" aria-labelledby="avatar-picker-title">
      <button className="community-modal-close" type="button" onClick={onClose} aria-label="Tutup" title="Tutup" data-tooltip="Tutup"><XIcon size={20} aria-hidden="true" /></button>
      <span className="home-eyebrow">AVATAR PEMAIN</span><h2 id="avatar-picker-title">Pilih avatar</h2>
      <div className="rd-avatar-preview"><PlayerAvatar name="Pratinjau" avatar_style={style} avatar_seed={seed} className="rd-avatar-preview-img" /></div>
      <span className="rd-label">Gaya</span>
      <div className="rd-avatar-styles" role="radiogroup" aria-label="Gaya avatar">{AVATAR_STYLES.map((item) => <button type="button" role="radio" aria-checked={style === item.id} key={item.id} className={style === item.id ? "is-active" : ""} onClick={() => setStyle(item.id)}>
        <PlayerAvatar name={item.label} avatar_style={item.id} avatar_seed={seed} className="rd-avatar-choice" /><span>{item.label}</span>
      </button>)}</div>
      <span className="rd-label">Karakter</span>
      <div className="rd-avatar-seeds" role="radiogroup" aria-label="Karakter avatar">{choices.map((choice) => <button type="button" role="radio" aria-checked={seed === choice} key={choice} className={seed === choice ? "is-active" : ""} onClick={() => setSeed(choice)} aria-label="Pilih karakter ini">
        <PlayerAvatar name="Karakter" avatar_style={style} avatar_seed={choice} className="rd-avatar-choice" />
      </button>)}</div>
      <button type="button" className="rd-btn rd-btn-outline rd-btn-block" onClick={() => { const next = Array.from({ length: 6 }, randomAvatarSeed); setChoices(next); setSeed(next[0]!); }}><DiceFiveIcon size={18} aria-hidden="true" />Acak karakter lain</button>
      <div className="rd-share-row">
        <button type="button" className="rd-btn rd-btn-outline" onClick={onClose}>Batal</button>
        <button type="button" className="rd-btn rd-btn-primary" onClick={() => onSave(style, seed)} disabled={saving}>{saving ? "Menyimpan…" : "Simpan avatar"}</button>
      </div>
    </section>
  </div>;
}

function formatPlayedAt(value: string) {
  const date = new Date(value);
  const today = new Date();
  const yesterday = new Date();
  yesterday.setDate(today.getDate() - 1);
  const day = date.toDateString() === today.toDateString() ? "Hari ini"
    : date.toDateString() === yesterday.toDateString() ? "Kemarin"
    : new Intl.DateTimeFormat("id-ID", { day: "numeric", month: "short" }).format(date);
  return { day, time: new Intl.DateTimeFormat("id-ID", { hour: "2-digit", minute: "2-digit" }).format(date) };
}
