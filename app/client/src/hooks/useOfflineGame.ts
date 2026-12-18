import { useCallback, useEffect, useRef, useState } from "react";
import {
  applyAction,
  autoPlayIdleTurn,
  botChooseAction,
  chooseAutoDiscardId,
  createOfflineGame,
  getBlockedDiscardIds,
  pauseGame,
  resumeGame as resumeGameState,
  toPrivateView,
  toPublicState,
  type FullGameState,
  type GameAction,
  type PrivateView,
  type PublicGameState,
} from "@ceki/shared";
import {
  clearOfflineState,
  getOrCreatePlayerId,
  loadOfflineState,
  saveOfflineState,
} from "../lib/persist";

const HUMAN_ID = "human-local";

/** One bot action at a time so UI can animate naturally */
const BOT_THINK_MS = 900;
const BOT_BETWEEN_ACTIONS_MS = 1100;

export type VisibleAction = {
  playerId: string;
  kind: "draw_stock" | "draw_discard" | "discard" | "win";
  instanceId?: string;
  cardId?: string;
  discardPlayerId?: string;
};

export function useOfflineGame() {
  const restored = useRef(false);
  const [state, setState] = useState<FullGameState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [animating, setAnimating] = useState(false);
  const [restoredFromSave, setRestoredFromSave] = useState(false);
  const botTimer = useRef<number | null>(null);
  const stateRef = useRef<FullGameState | null>(null);
  const animatingRef = useRef(false);
  /** Parent can play animation before state commits */
  const beforeActionRef = useRef<
    ((action: VisibleAction) => Promise<void>) | null
  >(null);

  stateRef.current = state;
  animatingRef.current = animating;

  const clearBotTimer = () => {
    if (botTimer.current != null) {
      window.clearTimeout(botTimer.current);
      botTimer.current = null;
    }
  };

  useEffect(() => () => clearBotTimer(), []);

  // Restore offline game after refresh
  useEffect(() => {
    if (restored.current) return;
    restored.current = true;
    const saved = loadOfflineState();
    if (!saved) return;
    setState(saved);
    stateRef.current = saved;
    setRestoredFromSave(true);
  }, []);

  // Persist whenever state changes (never clear here on null — only stop() clears)
  useEffect(() => {
    if (!state) return;
    if (state.phase === "ended") {
      clearOfflineState();
      return;
    }
    saveOfflineState(state);
  }, [state]);

  const setBeforeAction = useCallback(
    (fn: ((action: VisibleAction) => Promise<void>) | null) => {
      beforeActionRef.current = fn;
    },
    []
  );

  const applyWithAnim = useCallback(
    async (s: FullGameState, action: GameAction): Promise<FullGameState | null> => {
      const visible: VisibleAction | null =
        action.type === "DRAW"
          ? {
              playerId: action.playerId,
              kind: action.source === "stock" ? "draw_stock" : "draw_discard",
              discardPlayerId: action.discardPlayerId,
            }
          : action.type === "DISCARD"
            ? {
                playerId: action.playerId,
                kind: "discard",
                instanceId: action.instanceId,
                cardId: s.players
                  .find((p) => p.id === action.playerId)
                  ?.hand.find((c) => c.instanceId === action.instanceId)?.cardId,
              }
            : action.type === "DECLARE_WIN"
              ? { playerId: action.playerId, kind: "win" }
              : null;

      // Reject a locked discard before its fly-out animation plays.
      if (action.type === "DISCARD" && getBlockedDiscardIds(s, action.playerId).includes(action.instanceId)) {
        const result = applyAction(s, action);
        setError(result.error ?? "Kartu ini belum boleh dibuang.");
        return null;
      }

      if (visible && beforeActionRef.current) {
        setAnimating(true);
        try {
          await beforeActionRef.current(visible);
        } finally {
          setAnimating(false);
        }
      }

      const result = applyAction(s, action);
      if (!result.ok) {
        setError(result.error ?? "Aksi gagal");
        return null;
      }
      setError(null);
      return result.state;
    },
    []
  );

  const scheduleBots = useCallback(() => {
    clearBotTimer();
    botTimer.current = window.setTimeout(async () => {
      const s = stateRef.current;
      if (!s) {
        setBusy(false);
        return;
      }
      if (s.pausedById != null) {
        setBusy(false);
        return;
      }
      if (animatingRef.current) {
        scheduleBots();
        return;
      }
      const cur = s.players[s.currentSeat];
      if (
        !cur ||
        cur.kind !== "bot" ||
        s.phase === "ended" ||
        s.phase === "waiting"
      ) {
        setBusy(false);
        return;
      }

      setBusy(true);
      const action = botChooseAction(s, cur.id);
      if (!action) {
        setBusy(false);
        return;
      }

      const next = await applyWithAnim(s, action);
      if (!next) {
        setBusy(false);
        return;
      }
      setState(next);
      stateRef.current = next;

      // Continue bot chain if still bot's turn / next bot
      const nextCur = next.players[next.currentSeat];
      if (
        next.phase !== "ended" &&
        nextCur &&
        nextCur.kind === "bot"
      ) {
        botTimer.current = window.setTimeout(() => scheduleBots(), BOT_BETWEEN_ACTIONS_MS);
      } else {
        setBusy(false);
      }
    }, BOT_THINK_MS);
  }, [applyWithAnim]);

  // Resume an overdue bot after a suspended tab or interrupted animation.
  useEffect(() => {
    if (!state?.turnDeadlineAt || state.players[state.currentSeat]?.kind !== "bot") return;
    const deadline = state.turnDeadlineAt;
    const timer = window.setTimeout(() => {
      if (stateRef.current?.turnDeadlineAt === deadline) scheduleBots();
    }, Math.max(100, deadline - Date.now()));
    return () => clearTimeout(timer);
  }, [state?.turnDeadlineAt, state?.currentSeat, scheduleBots]);

  // Human AFK timeout (same rule as online): auto draw stock + discard that card
  useEffect(() => {
    if (!state) return;
    const cur = state.players[state.currentSeat];
    if (
      !cur ||
      cur.id !== HUMAN_ID ||
      state.phase === "ended" ||
      state.phase === "waiting" ||
      state.turnDeadlineAt == null
    ) {
      return;
    }
    const delay = Math.max(50, state.turnDeadlineAt - Date.now());
    const id = window.setTimeout(async () => {
      const s = stateRef.current;
      if (!s) return;
      const c = s.players[s.currentSeat];
      if (!c || c.id !== HUMAN_ID) return;
      if (s.phase !== "turn_choose_source" && s.phase !== "turn_must_discard") {
        return;
      }
      if (animatingRef.current) return;
      setBusy(true);
      if (beforeActionRef.current) {
        setAnimating(true);
        try {
          // Animate the card auto-play will actually throw (the drawn card may be locked).
          const autoId = s.phase === "turn_must_discard" ? chooseAutoDiscardId(s) : s.drawnCard?.instanceId;
          await beforeActionRef.current({
            playerId: HUMAN_ID,
            kind: s.phase === "turn_choose_source" ? "draw_stock" : "discard",
            instanceId: autoId,
            cardId: s.players[s.currentSeat]?.hand.find((card) => card.instanceId === autoId)?.cardId ?? s.drawnCard?.cardId,
          });
        } finally {
          setAnimating(false);
        }
      }
      const result = autoPlayIdleTurn(s);
      if (result.ok) {
        setState(result.state);
        stateRef.current = result.state;
        scheduleBots();
      } else {
        setBusy(false);
      }
    }, delay);
    return () => window.clearTimeout(id);
  }, [
    state?.turnDeadlineAt,
    state?.currentSeat,
    state?.phase,
    state,
    scheduleBots,
  ]);

  // Keep local games paused across refreshes and resume them automatically at 3 minutes.
  useEffect(() => {
    if (!state?.pausedById || state.pauseDeadlineAt == null) return;
    const deadline = state.pauseDeadlineAt;
    const id = window.setTimeout(() => {
      const current = stateRef.current;
      if (current?.pauseDeadlineAt !== deadline || !current.pausedById) return;
      const result = resumeGameState(current, current.pausedById, Date.now(), true);
      if (!result.ok) return;
      setState(result.state);
      stateRef.current = result.state;
      scheduleBots();
    }, Math.max(0, deadline - Date.now()));
    return () => window.clearTimeout(id);
  }, [state?.pausedById, state?.pauseDeadlineAt, scheduleBots]);

  const start = useCallback(
    (opts: { name: string; botCount: number; avatarStyle?: string | null; avatarSeed?: string | null }) => {
      clearBotTimer();
      setError(null);
      setAnimating(false);
      setRestoredFromSave(false);
      clearOfflineState();
      const game = createOfflineGame({
        humanId: HUMAN_ID,
        humanName: opts.name || "Pemain",
        botCount: opts.botCount,
      });
      const human = game.players.find((player) => player.id === HUMAN_ID);
      if (human && opts.avatarStyle) {
        human.avatarStyle = opts.avatarStyle;
        human.avatarSeed = opts.avatarSeed ?? null;
      }
      game.profileGameKey = `offline:${globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`}`;
      void fetch("/api/offline-start", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: getOrCreatePlayerId() }), keepalive: true,
      }).catch(() => {}); // Local play remains available without a connection.
      setState(game);
      stateRef.current = game;
      scheduleBots();
    },
    [scheduleBots]
  );

  const playAgain = useCallback(() => {
    const current = stateRef.current;
    if (!current) return;
    const human = current.players.find((player) => player.id === HUMAN_ID);
    start({
      name: human?.name ?? "Pemain",
      botCount: current.players.filter((player) => player.kind === "bot").length,
      avatarStyle: human?.avatarStyle,
      avatarSeed: human?.avatarSeed,
    });
  }, [start]);

  /** Continue after page refresh (bots may need to resume). */
  const resumeAfterRestore = useCallback(() => {
    const s = stateRef.current;
    if (!s) return;
    if (!s.pausedById) scheduleBots();
  }, [scheduleBots]);

  const pause = useCallback(() => {
    const current = stateRef.current;
    if (!current) return;
    const result = pauseGame(current, HUMAN_ID);
    if (!result.ok) {
      setError(result.error ?? "Tidak dapat menjeda permainan");
      return;
    }
    clearBotTimer();
    setBusy(false);
    setError(null);
    setState(result.state);
    stateRef.current = result.state;
  }, []);

  const resume = useCallback(() => {
    const current = stateRef.current;
    if (!current) return;
    const result = resumeGameState(current, HUMAN_ID);
    if (!result.ok) {
      setError(result.error ?? "Tidak dapat melanjutkan permainan");
      return;
    }
    setError(null);
    setState(result.state);
    stateRef.current = result.state;
    scheduleBots();
  }, [scheduleBots]);

  const act = useCallback(
    async (
      action:
        | { type: "DRAW"; source: "stock" | "discard"; discardPlayerId?: string }
        | { type: "DISCARD"; instanceId: string }
        | { type: "DECLARE_WIN" }
        | { type: "REORDER_HAND"; order: string[] }
    ) => {
      const prev = stateRef.current;
      if (!prev) return;

      if (action.type === "REORDER_HAND") {
        // Reorder only — never run draw/discard fly animations
        const full = applyAction(prev, {
          type: "REORDER_HAND",
          order: action.order,
          playerId: HUMAN_ID,
        });
        if (!full.ok) {
          setError(full.error ?? "Aksi gagal");
          return;
        }
        setState(full.state);
        stateRef.current = full.state;
        return;
      }

      // Always allow declare-win even if bot timer left busy=true
      if (action.type !== "DECLARE_WIN" && (busy || animatingRef.current)) {
        return;
      }

      const fullAction: GameAction =
        action.type === "DRAW"
          ? { type: "DRAW", source: action.source, discardPlayerId: action.discardPlayerId, playerId: HUMAN_ID }
          : action.type === "DISCARD"
            ? {
                type: "DISCARD",
                instanceId: action.instanceId,
                playerId: HUMAN_ID,
              }
            : { type: "DECLARE_WIN", playerId: HUMAN_ID };

      setBusy(true);
      const next = await applyWithAnim(prev, fullAction);
      if (!next) {
        setBusy(false);
        return;
      }
      setState(next);
      stateRef.current = next;

      // Human still to act (must discard / can win) — clear busy immediately
      const stillHuman =
        next.phase !== "ended" &&
        next.players[next.currentSeat]?.id === HUMAN_ID;
      if (stillHuman || next.phase === "ended") {
        setBusy(false);
      }
      if (next.phase !== "ended") {
        scheduleBots();
      }
    },
    [applyWithAnim, busy, scheduleBots]
  );

  const stop = useCallback(() => {
    clearBotTimer();
    clearOfflineState();
    setState(null);
    stateRef.current = null;
    setError(null);
    setBusy(false);
    setAnimating(false);
    setRestoredFromSave(false);
  }, []);

  let publicState: PublicGameState | null = null;
  let privateView: PrivateView | null = null;
  if (state) {
    publicState = toPublicState(state);
    privateView = toPrivateView(state, HUMAN_ID);
  }

  return {
    humanId: HUMAN_ID,
    publicState,
    privateView,
    error,
    busy: busy || animating,
    start,
    playAgain,
    stop,
    act,
    setBeforeAction,
    resumeAfterRestore,
    pause,
    resume,
    restoredFromSave,
    active: state != null,
  };
}
