import { useCallback, useEffect, useRef, useState } from "react";
import { io, type Socket } from "socket.io-client";
import type {
  PrivateView,
  PublicGameState,
  PublicRoomInfo,
  RoomVisibility,
} from "@ceki/shared";

type SyncPayload = {
  public: PublicGameState;
  private: PrivateView | null;
  playerId: string;
};

export function useOnlineGame() {
  const socketRef = useRef<Socket | null>(null);
  const [connected, setConnected] = useState(false);
  const [playerId, setPlayerId] = useState<string | null>(null);
  const [publicState, setPublicState] = useState<PublicGameState | null>(null);
  const [privateView, setPrivateView] = useState<PrivateView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [publicRooms, setPublicRooms] = useState<PublicRoomInfo[]>([]);

  const wireSocket = useCallback((socket: Socket) => {
    socket.on("connect", () => setConnected(true));
    socket.on("disconnect", () => setConnected(false));
    socket.on("game:sync", (payload: SyncPayload) => {
      setPublicState(payload.public);
      setPrivateView(payload.private);
      setPlayerId(payload.playerId);
    });
    socket.on("lobby:rooms", (rooms: PublicRoomInfo[]) => {
      setPublicRooms(Array.isArray(rooms) ? rooms : []);
    });
  }, []);

  useEffect(() => {
    const socket = io({
      path: "/socket.io",
      transports: ["websocket", "polling"],
    });
    socketRef.current = socket;
    wireSocket(socket);

    return () => {
      socket.disconnect();
      socketRef.current = null;
    };
  }, [wireSocket]);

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
    ) => {
      setError(null);
      socketRef.current?.emit(
        "room:create",
        {
          name,
          maxPlayers: opts?.maxPlayers ?? 5,
          visibility: opts?.visibility ?? "private",
          roomName: opts?.roomName,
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
            return;
          }
          setPlayerId(res.playerId ?? null);
          if (res.public) setPublicState(res.public);
          if (res.private !== undefined) setPrivateView(res.private);
        }
      );
    },
    []
  );

  const joinRoom = useCallback((code: string, name: string) => {
    setError(null);
    socketRef.current?.emit(
      "room:join",
      { code, name },
      (res: {
        ok: boolean;
        error?: string;
        playerId?: string;
        public?: PublicGameState;
        private?: PrivateView | null;
      }) => {
        if (!res?.ok) {
          setError(res?.error ?? "Gagal join room");
          return;
        }
        setPlayerId(res.playerId ?? null);
        if (res.public) setPublicState(res.public);
        if (res.private !== undefined) setPrivateView(res.private);
      }
    );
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

  const draw = useCallback((source: "stock" | "discard") => {
    socketRef.current?.emit(
      "game:draw",
      { source },
      (res: { ok: boolean; error?: string }) => {
        if (!res?.ok) setError(res?.error ?? "Gagal draw");
        else setError(null);
      }
    );
  }, []);

  const discard = useCallback((instanceId: string) => {
    socketRef.current?.emit(
      "game:discard",
      { instanceId },
      (res: { ok: boolean; error?: string }) => {
        if (!res?.ok) setError(res?.error ?? "Gagal discard");
        else setError(null);
      }
    );
  }, []);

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

  const reorder = useCallback((order: string[]) => {
    socketRef.current?.emit("hand:reorder", { order });
  }, []);

  const leave = useCallback(() => {
    setPublicState(null);
    setPrivateView(null);
    setPlayerId(null);
    setError(null);
    const sock = socketRef.current;
    if (sock?.connected) {
      sock.emit("room:leave", () => {
        sock.emit("lobby:list");
      });
    } else {
      // reconnect clean
      sock?.disconnect();
      const socket = io({
        path: "/socket.io",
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
    createRoom,
    joinRoom,
    startRoom,
    draw,
    discard,
    declareWin,
    reorder,
    leave,
    refreshLobby,
    inRoom: publicState != null && playerId != null,
  };
}
