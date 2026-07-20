import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  DndContext,
  DragOverlay,
  PointerSensor,
  TouchSensor,
  closestCenter,
  useDroppable,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragStartEvent,
} from "@dnd-kit/core";
import type {
  CardInstance,
  PrivateView,
  PublicGameState,
} from "@ceki/shared";
import { CardView } from "./CardView";
import { Hand, reorderCards } from "./Hand";
import {
  FlyingCard,
  handTargetRect,
  rectOf,
  seatTargetRect,
  type FlyPayload,
} from "./FlyingCard";
import type { VisibleAction } from "../hooks/useOfflineGame";

const DISCARD_ZONE = "discard-zone";
const FLY_MS = 780;

type SeatSlot = "left" | "top" | "top-left" | "top-right" | "right";

type PublicPlayer = PublicGameState["players"][number];

interface Props {
  publicState: PublicGameState;
  privateView: PrivateView | null;
  playerId: string;
  selectedId: string | null;
  onSelect: (id: string | null) => void;
  onReorder: (order: string[]) => void;
  onDraw: (source: "stock" | "discard") => void | Promise<void>;
  onDiscard: (instanceId?: string) => void | Promise<void>;
  onDeclareWin: () => void;
  onLeave: () => void;
  error?: string | null;
  busy?: boolean;
  setBeforeAction?: (
    fn: ((action: VisibleAction) => Promise<void>) | null
  ) => void;
}

function DiscardDropZone({
  children,
  active,
}: {
  children: React.ReactNode;
  active: boolean;
}) {
  const { setNodeRef, isOver } = useDroppable({ id: DISCARD_ZONE });
  return (
    <div
      ref={setNodeRef}
      className={`pile pile-drop ${active ? "drop-active" : ""} ${isOver ? "drop-over" : ""}`}
    >
      {children}
    </div>
  );
}

function TurnTimer({
  deadlineAt,
  timeoutSec,
  myTurn,
}: {
  deadlineAt: number | null | undefined;
  timeoutSec: number;
  myTurn: boolean;
}) {
  const [left, setLeft] = useState(0);

  useEffect(() => {
    if (deadlineAt == null) {
      setLeft(0);
      return;
    }
    const tick = () => {
      setLeft(Math.max(0, Math.ceil((deadlineAt - Date.now()) / 1000)));
    };
    tick();
    const id = window.setInterval(tick, 200);
    return () => window.clearInterval(id);
  }, [deadlineAt]);

  if (deadlineAt == null) return null;

  const urgent = left <= 5;
  const pct = Math.max(0, Math.min(100, (left / timeoutSec) * 100));

  return (
    <div
      className={`turn-timer ${urgent ? "urgent" : ""} ${myTurn ? "mine" : ""}`}
      title={
        myTurn
          ? "Jika tidak bergerak, sistem auto ambil deck & buang kartu itu"
          : "Batas waktu giliran lawan"
      }
    >
      <div className="turn-timer-bar">
        <div className="turn-timer-fill" style={{ width: `${pct}%` }} />
      </div>
      <span className="turn-timer-label">
        {left}s{myTurn ? " · giliran Anda" : ""}
      </span>
    </div>
  );
}

/** Place opponents clockwise from the local player: left → top → right. */
function assignOpponentSlots(
  opponentsClockwise: PublicPlayer[]
): Array<{ player: PublicPlayer; slot: SeatSlot }> {
  const n = opponentsClockwise.length;
  const slots: SeatSlot[] =
    n === 1
      ? ["top"]
      : n === 2
        ? ["left", "right"]
        : n === 3
          ? ["left", "top", "right"]
          : ["left", "top-left", "top-right", "right"];

  return opponentsClockwise.slice(0, 4).map((player, i) => ({
    player,
    slot: slots[i]!,
  }));
}

function OpponentSeat({
  player,
  active,
  isWinner,
  revealed,
  seatRef,
}: {
  player: PublicPlayer;
  active: boolean;
  isWinner: boolean;
  revealed: CardInstance[] | null;
  seatRef: (el: HTMLDivElement | null) => void;
}) {
  const showFaceUp = revealed != null && revealed.length > 0;
  const cards = showFaceUp
    ? revealed
    : Array.from({ length: Math.min(player.handCount, 7) }, (_, i) => i);

  return (
    <div
      ref={seatRef}
      className={`seat seat-wide ${active ? "active" : ""} ${isWinner ? "winner" : ""}`}
    >
      <div className="name">
        {player.name}
        {player.kind === "bot" ? " 🤖" : ""}
        {isWinner ? " 👑" : ""}
      </div>
      <div className="meta">
        {player.handCount} kartu
        {showFaceUp ? " · terbuka" : ""}
      </div>
      {player.isCeki && !showFaceUp && (
        <span className="badge-ceki">CEKI!</span>
      )}
      <div className={`opp-cards ${showFaceUp ? "revealed" : ""}`}>
        {showFaceUp
          ? (cards as CardInstance[]).map((c) => (
              <CardView key={c.instanceId} card={c} className="mini reveal" />
            ))
          : (cards as number[]).map((i) => (
              <CardView key={i} faceDown className="mini" />
            ))}
      </div>
    </div>
  );
}

