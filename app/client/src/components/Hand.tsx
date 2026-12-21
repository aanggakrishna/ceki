import { useCardName } from "../lib/cardNames";
import {
  SortableContext,
  arrayMove,
  rectSortingStrategy,
  useSortable,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { type CardInstance, type Meld } from "@ceki/shared";
import { CardView } from "./CardView";
import { LockSimpleIcon } from "@phosphor-icons/react";
import { PlayerAvatar } from "./PlayerAvatar";

function SortableCard({
  card,
  selected,
  onSelect,
  group,
  locked = false,
}: {
  card: CardInstance;
  selected: boolean;
  onSelect: (id: string) => void;
  group?: { index: number; label: string };
  locked?: boolean;
}) {
  const baliName = useCardName();
  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id: card.instanceId });

  const style: React.CSSProperties = {
    transform: CSS.Transform.toString(transform),
    transition,
    zIndex: isDragging ? 30 : selected ? 5 : undefined,
  };

  return (
    <div
      ref={setNodeRef} data-card-id={card.instanceId}
      style={style} data-group={group?.index}
      className={`hand-card-wrap ${selected ? "is-selected" : ""} ${locked ? "is-locked" : ""}`}
      {...attributes}
      {...listeners}
      aria-label={locked ? `${baliName(card.cardId)}, belum boleh dibuang` : baliName(card.cardId)}
    >
      <CardView
        card={card}
        selected={selected}
        className={isDragging ? "dragging" : ""}
        onClick={() => onSelect(card.instanceId)}
      />
      {group && <span className="meld-tag">{group.label} {group.index}</span>}
      {locked && <span className="lock-tag" title="Belum boleh dibuang: kartu yang sama diambil pemain berikutnya" aria-hidden="true"><LockSimpleIcon size={13} weight="fill" /></span>}
    </div>
  );
}

interface Props {
  cards: CardInstance[];
  playerId?: string;
  playerName?: string;
  avatarStyle?: string | null;
  avatarSeed?: string | null;
  selectedId: string | null;
  onSelect: (id: string | null) => void;
  /** Called when local reorder happens (parent DnD may also call) */
  handRef?: React.RefObject<HTMLDivElement | null>;
  canDiscard?: boolean;
  onDiscardSelected?: () => void;
  ids: string[];
  melds: Meld[];
  discard: React.ReactNode;
  isDragging?: boolean;
  /** Cards that may not be discarded yet (discard-take lock). */
  blockedIds?: Set<string>;
  /** Opens the player detail card when the avatar or name is tapped. */
  onOpenPlayer?: () => void;
}

export function Hand({
  cards,
  playerId,
  playerName = "Anda",
  avatarStyle,
  avatarSeed,
  selectedId,
  onSelect,
  handRef,
  canDiscard,
  onDiscardSelected,
  ids, melds, discard, isDragging = false,
  blockedIds,
  onOpenPlayer,
}: Props) {
  const baliName = useCardName();
  const groups = new Map(melds.flatMap((meld, i) => meld.cards.map(card =>
    [card.instanceId, { index: i + 1, label: meld.kind === "soca" ? "Soca" : "Serigat" }] as const
  )));
  const selected = cards.find(card => card.instanceId === selectedId);
  return (
    <div className={`hand-layout ${isDragging ? "hand-layout-dragging" : ""}`}>
      <aside className="active-discard-slot" aria-label="Buangan pemain aktif">
        <span>Buangan</span>
        {discard}
      </aside>
      <div className="hand-area" ref={handRef as React.RefObject<HTMLDivElement>}>
        <div className="hand-toolbar">
          <h3>{cards.length} kartu</h3>
          {playerId && (onOpenPlayer
            ? <button type="button" className="hand-player-identity seat-player-button" data-reaction-avatar={playerId} onClick={onOpenPlayer}
                aria-label={`Lihat detail ${playerName}`} data-tooltip="Detail pemain">
                <PlayerAvatar name={playerName} avatar_style={avatarStyle ?? "lorelei-neutral"} avatar_seed={avatarSeed || playerId} className="hand-player-avatar" />
                <span>{playerName}</span>
              </button>
            : <span className="hand-player-identity" data-reaction-avatar={playerId}>
                <PlayerAvatar name={playerName} avatar_style={avatarStyle ?? "lorelei-neutral"} avatar_seed={avatarSeed || playerId} className="hand-player-avatar" />
                <span>{playerName}</span>
              </span>)}
          {selected && <strong className="hand-name" aria-live="polite">{baliName(selected.cardId)}</strong>}
          <p className="hint hand-hint hide-compact">
            Geser untuk menyusun · Pilih kartu untuk melihat namanya
          </p>
          {canDiscard && selectedId && (
            <button
              type="button"
              className="danger discard-selected-btn"
              onClick={onDiscardSelected}
            >
              {blockedIds?.has(selectedId) ? <><LockSimpleIcon size={14} weight="fill" aria-hidden="true" /> Terkunci</> : "Buang"}
            </button>
          )}
        </div>
        <SortableContext items={ids} strategy={rectSortingStrategy}>
          <div className="hand">
            {cards.map((card) => (
              <SortableCard
                key={card.instanceId}
                card={card}
                selected={selectedId === card.instanceId}
                group={groups.get(card.instanceId)}
                locked={blockedIds?.has(card.instanceId)}
                onSelect={(id) => onSelect(selectedId === id ? null : id)}
              />
            ))}
          </div>
        </SortableContext>
      </div>
    </div>
  );
}

export function reorderCards(
  cards: CardInstance[],
  activeId: string,
  overId: string
): CardInstance[] | null {
  const oldIndex = cards.findIndex((c) => c.instanceId === activeId);
  const newIndex = cards.findIndex((c) => c.instanceId === overId);
  if (oldIndex < 0 || newIndex < 0 || oldIndex === newIndex) return null;
  return arrayMove(cards, oldIndex, newIndex);
}
