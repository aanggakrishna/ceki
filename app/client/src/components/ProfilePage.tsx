import { useEffect, useMemo, useState } from "react";
import type { User } from "@supabase/supabase-js";
import { supabase } from "../lib/supabase";
import { getBrowserValue, removeBrowserValue, setBrowserValue } from "../lib/browserStorage";
import { AVATAR_STYLES, randomAvatarSeed, type AvatarStyleId } from "../lib/avatars";
import { PlayerAvatar } from "./PlayerAvatar";
import { PageBackButton } from "./PageBackButton";
import { ChartBarIcon, CheckIcon, ClockCounterClockwiseIcon, CopyIcon, DiceFiveIcon, FireIcon, GiftIcon, LockSimpleIcon, MapPinIcon, MedalIcon, ShareNetworkIcon, StarIcon, UserIcon, XIcon } from "@phosphor-icons/react";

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
type DailyChallenge = { challenge_code: string; title: string; description: string; target: number; progress: number; reward: number; completed: boolean; claimed: boolean };
const BALI_REGIONS = ["Denpasar", "Badung", "Gianyar", "Tabanan", "Bangli", "Klungkung", "Karangasem", "Buleleng", "Jembrana"];
type ProfileTab = "overview" | "history" | "rewards" | "badges" | "community";
const PROFILE_TABS: { id: ProfileTab; label: string; Icon: typeof UserIcon }[] = [
  { id: "overview", label: "Ringkasan", Icon: ChartBarIcon },
  { id: "history", label: "Riwayat", Icon: ClockCounterClockwiseIcon },
  { id: "rewards", label: "Hadiah", Icon: GiftIcon },
  { id: "badges", label: "Lencana", Icon: MedalIcon },
  { id: "community", label: "Komunitas", Icon: MapPinIcon },
];