export function GameTable({
  publicState,
  privateView,
  playerId,
  selectedId,
  onSelect,
  onReorder,
  onDraw,
  onDiscard,
  onDeclareWin,
  onLeave,
  error,
  busy,
  setBeforeAction,
}: Props) {
  const stockRef = useRef<HTMLDivElement>(null);
  const discardRef = useRef<HTMLDivElement>(null);
  const handRef = useRef<HTMLDivElement>(null);
  const seatRefs = useRef<Map<string, HTMLDivElement>>(new Map());

  const [fly, setFly] = useState<FlyPayload | null>(null);
  const flyWaiters = useRef<Map<string, () => void>>(new Map());
  const [dragId, setDragId] = useState<string | null>(null);
  const prevPublic = useRef<PublicGameState | null>(null);

  const me = publicState.players.find((p) => p.id === playerId);
  const mySeat = me?.seat ?? 0;
  const ended = publicState.phase === "ended";

  /** Opponents in clockwise order starting after me */
  const opponentsClockwise = useMemo(() => {
    const n = publicState.players.length;
    const list: PublicPlayer[] = [];
    for (let i = 1; i < n; i++) {
      const seat = (mySeat + i) % n;
      const p = publicState.players.find((x) => x.seat === seat);
      if (p && p.id !== playerId) list.push(p);
    }
    return list;
  }, [publicState.players, mySeat, playerId]);

  const seated = useMemo(
    () => assignOpponentSlots(opponentsClockwise),
    [opponentsClockwise]
  );

  const myTurn =
    me != null &&
    publicState.currentSeat === me.seat &&
    publicState.phase !== "ended" &&
    publicState.phase !== "waiting";

  const canChooseSource =
    myTurn && publicState.phase === "turn_choose_source" && !busy;
  const canDiscard =
    myTurn && publicState.phase === "turn_must_discard" && !busy;
  const canWin = Boolean(privateView?.canDeclareWin) && !busy;

  const current = publicState.players.find(
    (p) => p.seat === publicState.currentSeat
  );
  const winner = publicState.players.find(
    (p) => p.id === publicState.winnerId
  );

  const playFly = useCallback((payload: Omit<FlyPayload, "id">) => {
    const id = `fly-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    return new Promise<void>((resolve) => {
      flyWaiters.current.set(id, resolve);
      setFly({ ...payload, id });
    });
  }, []);

  const onFlyDone = useCallback((id: string) => {
    setFly((f) => (f?.id === id ? null : f));
    const done = flyWaiters.current.get(id);
    if (done) {
      flyWaiters.current.delete(id);
      done();
    }
  }, []);

  useEffect(() => {
    if (!setBeforeAction) return;
    setBeforeAction(async (action) => {
      const isSelf = action.playerId === playerId;
      const seatEl = seatRefs.current.get(action.playerId) ?? null;

      if (action.kind === "draw_stock") {
        await playFly({
          from: rectOf(stockRef.current),
          to: isSelf
            ? handTargetRect(handRef.current)
            : seatTargetRect(seatEl),
          faceDown: true,
          durationMs: FLY_MS,
          spin: isSelf ? -6 : 12,
        });
      } else if (action.kind === "draw_discard") {
        const top = publicState.discardTop;
        await playFly({
          from: rectOf(discardRef.current),
          to: isSelf
            ? handTargetRect(handRef.current)
            : seatTargetRect(seatEl),
          card: top,
          faceDown: false,
          durationMs: FLY_MS,
          spin: 4,
        });
      } else if (action.kind === "discard") {
        const card: CardInstance | null =
          action.cardId && action.instanceId
            ? { instanceId: action.instanceId, cardId: action.cardId }
            : null;
        await playFly({
          from: isSelf
            ? handTargetRect(handRef.current)
            : seatTargetRect(seatEl),
          to: rectOf(discardRef.current),
          card,
          faceDown: !card || !isSelf,
          durationMs: FLY_MS,
          spin: -10,
        });
      }
    });
    return () => setBeforeAction(null);
  }, [setBeforeAction, playFly, playerId, publicState.discardTop]);

  useEffect(() => {
    if (setBeforeAction) {
      prevPublic.current = publicState;
      return;
    }
    const prev = prevPublic.current;
    prevPublic.current = publicState;
    if (!prev || prev.phase === "waiting") return;

    const la = publicState.lastAction ?? "";
    const isDrawStock = la.includes("drew from stock");
    const isDrawDiscard = la.includes("took discard");
    const isDiscarded = la.includes("discarded") || la.includes("auto");

    if (!isDrawStock && !isDrawDiscard && !isDiscarded) return;

    const actorPlayer =
      publicState.players.find((p) => la.startsWith(p.name)) ??
      prev.players.find(
        (p) =>
          p.handCount !==
          publicState.players.find((x) => x.id === p.id)?.handCount
      );

    if (!actorPlayer) return;
    const isSelf = actorPlayer.id === playerId;
    const seatEl = seatRefs.current.get(actorPlayer.id) ?? null;

    void (async () => {
      if (isDrawStock) {
        await playFly({
          from: rectOf(stockRef.current),
          to: isSelf
            ? handTargetRect(handRef.current)
            : seatTargetRect(seatEl),
          faceDown: true,
          durationMs: FLY_MS,
        });
      } else if (isDrawDiscard) {
        await playFly({
          from: rectOf(discardRef.current),
          to: isSelf
            ? handTargetRect(handRef.current)
            : seatTargetRect(seatEl),
          card: prev.discardTop,
          faceDown: false,
          durationMs: FLY_MS,
        });
      } else if (isDiscarded) {
        await playFly({
          from: isSelf
            ? handTargetRect(handRef.current)
            : seatTargetRect(seatEl),
          to: rectOf(discardRef.current),
          card: publicState.discardTop,
          faceDown: !isSelf,
          durationMs: FLY_MS,
        });
      }
    })();
  }, [publicState, setBeforeAction, playFly, playerId]);

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 8 } }),
    useSensor(TouchSensor, {
      activationConstraint: { delay: 140, tolerance: 8 },
    })
  );

  const handIds = useMemo(
    () => privateView?.hand.map((c) => c.instanceId) ?? [],
    [privateView]
  );

  const dragCard = privateView?.hand.find((c) => c.instanceId === dragId);

  function handleDragStart(e: DragStartEvent) {
    setDragId(String(e.active.id));
  }

  function handleDragEnd(e: DragEndEvent) {
    setDragId(null);
    const { active, over } = e;
    if (!over || !privateView) return;
    const activeId = String(active.id);

    if (over.id === DISCARD_ZONE) {
      if (canDiscard) {
        void onDiscard(activeId);
        onSelect(null);
      }
      return;
    }

    const overId = String(over.id);
    if (handIds.includes(overId)) {
      const next = reorderCards(privateView.hand, activeId, overId);
      if (next) onReorder(next.map((c) => c.instanceId));
    }
  }

  function renderSeat(slot: SeatSlot) {
    const entry = seated.find((s) => s.slot === slot);
    if (!entry) return <div className={`slot slot-${slot} empty`} />;
    const { player } = entry;
    const revealed = ended
      ? (publicState.revealedHands?.[player.id] ?? null)
      : null;
    return (
      <div className={`slot slot-${slot}`}>
        <OpponentSeat
          player={player}
          active={!ended && player.seat === publicState.currentSeat}
          isWinner={ended && player.id === publicState.winnerId}
          revealed={revealed}
          seatRef={(el) => {
            if (el) seatRefs.current.set(player.id, el);
            else seatRefs.current.delete(player.id);
          }}
        />
      </div>
    );
  }

  return (
    <div className="table-wrap">
      <FlyingCard fly={fly} onDone={onFlyDone} />

      <div className="status-bar">
        <span className="status-turn">
          <strong>{current?.name ?? "—"}</strong>
          {myTurn ? " · Anda" : ""}
        </span>
        {!ended && (
          <TurnTimer
            deadlineAt={publicState.turnDeadlineAt}
            timeoutSec={publicState.turnTimeoutSec ?? 20}
            myTurn={myTurn}
          />
        )}
        <span className="status-phase hide-compact">
          {ended
            ? "Selesai"
            : publicState.phase === "turn_choose_source"
              ? "Ambil kartu"
              : publicState.phase === "turn_must_discard"
                ? "Buang / Menang"
                : publicState.phase}
        </span>
        <span className="status-action hide-compact">{publicState.lastAction}</span>
        <button type="button" className="secondary btn-compact" onClick={onLeave}>
          Keluar
        </button>
      </div>

      <DndContext
        sensors={sensors}
        collisionDetection={closestCenter}
        onDragStart={handleDragStart}
        onDragEnd={handleDragEnd}
      >
        <div className="table">
          {/* Arena: kiri 1 · atas 2 · kanan 1 · tengah piles · bawah = hand di luar */}
          <div className="table-arena">
            {renderSeat("top-left")}
            {renderSeat("top")}
            {renderSeat("top-right")}
            {renderSeat("left")}

            <div className="slot slot-center">
              <div className="center-piles">
                <div className="pile" ref={stockRef}>
                  <label>Deck ({publicState.stockCount})</label>
                  <div className="pile-stack">
                    <CardView faceDown className="pile-card pile-shadow" />
                    <CardView faceDown className="pile-card" />
                  </div>
                  {!ended && (
                    <button
                      type="button"
                      className="pile-btn"
                      disabled={!canChooseSource}
                      onClick={() => void onDraw("stock")}
                    >
                      Ambil
                    </button>
                  )}
                </div>

                <DiscardDropZone active={canDiscard && !ended}>
                  <label>Buangan ({publicState.discardCount})</label>
                  <div ref={discardRef} className="pile-stack">
                    {publicState.discardTop ? (
                      <CardView
                        card={publicState.discardTop}
                        className="pile-card"
                      />
                    ) : (
                      <div className="card pile-card pile-empty">
                        <span>Kosong</span>
                      </div>
                    )}
                  </div>
                  {!ended && (
                    <button
                      type="button"
                      className="pile-btn"
                      disabled={!canChooseSource || !publicState.discardTop}
                      onClick={() => void onDraw("discard")}
                    >
                      Ambil
                    </button>
                  )}
                  {canDiscard && !ended && (
                    <span className="drop-hint">↓ Lepas di sini untuk buang</span>
                  )}
                </DiscardDropZone>
              </div>

              <div className="actions">
                {canWin && (
                  <button
                    type="button"
                    className="ok"
                    disabled={!canWin}
                    onClick={onDeclareWin}
                  >
                    Menang! (4 group)
                  </button>
                )}
              </div>
              {error && <p className="error-toast">{error}</p>}
            </div>

            {renderSeat("right")}
          </div>

        </div>

        {privateView && !ended && (
          <Hand
            cards={privateView.hand}
            ids={handIds}
            selectedId={selectedId}
            onSelect={onSelect}
            handRef={handRef}
            canDiscard={canDiscard}
            onDiscardSelected={() => {
              if (!selectedId) return;
              void onDiscard(selectedId);
              onSelect(null);
            }}
          />
        )}

        {/* Your hand also revealed at bottom when game ends */}
        {ended && (
          <div className="hand-area reveal-self">
            <h3>
              Kartu Anda
              {playerId === publicState.winnerId ? " · Pemenang 👑" : ""}
            </h3>
            <div className="hand reveal-hand">
              {(publicState.revealedHands?.[playerId] ?? privateView?.hand ?? []).map(
                (c) => (
                  <CardView key={c.instanceId} card={c} />
                )
              )}
            </div>
          </div>
        )}

        <DragOverlay dropAnimation={null}>
          {dragCard ? (
            <CardView card={dragCard} className="drag-overlay-card" />
          ) : null}
        </DragOverlay>
      </DndContext>

      {ended && (
        <div className="win-overlay">
          <div className="win-modal win-modal-wide">
            <h2>
              {winner?.id === playerId ? "Anda Menang!" : "Permainan Selesai"}
            </h2>
            <p>
              Pemenang: <strong>{winner?.name ?? "—"}</strong>
              {winner?.kind === "bot" ? " 🤖" : ""}
            </p>

            <div className="reveal-all">
              <h3>Sisa kartu semua pemain</h3>
              {publicState.players.map((p) => {
                const cards = publicState.revealedHands?.[p.id] ?? [];
                return (
                  <div
                    key={p.id}
                    className={`reveal-row ${p.id === publicState.winnerId ? "is-winner" : ""}`}
                  >
                    <div className="reveal-row-head">
                      <strong>
                        {p.name}
                        {p.id === playerId ? " (Anda)" : ""}
                        {p.kind === "bot" ? " 🤖" : ""}
                        {p.id === publicState.winnerId ? " 👑" : ""}
                      </strong>
                      <span className="hint">{cards.length} kartu</span>
                    </div>
                    <div className="reveal-row-cards">
                      {cards.map((c) => (
                        <CardView
                          key={c.instanceId}
                          card={c}
                          className="mini reveal"
                        />
                      ))}
                      {cards.length === 0 && (
                        <span className="hint">—</span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>

            <div className="row" style={{ justifyContent: "center", marginTop: 12 }}>
              <button type="button" onClick={onLeave}>
                Kembali
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
