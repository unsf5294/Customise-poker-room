import type { Card as CardId } from "../engine/cards.ts";

const SUIT_SYMBOL: Record<string, string> = { s: "♠", h: "♥", d: "♦", c: "♣" };
export const rankLabel = (r: string) => (r === "T" ? "10" : r);
export const cardText = (c: CardId) => rankLabel(c[0]) + SUIT_SYMBOL[c[1]];

interface Props {
  card: CardId | null;
  size?: "sm" | "md" | "lg";
  dim?: boolean;
  hi?: boolean;
  /** Stagger index for the deal animation. */
  i?: number;
}

/** A playing card; null draws the back. */
export function Card({ card, size = "md", dim, hi, i = 0 }: Props) {
  const cls = ["card", size, dim && "dim", hi && "hi"];
  if (!card) return <div className={[...cls, "back"].filter(Boolean).join(" ")} style={{ ["--i" as string]: i }} aria-label="card" />;
  const suit = card[1];
  return (
    <div className={[...cls, `suit-${suit}`].filter(Boolean).join(" ")} style={{ ["--i" as string]: i }} aria-label={cardText(card)}>
      <span className="rank">{rankLabel(card[0])}</span>
      <span className="csuit">{SUIT_SYMBOL[suit]}</span>
      <span className="pip">{SUIT_SYMBOL[suit]}</span>
    </div>
  );
}

/** An empty slot where a board card will go. */
export function CardSlot({ size = "md" }: { size?: "sm" | "md" | "lg" }) {
  return <div className={`card ${size} slot`} />;
}
