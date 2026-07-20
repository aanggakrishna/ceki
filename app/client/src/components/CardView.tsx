import { cardImagePath, type CardInstance } from "@ceki/shared";

interface Props {
  card?: CardInstance | null;
  faceDown?: boolean;
  selected?: boolean;
  className?: string;
  onClick?: () => void;
  style?: React.CSSProperties;
  title?: string;
}

export function CardView({
  card,
  faceDown,
  selected,
  className = "",
  onClick,
  style,
  title,
}: Props) {
  if (faceDown || !card) {
    return (
      <div
        className={`card back ${selected ? "selected" : ""} ${className}`}
        onClick={onClick}
        style={style}
        title={title ?? "Kartu tertutup"}
        role={onClick ? "button" : undefined}
      />
    );
  }

  return (
    <div
      className={`card ${selected ? "selected" : ""} ${className}`}
      onClick={onClick}
      style={style}
      title={title ?? card.cardId}
      role={onClick ? "button" : undefined}
    >
      <img
        src={cardImagePath(card.cardId)}
        alt={card.cardId}
        draggable={false}
      />
    </div>
  );
}
