import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { RoomVisibility } from "@ceki/shared";
import { GameTable } from "./components/GameTable";
import { CardView } from "./components/CardView";
import { useForceLandscape } from "./hooks/useForceLandscape";
import { useOfflineGame } from "./hooks/useOfflineGame";
import { useOnlineGame } from "./hooks/useOnlineGame";
import {
  buildRoomShareUrl,
  getRoomCodeFromUrl,
  setRoomInUrl,
  shareRoomLink,
} from "./lib/roomLink";

type Screen =
  | "home"
  | "offline-setup"
  | "offline-play"
  | "online-lobby"
  | "online-play"
  | "join-link";

function AppContent({ onOpenTutorial }: { onOpenTutorial: () => void }) {
  const [screen, setScreen] = useState<Screen>("home");
  const [name, setName] = useState(
    () => localStorage.getItem("ceki-name") || "Pemain"
  );
  const [botCount, setBotCount] = useState(2);
  const [joinCode, setJoinCode] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [visibility, setVisibility] = useState<RoomVisibility>("public");
  const [roomName, setRoomName] = useState("");
  const [shareHint, setShareHint] = useState<string | null>(null);
  const [joiningLink, setJoiningLink] = useState(false);
  /** Room code from ?room=… — wait for name confirm before join */
  const [pendingLinkCode, setPendingLinkCode] = useState<string | null>(() =>
    getRoomCodeFromUrl()
  );
  const linkScreenOpened = useRef(false);

  const offline = useOfflineGame();
  const online = useOnlineGame();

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

  // Force landscape on mobile during actual play
  const inPlay =
    screen === "offline-play" ||
    (screen === "online-play" &&
      online.publicState != null &&
      online.publicState.phase !== "waiting");
  const landscape = useForceLandscape(inPlay);

  // Refresh public room list when entering online lobby
  useEffect(() => {
    if (screen === "online-lobby" && !online.inRoom) {
      online.refreshLobby();
    }
  }, [screen, online.inRoom, online.refreshLobby]);

  const saveName = (n: string) => {
    setName(n);
    localStorage.setItem("ceki-name", n);
  };

  const leaveOnline = useCallback(() => {
    online.leave();
    setRoomInUrl(null);
    setPendingLinkCode(null);
    setShareHint(null);
    setSelectedId(null);
  }, [online]);

  const onShareRoom = useCallback(async (code: string, title?: string) => {
    const result = await shareRoomLink(code, title);
    if (result === "shared") setShareHint("Link dibagikan");
    else if (result === "copied") setShareHint("Link disalin ke clipboard");
    else setShareHint("Gagal share — salin manual");
    window.setTimeout(() => setShareHint(null), 2500);
  }, []);

  // Deep-link: ?room=ABCD → form nama dulu, baru join
  // Skip if we're rejoining our own session to that room
  useEffect(() => {
    if (linkScreenOpened.current) return;
    if (online.inRoom || online.rejoining) return;
    const code = getRoomCodeFromUrl();
    if (!code) return;
    linkScreenOpened.current = true;
    setPendingLinkCode(code);
    setJoinCode(code);
    setScreen("join-link");
  }, [online.inRoom, online.rejoining]);

  const confirmJoinFromLink = useCallback(() => {
    const code = pendingLinkCode ?? getRoomCodeFromUrl();
    if (!code) return;
    const displayName = (name || "Pemain").trim().slice(0, 20) || "Pemain";
    saveName(displayName);
    setJoiningLink(true);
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
  }, [pendingLinkCode, name, online]);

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
        {offline.restoredFromSave && (
          <p className="hint restore-toast" role="status">
            Game dilanjutkan setelah refresh
          </p>
        )}
        <GameTable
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
          error={offline.error}
          busy={offline.busy}
          setBeforeAction={offline.setBeforeAction}
        />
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
        <GameTable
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
          error={online.error}
        />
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
    return (
      <div className="app-shell">
        <div className="hero">
          <h1>Room Online</h1>
          <p className={online.connected ? "" : "error-toast"}>
            {online.connected ? "Terhubung ke server" : "Menghubungkan…"}
          </p>
        </div>
        <div className="panel stack" style={{ maxWidth: 440, margin: "0 auto" }}>
          <div style={{ textAlign: "center" }}>
            <div className="room-title-row">
              <strong>{ps.roomName || "Room"}</strong>
              <span
                className={`vis-badge ${ps.visibility === "public" ? "vis-public" : "vis-private"}`}
              >
                {ps.visibility === "public" ? "Publik" : "Private"}
              </span>
            </div>
            <div className="hint">Kode room</div>
            <div className="room-code">{code}</div>
          </div>

          {code && (
            <div className="share-box stack">
              <label className="hint">Link undangan</label>
              <input
                className="share-input"
                readOnly
                value={shareUrl}
                onFocus={(e) => e.target.select()}
              />
              <div className="row" style={{ justifyContent: "center" }}>
                <button
                  type="button"
                  onClick={() => void onShareRoom(code, ps.roomName)}
                >
                  Share / salin link
                </button>
              </div>
              {shareHint && <p className="hint" style={{ textAlign: "center" }}>{shareHint}</p>}
              <p className="hint" style={{ textAlign: "center", margin: 0 }}>
                Teman buka link → langsung masuk room ini.
              </p>
            </div>
          )}

          <h2>Pemain ({ps.players.length}/{ps.maxPlayers})</h2>
          <ul className="player-list">
            {ps.players.map((p) => (
              <li key={p.id}>
                <span>
                  {p.name}
                  {p.id === online.playerId ? " (Anda)" : ""}
                </span>
                <span className="hint">
                  {p.id === ps.ownerId ? "Owner" : "Player"}
                </span>
              </li>
            ))}
          </ul>
          {online.error && <p className="error-toast">{online.error}</p>}
          <div className="row">
            {isOwner && (
              <button
                type="button"
                disabled={ps.players.length < 2}
                onClick={() => {
                  void landscape.tryLockLandscape();
                  online.startRoom();
                  setScreen("online-play");
                }}
              >
                Start game ({ps.players.length} pemain)
              </button>
            )}
            {!isOwner && (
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
          <p className="hint">
            Owner bisa start mulai 2 pemain. Maksimal 5.
          </p>
        </div>
      </div>
    );
  }

  // ── Join via share link (pilih nama dulu) ─────────────────
  if (screen === "join-link" && pendingLinkCode && !online.inRoom) {
    return (
      <div className="app-shell">
        <div className="hero">
          <h1>Join room</h1>
          <p>
            Undangan room{" "}
            <strong className="room-code" style={{ fontSize: "1.2rem" }}>
              {pendingLinkCode}
            </strong>
          </p>
          <p className={online.connected ? "hint" : "error-toast"}>
            {online.connected
              ? "Isi nama Anda, lalu masuk room."
              : "Menghubungkan ke server…"}
          </p>
        </div>
        <div className="panel stack" style={{ maxWidth: 400, margin: "0 auto" }}>
          <div className="field">
            <label>Nama Anda</label>
            <input
              value={name}
              onChange={(e) => saveName(e.target.value)}
              maxLength={20}
              placeholder="Nama di meja"
              autoFocus
              onKeyDown={(e) => {
                if (e.key === "Enter" && online.connected && !joiningLink) {
                  confirmJoinFromLink();
                }
              }}
            />
          </div>
          {(shareHint || online.error) && (
            <p className="error-toast">{shareHint || online.error}</p>
          )}
          <div className="row">
            <button
              type="button"
              disabled={
                !online.connected ||
                joiningLink ||
                !(name || "").trim()
              }
              onClick={() => confirmJoinFromLink()}
            >
              {joiningLink ? "Masuk…" : "Masuk room"}
            </button>
            <button
              type="button"
              className="secondary"
              disabled={joiningLink}
              onClick={() => {
                setPendingLinkCode(null);
                setRoomInUrl(null);
                setShareHint(null);
                linkScreenOpened.current = false;
                setScreen("home");
              }}
            >
              Batal
            </button>
          </div>
          <p className="hint">
            Nama bisa diganti sebelum join. Disimpan untuk main berikutnya.
          </p>
        </div>
      </div>
    );
  }

  // ── Offline setup ─────────────────────────────────────────
  if (screen === "offline-setup") {
    return (
      <div className="app-shell">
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
                void landscape.tryLockLandscape();
                offline.start({ name, botCount });
                setSelectedId(null);
                setScreen("offline-play");
              }}
            >
              Mulai
            </button>
            <button
              type="button"
              className="secondary"
              onClick={() => setScreen("home")}
            >
              Kembali
            </button>
          </div>
        </div>
      </div>
    );
  }

  // ── Online lobby entry ────────────────────────────────────
  if (screen === "online-lobby" && !online.inRoom) {
    return (
      <div className="app-shell">
        <div className="hero">
          <h1>Multiplayer</h1>
          <p>
            Room publik muncul di daftar. Atau bagikan link undangan. Server:{" "}
            {online.connected ? "online" : "menghubungkan…"}
          </p>
          {shareHint && (
            <p className="error-toast">{shareHint}</p>
          )}
        </div>

        {/* Public room browser */}
        <div className="panel stack" style={{ marginBottom: "1rem" }}>
          <div className="room-title-row">
            <h2 style={{ margin: 0 }}>Room publik</h2>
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
            <p className="hint">Belum ada room publik terbuka. Buat satu di bawah!</p>
          ) : (
            <ul className="public-room-list">
              {online.publicRooms.map((r) => (
                <li key={r.code}>
                  <div className="public-room-info">
                    <strong>{r.roomName}</strong>
                    <span className="hint">
                      Owner: {r.ownerName} · {r.playerCount}/{r.maxPlayers} pemain ·{" "}
                      <code>{r.code}</code>
                    </span>
                  </div>
                  <button
                    type="button"
                    disabled={!online.connected || r.playerCount >= r.maxPlayers}
                    onClick={() => {
                      void online.joinRoom(r.code, name).then((res) => {
                        if (res.ok) setRoomInUrl(res.code ?? r.code);
                      });
                    }}
                  >
                    Join
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="home-grid">
          <div className="panel stack">
            <h2>Buat room</h2>
            <div className="field">
              <label>Nama Anda</label>
              <input
                value={name}
                onChange={(e) => saveName(e.target.value)}
                maxLength={20}
              />
            </div>
            <div className="field">
              <label>Nama room (opsional)</label>
              <input
                value={roomName}
                onChange={(e) => setRoomName(e.target.value)}
                placeholder={`${name}'s room`}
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
                  Private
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
                void online
                  .createRoom(name, {
                    visibility,
                    roomName: roomName.trim() || undefined,
                  })
                  .then((res) => {
                    if (res.ok && res.code) {
                      setRoomInUrl(res.code);
                      setPendingLinkCode(null);
                    }
                  });
              }}
            >
              Create room ({visibility === "public" ? "publik" : "private"})
            </button>
          </div>
          <div className="panel stack">
            <h2>Join pakai kode</h2>
            <p className="hint">Untuk room private, atau join cepat dengan kode.</p>
            <div className="field">
              <label>Nama Anda</label>
              <input
                value={name}
                onChange={(e) => saveName(e.target.value)}
                maxLength={20}
              />
            </div>
            <div className="field">
              <label>Kode room</label>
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
                void online.joinRoom(joinCode, name).then((res) => {
                  if (res.ok) {
                    setRoomInUrl(res.code ?? joinCode);
                    setPendingLinkCode(null);
                  }
                });
              }}
            >
              Join
            </button>
          </div>
        </div>
        {online.error && (
          <p className="error-toast" style={{ textAlign: "center" }}>
            {online.error}
          </p>
        )}
        <div className="row" style={{ justifyContent: "center", marginTop: 16 }}>
          <button
            type="button"
            className="secondary"
            onClick={() => {
              setRoomInUrl(null);
              setScreen("home");
            }}
          >
            Kembali
          </button>
        </div>
      </div>
    );
  }

  // ── Home ──────────────────────────────────────────────────
  return (
    <div className="app-shell">
      <div className="hero">
        <h1>Ceki</h1>
        <p>
          Kartu Ceki Bali — multiplayer realtime &amp; lawan bot offline.
          Bentuk soca (tiga kartu identik) dan serigat (tiga kartu satu frame). Menang dari mecari atau nyaga saat kartu kembar terakhir melengkapi tangan.
        </p>
      </div>
      <div className="tutorial-entry-row">
        <button type="button" className="secondary tutorial-entry" onClick={onOpenTutorial}>
          <span aria-hidden="true">✦</span> Lihat tutorial permainan
        </button>
      </div>
      <div className="panel stack" style={{ maxWidth: 420, margin: "0 auto 1rem" }}>
        <div className="field">
          <label>Nama display</label>
          <input
            value={name}
            onChange={(e) => saveName(e.target.value)}
            maxLength={20}
          />
        </div>
      </div>
      <div className="home-grid">
        <div className="panel stack">
          <h2>Lawan Bot (Offline)</h2>
          <p className="hint">
            Main di browser tanpa server. 1–4 bot, 11 kartu, giliran jarum jam.
          </p>
          <button type="button" onClick={() => setScreen("offline-setup")}>
            Main offline
          </button>
        </div>
        <div className="panel stack">
          <h2>Multiplayer Online</h2>
          <p className="hint">
            Create / join room. Owner start mulai 2 pemain (maks 5).
          </p>
          <button type="button" onClick={() => setScreen("online-lobby")}>
            Main online
          </button>
        </div>
      </div>
      <p className="hint" style={{ textAlign: "center", marginTop: 1.5 + "rem" }}>
        Deck 120 kartu (30 jenis × 4) · ban / sok / tong + honor
      </p>
    </div>
  );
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
    body: "Soca adalah tiga kartu dengan gambar yang sama persis. Serigat adalah tiga kartu berbeda yang berada pada frame yang sama. Keduanya jadi fondasi tangan Ceki.",
    visual: "melds",
    note: "Kartu honor hanya bisa membentuk soca.",
  },
  {
    eyebrow: "SUSUN 11 KARTU",
    title: "Bentuk mecari atau nyaga",
    body: "Saat punya 11 kartu, susun tiga kelompok dan satu pasang kartu kembar. Mecari terdiri dari 1 soca + 2 serigat; nyaga terdiri dari 2 soca + 1 serigat.",
    visual: "waiting",
    note: "Indikator mecari atau nyaga akan muncul saat tanganmu sudah siap.",
  },
  {
    eyebrow: "GILIRANMU",
    title: "Ambil satu, buang satu",
    body: "Pilih kartu dari deck atau ambil kartu teratas dari buangan pemain mana pun. Setelah itu, buang satu kartu untuk meneruskan giliran. Perhatikan countdown di meja.",
    visual: "turn",
    note: "Kamu hanya dapat mengambil buangan teratas saat giliran memilih sumber.",
  },
  {
    eyebrow: "MEJA YANG BISA DIATUR",
    title: "Geser kartu buangan",
    body: "Buangan tersusun di sisi kanan setiap pemain. Kamu dan pemain lain dapat menggeser kartu satu per satu di area meja; posisi kartu terlihat sama bagi semua pemain.",
    visual: "discard",
    note: "Kartu buangan tidak bisa digeser keluar dari area permainan.",
  },
  {
    eyebrow: "SAATNYA MENANG",
    title: "Lengkapi pasanganmu",
    body: "Ambil kartu yang sama persis dengan pasangan di tanganmu. Kartu itu melengkapi soca dan membuat tangan menang berisi 12 kartu.",
    visual: "win",
    note: "Kartu yang melengkapi pasanganmu langsung mengakhiri permainan. Selamat bermain!",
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
      <div className="tutorial-deck"><CardView faceDown className="tutorial-real-card" /><small>DECK</small></div><span className="tutorial-arrow">→</span>
      <div className="tutorial-hand-card"><CardView card={{ instanceId: "guide-turn-draw", cardId: "sok_4" }} className="tutorial-real-card" /><small>AMBIL</small></div><span className="tutorial-arrow">→</span>
      <div className="tutorial-discard"><CardView card={{ instanceId: "guide-turn-discard", cardId: "tong_7" }} className="tutorial-real-card" /><small>BUANG</small></div>
    </div>
  );
  if (kind === "discard") return (
    <div className="tutorial-visual tutorial-discard-demo" aria-hidden="true">
      <span className="tutorial-seat">PEMAIN</span><span className="tutorial-drag-arrow">↘</span>
      <span className="tutorial-card-back"><CardView card={{ instanceId: "guide-discard-one", cardId: "ban_3" }} className="tutorial-real-card" /></span><span className="tutorial-card-back card-back-two"><CardView card={{ instanceId: "guide-discard-two", cardId: "white_flower" }} className="tutorial-real-card" /></span>
      <span className="tutorial-bounded">AREA MEJA</span>
    </div>
  );
  if (kind === "win") return (
    <div className="tutorial-visual tutorial-win" aria-hidden="true">
      <div className="tutorial-winning-cards"><CardView card={{ instanceId: "guide-win-one", cardId: "sok_8" }} className="tutorial-real-card" /><CardView card={{ instanceId: "guide-win-two", cardId: "sok_8" }} className="tutorial-real-card" /><CardView card={{ instanceId: "guide-win-three", cardId: "sok_8" }} className="tutorial-real-card" /></div>
      <strong>SOCA LENGKAP!</strong><span className="tutorial-win-spark">✦</span>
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
        <div className="tutorial-topline"><span className="tutorial-brand"><i>♣</i> CEKI <small>· PANDUAN PEMAIN</small></span><button className="tutorial-close" type="button" onClick={onClose} aria-label="Lewati tutorial">×</button></div>
        <div className="tutorial-content" key={index}>
          <div className="tutorial-copy"><span className="tutorial-eyebrow">{slide.eyebrow}</span><h2 id="tutorial-title">{slide.title}</h2><p id="tutorial-body">{slide.body}</p><div className="tutorial-note"><span>✦</span>{slide.note}</div></div>
          <TutorialVisual kind={slide.visual} />
        </div>
        <div className="tutorial-footer"><div className="tutorial-progress" aria-label={`Slide ${index + 1} dari ${TUTORIAL_SLIDES.length}`}><div className="tutorial-dots">{TUTORIAL_SLIDES.map((item, i) => <button key={item.title} type="button" className={i === index ? "active" : i < index ? "complete" : ""} onClick={() => setIndex(i)} aria-label={`Buka slide ${i + 1}`} />)}</div><span>{String(index + 1).padStart(2, "0")} <i>/</i> {String(TUTORIAL_SLIDES.length).padStart(2, "0")}</span></div>
          <div className="tutorial-actions"><button type="button" className="tutorial-skip" onClick={onClose}>Lewati tutorial</button><button type="button" className="tutorial-back" disabled={index === 0} onClick={() => setIndex((i) => i - 1)}>← <span>Kembali</span></button><button type="button" className="tutorial-next" onClick={() => last ? onClose() : setIndex((i) => i + 1)}>{last ? "Mulai bermain" : "Lanjut"}<span>{last ? "✦" : "→"}</span></button></div>
        </div>
      </section>
    </div>
  );
}

export default function App() {
  const [tutorialOpen, setTutorialOpen] = useState(() => localStorage.getItem("ceki-tutorial-seen") !== "true");
  const closeTutorial = useCallback(() => {
    localStorage.setItem("ceki-tutorial-seen", "true");
    setTutorialOpen(false);
  }, []);
  return <><AppContent onOpenTutorial={() => setTutorialOpen(true)} />{tutorialOpen && <TutorialOverlay onClose={closeTutorial} />}</>;
}
