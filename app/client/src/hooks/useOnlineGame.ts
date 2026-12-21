import { useCallback, useEffect, useRef, useState } from "react";
import { updateCardNames } from "../lib/cardNames";
import { io, type Socket } from "socket.io-client";
import type {
  FullGameState,
  ReplayAction,
  PrivateView,
  PublicGameState,
  PublicRoomInfo,
  PlayerReaction,
  RankMatchResult,
  RoomVisibility,
  TableActionKind,
  TableActionNotice,
  TableSoundNotice,
} from "@ceki/shared";
import {
  clearOnlineSession,
  getOrCreatePlayerId,
  loadOnlineSession,
  saveOnlineSession,
} from "../lib/persist";
import { ensureSupabaseSession, supabase } from "../lib/supabase";
import { INVITE_TTL_MS } from "../lib/invites";

type SyncPayload = {
  serverNow?: number;
  tableActionCooldownUntil?: number;
  public: PublicGameState;
  private: PrivateView | null;
  playerId: string;
  /** Poin Rank change for this player once a finished game is recorded. */
  rankResult?: RankMatchResult | null;
};

type RoomResult = {
  ok: boolean;
  error?: string;
  code?: string;
  playerId?: string;
};

export type RematchInvite = { code: string; fromName: string; roomName: string };
export type FriendGameInvite = { id: string; fromName: string; playerCode: string; roomName: string; code: string; receivedAt?: number };
type FriendActionResult = { ok: boolean; error?: string; delivered?: boolean };
export type LiveGameInfo = { code: string; roomName: string; kind: "public" | "quick"; playerNames: string[]; startedAt: number; watchableAt: number };
export type LiveGamesResult = { ok: boolean; error?: string; serverNow?: number; delayMs?: number; games?: LiveGameInfo[] };
export type LiveWatchResult = {
  ok: boolean; error?: string; serverNow?: number; watchableAt?: number; delayMs?: number;
  roomName?: string; kind?: "public" | "quick"; playerNames?: string[];
  initial?: FullGameState; actions?: ReplayAction[]; total?: number; finished?: boolean;
};
type VoicePeerSignal = { type: "description"; description: RTCSessionDescriptionInit } | { type: "candidate"; candidate: RTCIceCandidateInit };
type VoiceSignalPayload = { fromPlayerId: string; signal: VoicePeerSignal };

function getVoiceIceServers(): RTCConfiguration {
  const iceServers: RTCIceServer[] = [{ urls: "stun:stun.l.google.com:19302" }];
  const turnUrl = import.meta.env.VITE_TURN_URL as string | undefined;
  if (turnUrl) iceServers.push({ urls: turnUrl.split(",").map((url) => url.trim()), username: import.meta.env.VITE_TURN_USERNAME as string | undefined, credential: import.meta.env.VITE_TURN_CREDENTIAL as string | undefined });
  return { iceServers };
}

function socketUrl(): string | undefined {
  const env = import.meta.env.VITE_SOCKET_URL as string | undefined;
  return env && env.length > 0 ? env : undefined;
}

