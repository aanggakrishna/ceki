import type { FullGameState } from "@ceki/shared";

const OFFLINE_KEY = "ceki-offline-v1";
const ONLINE_SESSION_KEY = "ceki-online-session-v1";
const PLAYER_ID_KEY = "ceki-player-id";

export type OnlineSession = {
  roomCode: string;
  playerId: string;
  name: string;
};

export function getOrCreatePlayerId(): string {
  try {
    let id = localStorage.getItem(PLAYER_ID_KEY);
    if (id && id.length >= 8) return id;
    id =
      typeof crypto !== "undefined" && crypto.randomUUID
        ? crypto.randomUUID()
        : `p-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
    localStorage.setItem(PLAYER_ID_KEY, id);
    return id;
  } catch {
    return `p-${Date.now()}`;
  }
}

export function saveOfflineState(state: FullGameState | null): void {
  try {
    if (!state || state.phase === "waiting" || state.phase === "ended") {
      localStorage.removeItem(OFFLINE_KEY);
      return;
    }
    localStorage.setItem(
      OFFLINE_KEY,
      JSON.stringify({ savedAt: Date.now(), state })
    );
  } catch {
    /* quota / private mode */
  }
}

export function loadOfflineState(): FullGameState | null {
  try {
    const raw = localStorage.getItem(OFFLINE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { savedAt?: number; state?: FullGameState };
    if (!parsed?.state) return null;
    // Drop very old sessions (> 24h)
    if (parsed.savedAt && Date.now() - parsed.savedAt > 24 * 60 * 60 * 1000) {
      localStorage.removeItem(OFFLINE_KEY);
      return null;
    }
    const s = parsed.state;
    if (s.phase !== "turn_choose_source" && s.phase !== "turn_must_discard") {
      localStorage.removeItem(OFFLINE_KEY);
      return null;
    }
    // Refresh idle deadline so refresh doesn't instant-timeout
    if (s.turnDeadlineAt != null) {
      s.turnDeadlineAt = Date.now() + 20_000;
    }
    return s;
  } catch {
    return null;
  }
}

export function clearOfflineState(): void {
  try {
    localStorage.removeItem(OFFLINE_KEY);
  } catch {
    /* ignore */
  }
}

export function saveOnlineSession(session: OnlineSession | null): void {
  try {
    if (!session) {
      localStorage.removeItem(ONLINE_SESSION_KEY);
      return;
    }
    localStorage.setItem(ONLINE_SESSION_KEY, JSON.stringify(session));
  } catch {
    /* ignore */
  }
}

export function loadOnlineSession(): OnlineSession | null {
  try {
    const raw = localStorage.getItem(ONLINE_SESSION_KEY);
    if (!raw) return null;
    const s = JSON.parse(raw) as OnlineSession;
    if (!s?.roomCode || !s?.playerId) return null;
    return s;
  } catch {
    return null;
  }
}

export function clearOnlineSession(): void {
  saveOnlineSession(null);
}
