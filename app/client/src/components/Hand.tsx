import {
  SortableContext,
  arrayMove,
  rectSortingStrategy,
  useSortable,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { getCardDef, type CardInstance } from "@ceki/shared";
import { CardView } from "./CardView";

function SortableCard({
  card,
  selected,
  onSelect,
  showDiscardHint,
}: {
  card: CardInstance;
  selected: boolean;
  onSelect: (id: string) => void;
  showDiscardHint?: boolean;
}) {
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
      style={style}
      className={`hand-card-wrap ${selected ? "is-selected" : ""}`}
      {...attributes}
      {...listeners}
      aria-label={getCardDef(card.cardId).names.local_bali.primary}
    >
      <CardView
        card={card}
        selected={selected}
        className={isDragging ? "dragging" : ""}
        onClick={() => onSelect(card.instanceId)}
      />
      {selected && showDiscardHint && (
        <span className="card-drag-hint">Seret ke buangan</span>
      )}
    </div>
  );
}

interface Props {
  cards: CardInstance[];
  selectedId: string | null;
  onSelect: (id: string | null) => void;
  /** Called when local reorder happens (parent DnD may also call) */
  handRef?: React.RefObject<HTMLDivElement | null>;
  canDiscard?: boolean;
  onDiscardSelected?: () => void;
  ids: string[];
}

export function Hand({
  cards,
  selectedId,
  onSelect,
  handRef,
  canDiscard,
  onDiscardSelected,
  ids,
}: Props) {
  const selected = cards.find(card => card.instanceId === selectedId);
  return (
    <div className="hand-area" ref={handRef as React.RefObject<HTMLDivElement>}>
      <div className="hand-toolbar">
        <h3>{cards.length} kartu</h3>
        {selected && <strong className="hand-name" aria-live="polite">{getCardDef(selected.cardId).names.local_bali.primary}</strong>}
        <p className="hint hand-hint hide-compact">
          Geser untuk menyusun · Pilih kartu untuk melihat namanya
        </p>
        {canDiscard && selectedId && (
          <button
            type="button"
            className="danger discard-selected-btn"
            onClick={onDiscardSelected}
          >
            Buang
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
              showDiscardHint={false}
              onSelect={(id) => onSelect(selectedId === id ? null : id)}
            />
          ))}
        </div>
      </SortableContext>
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