export function ProfilePage({ onClose, onNameChange }: { onClose: () => void; onNameChange: (name: string) => void }) {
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
  const [locationRegion, setLocationRegion] = useState("");
  const [locationShared, setLocationShared] = useState(false);
  const [locationSaving, setLocationSaving] = useState(false);
  const [activeTab, setActiveTab] = useState<ProfileTab>("overview");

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
      if (!alive) return;
      if (!playerProfile.error && playerProfile.data) {
        const savedName = playerProfile.data.display_name || getBrowserValue("ceki-name") || "Pemain";
        const savedAvatarStyle = playerProfile.data.avatar_style;
        setPlayerCode(playerProfile.data.player_code);
        setAvatarStyle(AVATAR_STYLES.some((style) => style.id === savedAvatarStyle) ? savedAvatarStyle as AvatarStyleId : "lorelei-neutral");
        setAvatarSeed(playerProfile.data.avatar_seed || "ceki-player");
        setPlayerName(savedName);
        setNameDraft(savedName);
        setBrowserValue("ceki-name", savedName);
        onNameChange(savedName);
      } else if (playerProfile.error) {
        setProfileNotice(playerProfile.error.code === "42703" || playerProfile.error.code === "PGRST204"
          ? "Profil pemain belum lengkap. Terapkan migrasi 0003_public_player_identity.sql dan 0005_rewards_and_avatars.sql di Supabase."
          : playerProfile.error.message);
      }
      if (!locationData.error && locationData.data) {
        setLocationRegion(locationData.data.location_region ?? "");
        setLocationShared(locationData.data.location_lat != null && locationData.data.location_lng != null);
      }
      if (!challengeData.error) setChallenges((challengeData.data ?? []) as DailyChallenge[]);
      else if (challengeData.error.code === "PGRST202" || challengeData.error.code === "42883") setProfileNotice("Tantangan dan lokasi sekitar tersedia setelah migrasi 0006_notifications_location_challenges.sql diterapkan.");
      if (!rewardData.error && rewardData.data?.[0]) {
        const row = rewardData.data[0] as DailyRewards;
        setDailyRewards({ points: Number(row.points), current_streak: Number(row.current_streak), best_streak: Number(row.best_streak), last_claim_day: row.last_claim_day, claimed_today: row.claimed_today });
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
      if (navigator.share) await navigator.share(shareData);
      else { await navigator.clipboard.writeText(shareData.url); setProfileNotice("Link profil disalin. Siapa pun yang membukanya akan langsung melihat profilmu."); }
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
      const row = latest[0] as DailyRewards;
      setDailyRewards({ points: Number(row.points), current_streak: Number(row.current_streak), best_streak: Number(row.best_streak), last_claim_day: row.last_claim_day, claimed_today: row.claimed_today });
    }
    setProfileNotice(result?.claimed ? `Check-in berhasil. +${result.points_awarded} poin, streak ${result.current_streak} hari.` : "Poin hari ini sudah diambil.");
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
      if (rewards?.[0]) setDailyRewards((current) => ({ ...current, points: Number(rewards[0].points) }));
      setProfileNotice(`Tantangan selesai. +${data[0].points_awarded} poin!`);
    } else setProfileNotice("Hadiah tantangan sudah diambil.");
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
  return <main className="app-shell profile-page">
    <header className="profile-topbar">
      <PageBackButton onClick={onClose} />
      <span>PROFIL PEMAIN</span>
      <button type="button" className="secondary profile-signout" onClick={() => void signOut()} disabled={signingOut}>
        {signingOut ? "Keluar…" : "Keluar akun"}
      </button>
    </header>

    <section className="profile-hero">
      <PlayerAvatar name={title} avatar_style={avatarStyle} avatar_seed={avatarSeed} className="profile-avatar" />
      <div>
        <span className="home-eyebrow">CEKI BALI</span>
        <h1>{title}</h1>
        <p>Kode pemain</p>
        <div className="profile-code-row"><strong>{playerCode || "Menyiapkan kode…"}</strong><button type="button" className="secondary" onClick={() => void copyPlayerCode()} disabled={!playerCode}><CopyIcon size={17} aria-hidden="true" />{codeCopied ? <>Tersalin <CheckIcon size={16} aria-hidden="true" /></> : "Salin kode"}</button></div>
      </div>
      <div className="profile-hero-actions"><button type="button" className="secondary" onClick={() => void sharePlayerProfile()} disabled={!playerCode}><ShareNetworkIcon size={18} aria-hidden="true" />Bagikan profil</button><button type="button" className="secondary profile-change-avatar" onClick={() => setAvatarPickerOpen(true)}>Ubah avatar</button></div>
    </section>

    <nav className="profile-tabs" role="tablist" aria-label="Bagian profil">
      {PROFILE_TABS.map(({ id, label, Icon }, index) => <button key={id} type="button" role="tab" id={`profile-tab-${id}`}
        aria-selected={activeTab === id} aria-controls="profile-tab-panel" tabIndex={activeTab === id ? 0 : -1}
        className={activeTab === id ? "active" : ""} onClick={() => setActiveTab(id)} onKeyDown={(event) => {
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
        <Icon size={19} weight={activeTab === id ? "fill" : "regular"} aria-hidden="true" /><span>{label}</span>
      </button>)}
    </nav>
    {profileNotice && <p className="profile-global-notice" role="status">{profileNotice}</p>}
    <div className="profile-tab-panel" role="tabpanel" id="profile-tab-panel" aria-labelledby={`profile-tab-${activeTab}`} key={activeTab}>
    {activeTab === "overview" && <>
    <section className="profile-name-editor" aria-label="Nama pemain">
      <label htmlFor="profile-player-name">Nama yang terlihat pemain lain</label>
      <div>
        <input id="profile-player-name" value={nameDraft} maxLength={20} onChange={(event) => setNameDraft(event.target.value)} />
        <button type="button" onClick={() => void savePlayerName()} disabled={savingName || nameDraft.trim() === playerName}>
          {savingName ? "Menyimpan…" : "Simpan nama"}
        </button>
      </div>
    </section>
    <section className="profile-stats" aria-label="Statistik pertandingan">
      <Stat label="Pertandingan" value={stats.total} />
      <Stat label="Menang" value={stats.wins} tone="win" />
      <Stat label="Kalah" value={stats.losses} tone="loss" />
      <Stat label="Nyapih" value={stats.nyapih} tone="draw" />
    </section>
    <section className="profile-detail-stats" aria-label="Rincian pertandingan">
      <div><span>Ngandang</span><strong>{stats.ngandang}</strong></div>
      <div><span>Ngambah</span><strong>{stats.ngambah}</strong></div>
      <div><span>Online</span><strong>{stats.online}</strong></div>
    </section>
    </>}

    {activeTab === "rewards" && <>
    <section className="profile-rewards" aria-label="Poin dan check-in harian">
      <div className="profile-rewards-copy"><span className="home-eyebrow">HADIAH LOGIN HARIAN</span><h2>{dailyRewards.current_streak} hari <FireIcon size={23} weight="fill" aria-hidden="true" /></h2><p>Login setiap hari untuk menerima poin. Bonus streak bertambah setiap 3 hari, dengan bonus lebih besar setiap 7 hari.</p></div>
      <div className="profile-points"><span>Total poin</span><strong>{dailyRewards.points.toLocaleString("id-ID")}</strong><small>Rekor streak {dailyRewards.best_streak} hari</small></div>
      <button type="button" className="primary profile-checkin" onClick={() => void claimDaily()} disabled={claimingDaily || dailyRewards.claimed_today || loading}>
        {claimingDaily ? "Mengambil poin…" : dailyRewards.claimed_today ? "Hadiah hari ini sudah masuk ✓" : "Ambil hadiah +10 poin"}
      </button>
    </section>

    <section className="profile-challenges" aria-label="Tantangan harian"><header><div><span className="home-eyebrow">GANTI OTOMATIS SETIAP HARI</span><h2>Tantangan hari ini</h2></div><span>poin hadiah non-tunai</span></header>
      {challenges.length ? <div className="profile-challenge-grid">{challenges.map((challenge) => <article key={challenge.challenge_code}>
        <div><strong>{challenge.title}</strong><small>{challenge.description}</small></div><span className="challenge-progress">{challenge.progress}/{challenge.target}</span><progress value={challenge.progress} max={challenge.target} />
        <button type="button" disabled={!challenge.completed || challenge.claimed} onClick={() => void claimChallenge(challenge.challenge_code)}>{challenge.claimed ? `+${challenge.reward} poin ✓` : challenge.completed ? `Ambil +${challenge.reward} poin` : `Hadiah ${challenge.reward} poin`}</button>
      </article>)}</div> : <p className="profile-empty">Tantangan harian akan muncul setelah migrasi 0006 diterapkan.</p>}
    </section>
    </>}

    {activeTab === "community" &&
    <section className="profile-location" aria-label="Daerah dan lokasi sekitar"><header><div><span className="home-eyebrow">PILIHAN PRIVASI</span><h2>Komunitas sekitar</h2></div></header>
      <p>Pilih kabupaten/kota untuk ditemukan di komunitas. Lokasi sekitar bersifat opsional dan disimpan dalam kisi area kasar, bukan titik GPS presisi.</p>
      <div className="profile-location-controls"><label htmlFor="profile-region">Daerah</label><select id="profile-region" value={locationRegion} onChange={(event) => void saveRegion(event.target.value)} disabled={locationSaving}><option value="">Pilih daerah Bali</option>{BALI_REGIONS.map((region) => <option key={region}>{region}</option>)}</select>
        {!locationShared ? <button type="button" className="secondary" disabled={locationSaving} onClick={() => void shareNearbyLocation()}>{locationSaving ? "Meminta izin…" : "Aktifkan area sekitar"}</button> : <button type="button" className="secondary" disabled={locationSaving} onClick={() => void removeNearbyLocation()}>Hapus lokasi sekitar</button>}
      </div>
    </section>}

    {activeTab === "badges" &&
    <section className="profile-badges" aria-label="Lencana pemain">
      <header><div><span className="home-eyebrow">PENCAPAIAN</span><h2>Lencana</h2></div><span>{badges.filter((badge) => badge.earned).length}/{badges.length} terbuka</span></header>
      <div className="profile-badge-grid">{badges.map((badge) => <article className={`profile-badge ${badge.earned ? "earned" : "locked"}`} key={badge.id}>
        {badge.earned ? <StarIcon size={22} weight="fill" aria-hidden="true" /> : <LockSimpleIcon size={22} aria-hidden="true" />}<div><strong>{badge.title}</strong><small>{badge.detail}</small></div>
      </article>)}</div>
    </section>}

    {activeTab === "history" &&
    <section className="profile-history" id="profile-history">
      <header><div><span className="home-eyebrow">REKAM JEJAK</span><h2>Riwayat bermain</h2></div><span>{matches.length} pertandingan</span></header>
      {loading ? <p className="profile-empty">Memuat riwayat…</p> : error ? <p className="profile-empty" role="status">{error}</p> : matches.length === 0
        ? <p className="profile-empty">Belum ada pertandingan tercatat. Hasil permainan berikutnya akan muncul di sini.</p>
        : <div className="profile-match-list">{matches.map((match) => <article className="profile-match" key={`${match.game_key}-${match.played_at}`}>
          <span className={`profile-result result-${match.outcome.toLowerCase()}`}>{match.outcome}</span>
          <div className="profile-match-main"><strong>{match.opponents.length ? `vs ${match.opponents.join(", ")}` : "Pertandingan Ceki"}</strong>
            <small>{match.mode === "online" ? "Online" : "Lawan bot"}{match.room_code ? ` · Meja ${match.room_code}` : ` · ${match.opponent_count} lawan`}</small></div>
          <time dateTime={match.played_at}>{formatPlayedAt(match.played_at)}</time>
        </article>)}</div>}
    </section>}
    </div>
    {avatarPickerOpen && <AvatarPicker initialStyle={avatarStyle} initialSeed={avatarSeed} saving={savingAvatar} onClose={() => setAvatarPickerOpen(false)} onSave={(style, seed) => void saveAvatar(style, seed)} />}
  </main>;
}

function AvatarPicker({ initialStyle, initialSeed, saving, onClose, onSave }: {
  initialStyle: AvatarStyleId; initialSeed: string; saving: boolean; onClose: () => void; onSave: (style: AvatarStyleId, seed: string) => void;
}) {
  const [style, setStyle] = useState<AvatarStyleId>(initialStyle);
  const [seed, setSeed] = useState(initialSeed);
  return <div className="community-modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
    <section className="community-player-modal avatar-picker" role="dialog" aria-modal="true" aria-labelledby="avatar-picker-title">
      <button className="community-modal-close" type="button" onClick={onClose} aria-label="Tutup" title="Tutup" data-tooltip="Tutup"><XIcon size={20} aria-hidden="true" /></button>
      <span className="home-eyebrow">AVATAR PEMAIN</span><h2 id="avatar-picker-title">Pilih gaya avatar</h2>
      <div className="avatar-picker-preview"><PlayerAvatar name="Pratinjau" avatar_style={style} avatar_seed={seed} /></div>
      <div className="avatar-style-grid">{AVATAR_STYLES.map((item) => <button type="button" key={item.id} className={style === item.id ? "active" : ""} onClick={() => setStyle(item.id)}>
        <PlayerAvatar name={item.label} avatar_style={item.id} avatar_seed={seed} /><span>{item.label}</span>
      </button>)}</div>
      <button type="button" className="secondary avatar-randomize" onClick={() => setSeed(randomAvatarSeed())}><DiceFiveIcon size={18} aria-hidden="true" />Acak karakter</button>
      <div className="community-modal-actions"><button type="button" className="secondary" onClick={onClose}>Batal</button><button type="button" onClick={() => onSave(style, seed)} disabled={saving}>{saving ? "Menyimpan…" : "Simpan avatar"}</button></div>
    </section>
  </div>;
}

function Stat({ label, value, tone }: { label: string; value: number; tone?: "win" | "loss" | "draw" }) {
  return <article className={`profile-stat ${tone ? `tone-${tone}` : ""}`}><span>{label}</span><strong>{value}</strong></article>;
}

function formatPlayedAt(value: string) {
  return new Intl.DateTimeFormat("id-ID", { dateStyle: "medium", timeStyle: "short" }).format(new Date(value));
}
