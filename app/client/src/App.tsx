import { useCardName } from "./lib/cardNames";
import { CardCatalog } from "./components/GameGuide";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { enableCardAudio } from "./lib/cardSound";
import type { RoomVisibility } from "@ceki/shared";
import { GameTable } from "./components/GameTable";
import { AdSpace } from "./components/AdSpace";
import { CardView } from "./components/CardView";
import { useOfflineGame } from "./hooks/useOfflineGame";
import { useOnlineGame } from "./hooks/useOnlineGame";
import {
  buildRoomShareUrl,
  getRoomCodeFromUrl,
  copyText,
  setRoomInUrl,
  shareRoomLink,
} from "./lib/roomLink";

type Screen =
  | "catalog"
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
  const [lobbyMode, setLobbyMode] = useState<"create" | "join" | "public">("create");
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
  const [joiningLink, setJoiningLink] = useState(false);
  /** Room code from ?room=… — auto-join with the saved display name */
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

  const onCopyRoom = useCallback(async (code: string) => {
    const ok = await copyText(buildRoomShareUrl(code));
    setShareHint(ok ? "Link undangan disalin" : "Tidak bisa menyalin link");
    window.setTimeout(() => setShareHint(null), 2500);
  }, []);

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
          onPlayAgain={offline.playAgain}
          onPause={offline.pause}
          onResume={offline.resume}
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
        <AdSpace placement="rail" side="left" />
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
          busy={!online.connected || online.rejoining}
          error={!online.connected || online.rejoining ? "Menghubungkan kembali ke meja…" : online.error}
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
      <div className="app-shell waiting-screen ad-page-layout">
        <AdSpace placement="rail" side="left" />
        <main className="ad-page-main">
        <AdSpace placement="top" />
        <div className="hero online-lobby-hero">
          <span className="home-eyebrow">MEJA MULTIPLAYER</span>
          <h1>Ruang tunggu</h1>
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
                <span>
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
          {isOwner && ps.players.length < ps.maxPlayers && (
            <button type="button" className="secondary" onClick={online.addBot}>
              + Tambah bot ({ps.maxPlayers - ps.players.length} kursi kosong)
            </button>
          )}
          {online.error && <p className="error-toast">{online.error}</p>}
          <div className="row">
            {isOwner && (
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
            Owner bisa start mulai 2 pemain (bot ikut dihitung). Maksimal {ps.maxPlayers}.
            {" "}Bot otomatis keluar saat ada pemain lain yang masuk.
          </p>
        </div>
        </main>
        <AdSpace placement="rail" />
      </div>
    );
  }

  // ── Join via share link ───────────────────────────────────
  if (screen === "join-link" && pendingLinkCode && !online.inRoom) {
    return (
      <div className="app-shell invite-joining-screen">
        <div className="invite-joining-card">
          <span className="home-eyebrow">UNDANGAN CEKI</span>
          <div className="countdown-number invite-spinner">♣</div>
          <h1>{joiningLink || (!shareHint && !online.error) ? "Masuk ke meja…" : "Tidak bisa masuk"}</h1>
          <p>Room <strong>{pendingLinkCode}</strong>{name ? ` · sebagai ${name}` : ""}</p>
          {(shareHint || online.error) && <p className="error-toast">{shareHint || online.error}</p>}
          {!joiningLink && <button type="button" disabled={!online.connected} onClick={confirmJoinFromLink}>Coba masuk lagi</button>}
          {joiningLink && <span className="hint">Menghubungkan ke room undangan secara otomatis…</span>}
        </div>
      </div>
    );
  }

  // ── Offline setup ─────────────────────────────────────────
  if (screen === "offline-setup") {
    return (
      <div className="app-shell bot-screen">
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
      <div className="app-shell online-entry-screen ad-page-layout">
        <AdSpace placement="rail" side="left" />
        <main className="ad-page-main">
        <AdSpace placement="top" />
        <div className="hero online-entry-hero">
          <span className="home-eyebrow">MEJA MULTIPLAYER</span>
          <h1>Main Online</h1>
          <p>Buka meja sendiri atau masuk ke meja teman.</p>
          <span className={`server-status ${online.connected ? "is-online" : ""}`}><i />{online.connected ? "Server terhubung" : "Menghubungkan ke server…"}</span>
          {shareHint && (
            <p className="error-toast">{shareHint}</p>
          )}
        </div>

        <nav className="lobby-choices" aria-label="Pilihan meja">
          {([["create", "Buat meja"], ["join", "Pakai kode"], ["public", "Meja publik"]] as const).map(([mode, label]) => (
            <button type="button" key={mode} aria-pressed={lobbyMode === mode} onClick={() => setLobbyMode(mode)}>{label}</button>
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
                      void online.joinRoom(r.code, name).then((res) => {
                        if (res.ok) setRoomInUrl(res.code ?? r.code);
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
                void online.joinRoom(joinCode, name).then((res) => {
                  if (res.ok) {
                    setRoomInUrl(res.code ?? joinCode);
                    setPendingLinkCode(null);
                  }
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
        </main>
        <AdSpace placement="rail" side="right" />
      </div>
    );
  }

  if (screen === "catalog") return <CardCatalog onClose={() => setScreen("home")} />;

  // ── Home ──────────────────────────────────────────────────
  return (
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
          <span aria-hidden="true">✦</span> Cara main
        </button>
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
      <div className="mode-list">
        <button onClick={() => setScreen("online-lobby")}>
          <span>Main online<small>Undang teman atau cari meja publik</small></span><span aria-hidden="true">↗</span>
        </button>
        <button onClick={() => setScreen("offline-setup")}>
          <span>Lawan bot<small>Berlatih sendiri dengan 1–4 lawan</small></span><span aria-hidden="true">→</span>
        </button>
      </div>
      </main>
      <AdSpace placement="rail" />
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
    body: "Bukaan sendiri atau lawan bisa membuatmu menang. Hanya pemain nyaga yang dapat melihat bukaan lawan selama ronde.",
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
      <div className="tutorial-deck"><CardView faceDown className="tutorial-real-card" /><small>DECK</small></div><span className="tutorial-arrow">→</span>
      <div className="tutorial-hand-card"><CardView card={{ instanceId: "guide-turn-draw", cardId: "sok_4" }} className="tutorial-real-card" /><small>AMBIL</small></div><span className="tutorial-arrow">→</span>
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
        <div className="tutorial-topline"><span className="tutorial-brand"><i>♣</i> CEKI <small>· PANDUAN PEMAIN</small></span><button className="tutorial-close" type="button" onClick={onClose} aria-label="Lewati tutorial">×</button></div>
        <div className="tutorial-content" key={index}>
          <div className="tutorial-copy"><span className="tutorial-eyebrow">{slide.eyebrow}</span><h2 id="tutorial-title">{slide.title}</h2><p id="tutorial-body">{slide.body}</p><div className="tutorial-note"><span>✦</span>{slide.note || [baliName("old_thousand"), baliName("red_flower"), "dan " + baliName("white_flower")].join(", ") + " juga satu kelompok khusus."}</div></div>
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
