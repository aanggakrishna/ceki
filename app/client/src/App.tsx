import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { RoomVisibility } from "@ceki/shared";
import { GameTable } from "./components/GameTable";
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

export default function App() {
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
          onDraw={(source) => void offline.act({ type: "DRAW", source })}
          onDiscard={(instanceId) => {
            const id = instanceId ?? selectedId;
            if (!id) return;
            void offline.act({ type: "DISCARD", instanceId: id });
            setSelectedId(null);
          }}
          onDeclareWin={() => void offline.act({ type: "DECLARE_WIN" })}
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
          onDeclareWin={online.declareWin}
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