export function useOnlineGame() {
  const socketRef = useRef<Socket | null>(null);
  const clientIdRef = useRef(getOrCreatePlayerId());
  const [connected, setConnected] = useState(false);
  const [playerId, setPlayerId] = useState<string | null>(null);
  const [publicState, setPublicState] = useState<PublicGameState | null>(null);
  const [privateView, setPrivateView] = useState<PrivateView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [publicRooms, setPublicRooms] = useState<PublicRoomInfo[]>([]);
  const [rejoining, setRejoining] = useState(false);
  const [startCountdown, setStartCountdown] = useState<number | null>(null);
  const [rematchInvite, setRematchInvite] = useState<RematchInvite | null>(null);
  const [rankResult, setRankResult] = useState<RankMatchResult | null>(null);
  const [tableActionNotice, setTableActionNotice] = useState<TableActionNotice | null>(null);
  const [tableSoundNotice, setTableSoundNotice] = useState<TableSoundNotice | null>(null);
  const [soundCooldownUntil, setSoundCooldownUntil] = useState(0);
  const [tableActionCooldownUntil, setTableActionCooldownUntil] = useState(0);
  const [playerReaction, setPlayerReaction] = useState<PlayerReaction | null>(null);
  const [voiceOn, setVoiceOn] = useState(false);
  const [voiceBusy, setVoiceBusy] = useState(false);
  const [voiceError, setVoiceError] = useState("");
  const voiceOnRef = useRef(false);
  const currentPlayerIdRef = useRef<string | null>(null);
  const currentPlayersRef = useRef<PublicGameState["players"]>([]);
  const voicePeersRef = useRef(new Map<string, RTCPeerConnection>());
  const voiceStreamRef = useRef<MediaStream | null>(null);
  const voiceAudioRef = useRef(new Map<string, HTMLAudioElement>());
  const pendingIceRef = useRef(new Map<string, RTCIceCandidateInit[]>());
  const voiceHelloRef = useRef<(from: { playerId: string; playerName: string }) => void>(() => undefined);
  const voiceSignalRef = useRef<(payload: VoiceSignalPayload) => void>(() => undefined);
  const [friendPresence, setFriendPresence] = useState<Record<string, boolean>>({});
  const [friendGameInvite, setFriendGameInvite] = useState<FriendGameInvite | null>(null);
  const [roomClosedNotice, setRoomClosedNotice] = useState<string | null>(null);
  // The invite dialog closes by itself once the five-minute answer window is over.
  useEffect(() => {
    if (!friendGameInvite) return;
    const left = (friendGameInvite.receivedAt ?? Date.now()) + INVITE_TTL_MS - Date.now();
    const timer = window.setTimeout(() => setFriendGameInvite((current) => current === friendGameInvite ? null : current), Math.max(0, left));
    return () => window.clearTimeout(timer);
  }, [friendGameInvite]);
  const rejoinAttempted = useRef(false);
  const watchedFriendIdsRef = useRef<string[]>([]);

  const relayVoice = (playerId: string, signal: VoicePeerSignal) => {
    socketRef.current?.emit("voice:signal", { toPlayerId: playerId, signal });
  };
  const ensureVoicePeer = (remoteId: string): RTCPeerConnection => {
    const existing = voicePeersRef.current.get(remoteId);
    if (existing) return existing;
    const pc = new RTCPeerConnection(getVoiceIceServers());
    pc.addTransceiver("audio", { direction: "sendrecv" });
    pc.onicecandidate = (event) => { if (event.candidate) relayVoice(remoteId, { type: "candidate", candidate: event.candidate.toJSON() }); };
    pc.ontrack = (event) => {
      const audio = voiceAudioRef.current.get(remoteId) ?? document.createElement("audio");
      audio.autoplay = true;
      audio.srcObject = event.streams[0] ?? new MediaStream([event.track]);
      voiceAudioRef.current.set(remoteId, audio);
      void audio.play().catch(() => setVoiceError("Ketuk tombol mikrofon agar audio teman dapat diputar."));
    };
    pc.onconnectionstatechange = () => {
      if (pc.connectionState === "failed" || pc.connectionState === "closed") {
        pc.close(); voicePeersRef.current.delete(remoteId); voiceAudioRef.current.delete(remoteId);
      }
    };
    const track = voiceStreamRef.current?.getAudioTracks()[0];
    if (track) void pc.getTransceivers().find((transceiver) => transceiver.receiver.track.kind === "audio")?.sender.replaceTrack(track);
    voicePeersRef.current.set(remoteId, pc);
    return pc;
  };
  const sendVoiceOffer = async (remoteId: string) => {
    const pc = ensureVoicePeer(remoteId);
    if (pc.signalingState !== "stable") return;
    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    if (pc.localDescription) relayVoice(remoteId, { type: "description", description: pc.localDescription.toJSON() });
  };
  voiceHelloRef.current = ({ playerId: remoteId }) => {
    const ownId = currentPlayerIdRef.current;
    if (ownId && ownId.localeCompare(remoteId) < 0) void sendVoiceOffer(remoteId).catch(() => undefined);
  };
  voiceSignalRef.current = (payload) => {
    void (async () => {
      const pc = ensureVoicePeer(payload.fromPlayerId);
      if (payload.signal.type === "description" && payload.signal.description) {
        const description = payload.signal.description;
        await pc.setRemoteDescription(description);
        const ice = pendingIceRef.current.get(payload.fromPlayerId) ?? [];
        pendingIceRef.current.delete(payload.fromPlayerId);
        for (const candidate of ice) await pc.addIceCandidate(candidate);
        if (description.type === "offer") {
          const answer = await pc.createAnswer();
          await pc.setLocalDescription(answer);
          if (pc.localDescription) relayVoice(payload.fromPlayerId, { type: "description", description: pc.localDescription.toJSON() });
        }
      } else if (payload.signal.type === "candidate" && payload.signal.candidate) {
        if (pc.remoteDescription) await pc.addIceCandidate(payload.signal.candidate);
        else pendingIceRef.current.set(payload.fromPlayerId, [...(pendingIceRef.current.get(payload.fromPlayerId) ?? []), payload.signal.candidate]);
      }
    })().catch(() => setVoiceError("Koneksi suara belum tersambung. Coba matikan lalu aktifkan mikrofon lagi."));
  };
  const stopVoiceResources = () => {
    voiceStreamRef.current?.getTracks().forEach((track) => track.stop());
    voiceStreamRef.current = null;
    voicePeersRef.current.forEach((pc) => pc.close());
    voicePeersRef.current.clear();
    voiceAudioRef.current.forEach((audio) => { audio.pause(); audio.srcObject = null; });
    voiceAudioRef.current.clear();
    pendingIceRef.current.clear();
  };

  const wireSocket = useCallback((socket: Socket) => {
    socket.on("cards:updated", updateCardNames);
    socket.on("room:rematch-invite", (invite: RematchInvite) => setRematchInvite(invite));
    socket.on("friends:presence", (update: { userId: string; online: boolean }) => {
      if (!update?.userId) return;
      setFriendPresence((current) => ({ ...current, [update.userId]: Boolean(update.online) }));
    });
    socket.on("friends:game-invite", (invite: FriendGameInvite) => setFriendGameInvite({ ...invite, receivedAt: Date.now() }));
    socket.on("room:closed", (payload: { code?: string; hostName?: string }) => {
      clearOnlineSession();
      setPublicState(null);
      setPrivateView(null);
      setPlayerId(null);
      setStartCountdown(null);
      setRoomClosedNotice(`${payload?.hostName ?? "Host"} membatalkan meja${payload?.code ? ` ${payload.code}` : ""}.`);
    });
    socket.on("game:table-action-notice", (notice: TableActionNotice) => {
      const offset = Date.now() - notice.at;
      setTableActionNotice({ ...notice, at: Date.now(), cooldownUntil: notice.cooldownUntil + offset });
      setTableActionCooldownUntil(notice.cooldownUntil + offset);
    });
    socket.on("game:player-reaction", (reaction: PlayerReaction) => setPlayerReaction(reaction));
    socket.on("game:sound-notice", (notice: TableSoundNotice) => {
      // Server clock → local clock, like table actions.
      const offset = Date.now() - notice.at;
      setTableSoundNotice({ ...notice, at: Date.now(), cooldownUntil: notice.cooldownUntil + offset });
      setSoundCooldownUntil(notice.cooldownUntil + offset);
    });
    socket.on("voice:hello", (payload: { playerId: string; playerName: string }) => voiceHelloRef.current(payload));
    socket.on("voice:signal", (payload: VoiceSignalPayload) => voiceSignalRef.current(payload));
    socket.on("connect", () => {
      setConnected(true);
      setError(null);
      if (watchedFriendIdsRef.current.length) {
        socket.emit("friends:watch", { playerIds: watchedFriendIdsRef.current }, (res: { ok: boolean; online?: Record<string, boolean> }) => {
          if (res?.ok && res.online) setFriendPresence(res.online);
        });
      }
    });
    socket.on("disconnect", () => {
      rejoinAttempted.current = false;
      setConnected(false);
      setRejoining(false);
      voiceOnRef.current = false;
      setVoiceOn(false);
      stopVoiceResources();
    });
    socket.on("connect_error", (err: Error) => {
      setConnected(false);
      setError(err.message || "Koneksi ke server gagal.");
    });
    socket.on("game:sync", (payload: SyncPayload) => {
      const offset = payload.serverNow ? Date.now() - payload.serverNow : 0;
      const state = payload.public;
      currentPlayerIdRef.current = payload.playerId;
      currentPlayersRef.current = state.players;
      setTableActionCooldownUntil(payload.tableActionCooldownUntil ? payload.tableActionCooldownUntil + offset : 0);
      setPublicState({
        ...state,
        readyAt: state.readyAt ? state.readyAt + offset : state.readyAt,
        quickMatchStartedAt: state.quickMatchStartedAt ? state.quickMatchStartedAt + offset : state.quickMatchStartedAt,
        dealStartedAt: state.dealStartedAt ? state.dealStartedAt + offset : state.dealStartedAt,
        turnDeadlineAt: state.turnDeadlineAt ? state.turnDeadlineAt + offset : null,
        pauseDeadlineAt: state.pauseDeadlineAt ? state.pauseDeadlineAt + offset : null,
      });
      setPrivateView(payload.private);
      setPlayerId(payload.playerId);
      setRankResult(payload.rankResult ?? null);
      if (payload.public.roomCode && payload.playerId) {
        saveOnlineSession({
          roomCode: payload.public.roomCode,
          playerId: payload.playerId,
          name:
            payload.public.players.find((p) => p.id === payload.playerId)
              ?.name || "Pemain",
        });
      }
    });
    socket.on("lobby:rooms", (rooms: PublicRoomInfo[]) => {
      setPublicRooms(Array.isArray(rooms) ? rooms : []);
    });
    socket.on("room:countdown", (remaining: number | null) => {
      setStartCountdown(typeof remaining === "number" ? remaining : null);
    });
  }, []);

  useEffect(() => {
    const socket = io(socketUrl(), {
      path: "/socket.io",
      autoConnect: false,
      auth: (callback) => {
        void ensureSupabaseSession()
          .then((session) => callback(session ? { accessToken: session.access_token } : {}))
          .catch((err: unknown) => {
            setError(err instanceof Error ? err.message : "Gagal menyiapkan autentikasi.");
            callback({});
          });
      },
      tryAllTransports: true,
      transports: ["websocket", "polling"],
    });
    socketRef.current = socket;
    wireSocket(socket);
    socket.connect();

    // Phones pause background tabs; reconnect right away when the app is shown again
    // so the player reclaims their seat while the server still holds it.
    const reconnectIfNeeded = () => {
      if (document.visibilityState === "visible" && !socket.connected) socket.connect();
    };
    document.addEventListener("visibilitychange", reconnectIfNeeded);
    window.addEventListener("pageshow", reconnectIfNeeded);
    window.addEventListener("online", reconnectIfNeeded);

    const authSubscription = supabase?.auth.onAuthStateChange((event) => {
      if (event === "INITIAL_SESSION") return;
      // Send the refreshed identity to Socket.IO after guest linking or sign-in.
      socket.disconnect();
      socket.connect();
    }).data.subscription;

    return () => {
      document.removeEventListener("visibilitychange", reconnectIfNeeded);
      window.removeEventListener("pageshow", reconnectIfNeeded);
      window.removeEventListener("online", reconnectIfNeeded);
      authSubscription?.unsubscribe();
      socket.disconnect();
      socketRef.current = null;
    };
  }, [wireSocket]);

  const rejoin = useCallback((): Promise<RoomResult> => {
    const session = loadOnlineSession();
    if (!session) return Promise.resolve({ ok: false, error: "No session" });
    const sock = socketRef.current;
    if (!sock?.connected) {
      return Promise.resolve({ ok: false, error: "Not connected" });
    }
    setRejoining(true);
    return new Promise((resolve) => {
      sock.emit(
        "room:rejoin",
        {
          code: session.roomCode,
          clientId: session.playerId || clientIdRef.current,
          name: session.name,
        },
        (res: {
          ok: boolean;
          error?: string;
          playerId?: string;
          public?: PublicGameState;
          private?: PrivateView | null;
          code?: string;
        }) => {
          setRejoining(false);
          if (!res?.ok) {
            clearOnlineSession();
            setPublicState(null);
            setPrivateView(null);
            setPlayerId(null);
            setError(res?.error ?? "Meja tidak tersedia");
            resolve({ ok: false, error: res?.error });
            return;
          }
          setPlayerId(res.playerId ?? null);
          if (res.public) setPublicState(res.public);
          if (res.private !== undefined) setPrivateView(res.private);
          if (res.code || res.public?.roomCode) {
            saveOnlineSession({
              roomCode: res.code ?? res.public!.roomCode!,
              playerId: res.playerId ?? session.playerId,
              name: session.name,
            });
          }
          resolve({
            ok: true,
            code: res.code ?? res.public?.roomCode,
            playerId: res.playerId,
          });
        }
      );
    });
  }, []);

  // After refresh: try rejoin saved online session once
  useEffect(() => {
    if (!connected || rejoinAttempted.current) return;
    const session = loadOnlineSession();
    if (!session) return;
    rejoinAttempted.current = true;
    void rejoin();
  }, [connected, rejoin]);

  const refreshLobby = useCallback(() => {
    socketRef.current?.emit("lobby:list");
  }, []);

  const createRoom = useCallback(
    (
      name: string,
      opts?: {
        maxPlayers?: number;
        visibility?: RoomVisibility;
        roomName?: string;
      }
    ): Promise<RoomResult> => {
      setError(null);
      return new Promise((resolve) => {
        const sock = socketRef.current;
        if (!sock?.connected) {
          const err = "Belum terhubung ke server";
          setError(err);
          resolve({ ok: false, error: err });
          return;
        }
        const clientId = getOrCreatePlayerId();
        clientIdRef.current = clientId;
        sock.emit(
          "room:create",
          {
            name,
            maxPlayers: opts?.maxPlayers ?? 5,
            visibility: opts?.visibility ?? "private",
            roomName: opts?.roomName,
            clientId,
          },
          (res: {
            ok: boolean;
            error?: string;
            playerId?: string;
            public?: PublicGameState;
            private?: PrivateView | null;
            code?: string;
          }) => {
            if (!res?.ok) {
              setError(res?.error ?? "Gagal buat room");
              resolve({ ok: false, error: res?.error });
              return;
            }
            setPlayerId(res.playerId ?? null);
            if (res.public) setPublicState(res.public);
            if (res.private !== undefined) setPrivateView(res.private);
            const code = res.code ?? res.public?.roomCode;
            if (code && res.playerId) {
              saveOnlineSession({
                roomCode: code,
                playerId: res.playerId,
                name,
              });
            }
            resolve({
              ok: true,
              code,
              playerId: res.playerId,
            });
          }
        );
      });
    },
    []
  );

  const joinRoom = useCallback((code: string, name: string): Promise<RoomResult> => {
    setError(null);
    return new Promise((resolve) => {
      const sock = socketRef.current;
      if (!sock?.connected) {
        const err = "Belum terhubung ke server";
        setError(err);
        resolve({ ok: false, error: err });
        return;
      }
      const clientId = getOrCreatePlayerId();
      clientIdRef.current = clientId;
      sock.emit(
        "room:join",
        { code, name, clientId },
        (res: {
          ok: boolean;
          error?: string;
          playerId?: string;
          public?: PublicGameState;
          private?: PrivateView | null;
        }) => {
          if (!res?.ok) {
            setError(res?.error ?? "Gagal join room");
            resolve({ ok: false, error: res?.error });
            return;
          }
          setPlayerId(res.playerId ?? null);
          if (res.public) setPublicState(res.public);
          if (res.private !== undefined) setPrivateView(res.private);
          const roomCode = res.public?.roomCode ?? code;
          if (res.playerId) {
            saveOnlineSession({
              roomCode,
              playerId: res.playerId,
              name,
            });
          }
          resolve({
            ok: true,
            code: roomCode,
            playerId: res.playerId,
          });
        }
      );
    });
  }, []);

  const quickMatch = useCallback((name: string): Promise<RoomResult> => {
    setError(null);
    return new Promise((resolve) => {
      const sock = socketRef.current;
      if (!sock?.connected) {
        const err = "Belum terhubung ke server";
        setError(err);
        resolve({ ok: false, error: err });
        return;
      }
      const clientId = getOrCreatePlayerId();
      clientIdRef.current = clientId;
      sock.emit("room:quick-match", { name, clientId }, (res: { ok: boolean; error?: string; playerId?: string; public?: PublicGameState; private?: PrivateView | null; code?: string }) => {
        if (!res?.ok) {
          setError(res?.error ?? "Gagal mencari meja");
          resolve({ ok: false, error: res?.error });
          return;
        }
        setPlayerId(res.playerId ?? null);
        if (res.public) setPublicState(res.public);
        if (res.private !== undefined) setPrivateView(res.private);
        const code = res.code ?? res.public?.roomCode;
        if (code && res.playerId) saveOnlineSession({ roomCode: code, playerId: res.playerId, name });
        resolve({ ok: true, code, playerId: res.playerId });
      });
    });
  }, []);

  const watchFriends = useCallback((ids: string[]) => {
    const cleanIds = [...new Set(ids.filter((id) => /^[0-9a-f-]{36}$/i.test(id)))].slice(0, 150);
    watchedFriendIdsRef.current = cleanIds;
    const socket = socketRef.current;
    if (!socket?.connected) {
      if (!cleanIds.length) setFriendPresence({});
      return;
    }
    socket.emit("friends:watch", { playerIds: cleanIds }, (res: { ok: boolean; online?: Record<string, boolean>; error?: string }) => {
      if (res?.ok) setFriendPresence(res.online ?? {});
    });
  }, []);

  const inviteFriendToRoom = useCallback(async (friendId: string, roomCode: string): Promise<FriendActionResult> => {
    if (!supabase) return { ok: false, error: "Akun komunitas belum aktif." };
    const { data, error: inviteError } = await supabase.rpc("send_friend_game_invite", {
      p_player_id: friendId,
      p_room_code: roomCode,
    });
    if (inviteError) return { ok: false, error: inviteError.message };
    const invitation = Array.isArray(data) ? data[0] : data;
    if (!invitation?.invite_id) return { ok: false, error: "Undangan tidak berhasil disimpan." };
    const socket = socketRef.current;
    if (!socket?.connected) return { ok: true, delivered: false };
    return new Promise((resolve) => {
      socket.emit("friends:deliver-invite", { inviteId: invitation.invite_id }, (res: FriendActionResult) => {
        resolve({ ok: true, delivered: Boolean(res?.delivered) });
      });
    });
  }, []);

  const answerFriendGameInvite = useCallback(async (inviteId: string, accept: boolean): Promise<FriendActionResult> => {
    if (!supabase) return { ok: false, error: "Akun komunitas belum aktif." };
    const { data, error: answerError } = await supabase.rpc("answer_friend_game_invite", {
      p_invite_id: inviteId,
      p_accept: accept,
    });
    if (answerError) return { ok: false, error: answerError.message };
    if (!data) return { ok: false, error: "Undangan sudah kedaluwarsa." };
    setFriendGameInvite((current) => current?.id === inviteId ? null : current);
    return { ok: true };
  }, []);

  const dismissFriendGameInvite = useCallback(() => setFriendGameInvite(null), []);

  /** Owner only: fill an empty lobby seat with a bot. */
  const addBot = useCallback(() => {
    socketRef.current?.emit("room:add-bot", {}, (res: { ok: boolean; error?: string }) => {
      setError(res?.ok ? null : res?.error ?? "Gagal menambah bot");
    });
  }, []);

  const removeBot = useCallback((botId: string) => {
    socketRef.current?.emit("room:remove-bot", { playerId: botId }, (res: { ok: boolean; error?: string }) => {
      setError(res?.ok ? null : res?.error ?? "Gagal mengeluarkan bot");
    });
  }, []);

  const startRoom = useCallback(() => {
    socketRef.current?.emit(
      "room:start",
      {},
      (res: { ok: boolean; error?: string }) => {
        if (!res?.ok) setError(res?.error ?? "Gagal start");
      }
    );
  }, []);

  const draw = useCallback((source: "stock" | "discard", discardPlayerId?: string) => {
    if (!socketRef.current?.connected || rejoining) return;
    socketRef.current?.emit(
      "game:draw",
      { source, discardPlayerId },
      (res: { ok: boolean; error?: string }) => {
        if (!res?.ok) setError(res?.error ?? "Gagal draw");
        else setError(null);
      }
    );
  }, [rejoining]);

  const discard = useCallback((instanceId: string) => {
    if (!socketRef.current?.connected || rejoining) return;
    socketRef.current?.emit(
      "game:discard",
      { instanceId },
      (res: { ok: boolean; error?: string }) => {
        if (!res?.ok) setError(res?.error ?? "Gagal discard");
        else setError(null);
      }
    );
  }, [rejoining]);

  const declareWin = useCallback(() => {
    socketRef.current?.emit(
      "game:declareWin",
      {},
      (res: { ok: boolean; error?: string }) => {
        if (!res?.ok) setError(res?.error ?? "Belum menang");
        else setError(null);
      }
    );
  }, []);

  const sendTableAction = useCallback((kind: TableActionKind): Promise<boolean> => {
    const socket = socketRef.current;
    if (!socket?.connected || rejoining) return Promise.resolve(false);
    return new Promise((resolve) => {
      socket.emit("game:table-action", { kind }, (res: { ok: boolean; error?: string; cooldownUntil?: number }) => {
        if (!res?.ok) {
          setError(res?.error ?? "Aksi belum bisa digunakan.");
          resolve(false);
          return;
        }
        setError(null);
        resolve(true);
      });
    });
  }, [rejoining]);

  const sendTableSound = useCallback((code: string): Promise<boolean> => {
    const socket = socketRef.current;
    if (!socket?.connected || rejoining) return Promise.resolve(false);
    return new Promise((resolve) => {
      socket.emit("game:sound", { code }, (res: { ok: boolean; error?: string }) => {
        if (!res?.ok) { setError(res?.error ?? "Suara belum bisa diputar."); resolve(false); return; }
        setError(null);
        resolve(true);
      });
    });
  }, [rejoining]);

  const refreshRoomCosmetics = useCallback(() => {
    if (socketRef.current?.connected && !rejoining) socketRef.current.emit("game:cosmetics-refresh");
  }, [rejoining]);

  const sendPlayerReaction = useCallback((emoji: string): boolean => {
    const socket = socketRef.current;
    if (!socket?.connected || rejoining) return false;
    socket.emit("game:player-reaction", { emoji });
    return true;
  }, [rejoining]);

  const pause = useCallback(() => {
    if (!socketRef.current?.connected || rejoining) return;
    socketRef.current.emit("game:pause", {}, (res: { ok: boolean; error?: string }) => {
      if (!res?.ok) setError(res?.error ?? "Gagal menjeda permainan");
      else setError(null);
    });
  }, [rejoining]);

  const resume = useCallback(() => {
    if (!socketRef.current?.connected || rejoining) return;
    socketRef.current.emit("game:resume", {}, (res: { ok: boolean; error?: string }) => {
      if (!res?.ok) setError(res?.error ?? "Gagal melanjutkan permainan");
      else setError(null);
    });
  }, [rejoining]);

  const requestRematch = useCallback((): Promise<RoomResult> => {
    const sock = socketRef.current;
    if (!sock?.connected || rejoining) {
      return Promise.resolve({ ok: false, error: "Belum terhubung ke server" });
    }
    setError(null);
    return new Promise((resolve) => {
      sock.emit("room:rematch:request", {}, (res: RoomResult) => {
        if (!res?.ok) {
          setError(res?.error ?? "Gagal membuat room baru");
          resolve({ ok: false, error: res?.error });
          return;
        }
        setRematchInvite(null);
        setError(null);
        resolve(res);
      });
    });
  }, [rejoining]);

  const acceptRematch = useCallback((): Promise<RoomResult> => {
    const sock = socketRef.current;
    const invite = rematchInvite;
    if (!sock?.connected || rejoining || !invite) {
      return Promise.resolve({ ok: false, error: "Undangan main lagi tidak tersedia" });
    }
    setError(null);
    return new Promise((resolve) => {
      sock.emit("room:rematch:accept", { code: invite.code }, (res: RoomResult) => {
        if (!res?.ok) {
          setError(res?.error ?? "Gagal masuk ke room baru");
          resolve({ ok: false, error: res?.error });
          return;
        }
        setRematchInvite(null);
        setError(null);
        resolve(res);
      });
    });
  }, [rejoining, rematchInvite]);

  const declineRematch = useCallback(() => setRematchInvite(null), []);

  const toggleVoice = useCallback(async () => {
    if (voiceOnRef.current) {
      voiceStreamRef.current?.getAudioTracks().forEach((track) => track.stop());
      voiceStreamRef.current = null;
      voiceOnRef.current = false;
      setVoiceOn(false);
      setVoiceBusy(false);
      return;
    }
    if (!socketRef.current?.connected || !currentPlayerIdRef.current) {
      setVoiceError("Masuk ke room online terlebih dahulu untuk memakai suara.");
      return;
    }
    if (!navigator.mediaDevices?.getUserMedia) {
      setVoiceError("Browser ini tidak mendukung akses mikrofon. Buka melalui HTTPS.");
      return;
    }
    setVoiceBusy(true);
    setVoiceError("");
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true }, video: false });
      voiceStreamRef.current = stream;
      voiceOnRef.current = true;
      setVoiceOn(true);
      voicePeersRef.current.forEach((pc) => {
        const transceiver = pc.getTransceivers().find((item) => item.receiver.track.kind === "audio");
        if (transceiver) void transceiver.sender.replaceTrack(stream.getAudioTracks()[0] ?? null);
      });
      socketRef.current?.emit("voice:hello", { playerName: publicState?.players.find((player) => player.id === currentPlayerIdRef.current)?.name ?? "Pemain" });
      const ownId = currentPlayerIdRef.current;
      for (const player of currentPlayersRef.current) {
        if (ownId && player.id !== ownId && ownId.localeCompare(player.id) < 0) await sendVoiceOffer(player.id);
      }
    } catch (error) {
      voiceOnRef.current = false;
      setVoiceOn(false);
      setVoiceError(error instanceof Error && error.name === "NotAllowedError"
        ? "Izin mikrofon ditolak. Aktifkan izin mikrofon di browser lalu coba lagi."
        : error instanceof Error ? error.message : "Tidak dapat mengaktifkan mikrofon.");
    } finally {
      setVoiceBusy(false);
    }
  }, [publicState]);

  const reorder = useCallback((order: string[]) => {
    if (!socketRef.current?.connected || rejoining) return;
    socketRef.current?.emit("hand:reorder", { order });
  }, [rejoining]);

  const leave = useCallback(() => {
    voiceOnRef.current = false;
    setVoiceOn(false);
    stopVoiceResources();
    setPublicState(null);
    setPrivateView(null);
    setPlayerId(null);
    setError(null);
    setStartCountdown(null);
    clearOnlineSession();
    rejoinAttempted.current = true; // don't auto-rejoin after intentional leave
    const sock = socketRef.current;
    if (sock?.connected) {
      sock.emit("room:leave", () => {
        sock.emit("lobby:list");
      });
    } else {
      // Reconnect the same socket so it keeps sending the Supabase token.
      sock?.connect();
    }
  }, []);

  /** Host only: cancel a waiting table and send everyone back to the lobby. */
  const closeRoom = useCallback((): Promise<RoomResult> => {
    const sock = socketRef.current;
    if (!sock?.connected) return Promise.resolve({ ok: false, error: "Belum terhubung ke server" });
    return new Promise((resolve) => {
      sock.emit("room:close", {}, (res: RoomResult) => {
        if (!res?.ok) { setError(res?.error ?? "Meja tidak dapat dibatalkan"); resolve({ ok: false, error: res?.error }); return; }
        voiceOnRef.current = false;
        setVoiceOn(false);
        stopVoiceResources();
        setPublicState(null);
        setPrivateView(null);
        setPlayerId(null);
        setError(null);
        setStartCountdown(null);
        clearOnlineSession();
        rejoinAttempted.current = true;
        sock.emit("lobby:list");
        resolve({ ok: true });
      });
    });
  }, []);
  const clearRoomClosedNotice = useCallback(() => setRoomClosedNotice(null), []);

  /** Public and Ceki Kilat games in progress that can be watched with a delay. */
  const listLiveGames = useCallback((): Promise<LiveGamesResult> => {
    const sock = socketRef.current;
    if (!sock?.connected) return Promise.resolve({ ok: false, error: "Belum terhubung ke server" });
    return new Promise((resolve) => {
      sock.timeout(8000).emit("spectate:list", {}, (err: Error | null, res: LiveGamesResult) => {
        resolve(err || !res ? { ok: false, error: "Server tidak menjawab." } : res);
      });
    });
  }, []);

  /** Delayed moves of a live game, starting after the `from` moves the viewer already has. */
  const watchLiveGame = useCallback((code: string, from: number): Promise<LiveWatchResult> => {
    const sock = socketRef.current;
    if (!sock?.connected) return Promise.resolve({ ok: false, error: "Belum terhubung ke server" });
    return new Promise((resolve) => {
      sock.timeout(8000).emit("spectate:watch", { code, from }, (err: Error | null, res: LiveWatchResult) => {
        resolve(err || !res ? { ok: false, error: "Server tidak menjawab." } : res);
      });
    });
  }, []);

  return {
    connected,
    playerId,
    publicState,
    privateView,
    publicRooms,
    error,
    rejoining,
    startCountdown,
    createRoom,
    joinRoom,
    quickMatch,
    rejoin,
    startRoom,
    addBot,
    removeBot,
    draw,
    discard,
    declareWin,
    sendTableAction,
    tableActionNotice,
    tableActionCooldownUntil,
    playerReaction,
    sendPlayerReaction,
    tableSoundNotice,
    soundCooldownUntil,
    sendTableSound,
    refreshRoomCosmetics,
    voiceOn,
    voiceBusy,
    voiceError,
    toggleVoice,
    pause,
    resume,
    rematchInvite,
    rankResult,
    friendPresence,
    friendGameInvite,
    watchFriends,
    inviteFriendToRoom,
    answerFriendGameInvite,
    dismissFriendGameInvite,
    requestRematch,
    acceptRematch,
    declineRematch,
    reorder,
    leave,
    closeRoom,
    listLiveGames,
    watchLiveGame,
    roomClosedNotice,
    clearRoomClosedNotice,
    refreshLobby,
    inRoom: publicState != null && playerId != null,
  };
}
