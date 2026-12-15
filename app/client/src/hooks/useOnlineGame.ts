import { useCallback, useEffect, useRef, useState } from "react";
import { updateCardNames } from "../lib/cardNames";
import { io, type Socket } from "socket.io-client";
import type {
  PrivateView,
  PublicGameState,
  PublicRoomInfo,
  RoomVisibility,
  TableActionKind,
  TableActionNotice,
} from "@ceki/shared";
import {
  clearOnlineSession,
  getOrCreatePlayerId,
  loadOnlineSession,
  saveOnlineSession,
} from "../lib/persist";

type SyncPayload = {
  serverNow?: number;
  tableActionCooldownUntil?: number;
  public: PublicGameState;
  private: PrivateView | null;
  playerId: string;
};

type RoomResult = {
  ok: boolean;
  error?: string;
  code?: string;
  playerId?: string;
};

export type RematchInvite = { code: string; fromName: string; roomName: string };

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
  const [tableActionNotice, setTableActionNotice] = useState<TableActionNotice | null>(null);
  const [tableActionCooldownUntil, setTableActionCooldownUntil] = useState(0);
  const rejoinAttempted = useRef(false);

  const wireSocket = useCallback((socket: Socket) => {
    socket.on("cards:updated", updateCardNames);
    socket.on("room:rematch-invite", (invite: RematchInvite) => setRematchInvite(invite));
    socket.on("game:table-action-notice", (notice: TableActionNotice) => {
      const offset = Date.now() - notice.at;
      setTableActionNotice({ ...notice, at: Date.now(), cooldownUntil: notice.cooldownUntil + offset });
      setTableActionCooldownUntil(notice.cooldownUntil + offset);
    });
    socket.on("connect", () => setConnected(true));
    socket.on("disconnect", () => {
      rejoinAttempted.current = false;
      setConnected(false);
      setRejoining(false);
    });
    socket.on("game:sync", (payload: SyncPayload) => {
      const offset = payload.serverNow ? Date.now() - payload.serverNow : 0;
      const state = payload.public;
      setTableActionCooldownUntil(payload.tableActionCooldownUntil ? payload.tableActionCooldownUntil + offset : 0);
      setPublicState({
        ...state,
        readyAt: state.readyAt ? state.readyAt + offset : state.readyAt,
        dealStartedAt: state.dealStartedAt ? state.dealStartedAt + offset : state.dealStartedAt,
        turnDeadlineAt: state.turnDeadlineAt ? state.turnDeadlineAt + offset : null,
        pauseDeadlineAt: state.pauseDeadlineAt ? state.pauseDeadlineAt + offset : null,
      });
      setPrivateView(payload.private);
      setPlayerId(payload.playerId);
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
      tryAllTransports: true,
      transports: ["websocket", "polling"],
    });
    socketRef.current = socket;
    wireSocket(socket);

    return () => {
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

  const reorder = useCallback((order: string[]) => {
    if (!socketRef.current?.connected || rejoining) return;
    socketRef.current?.emit("hand:reorder", { order });
  }, [rejoining]);

  const leave = useCallback(() => {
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
      sock?.disconnect();
      const socket = io(socketUrl(), {
        path: "/socket.io",
        tryAllTransports: true,
      transports: ["websocket", "polling"],
      });
      socketRef.current = socket;
      wireSocket(socket);
    }
  }, [wireSocket]);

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
    pause,
    resume,
    rematchInvite,
    requestRematch,
    acceptRematch,
    declineRematch,
    reorder,
    leave,
    refreshLobby,
    inRoom: publicState != null && playerId != null,
  };
}
