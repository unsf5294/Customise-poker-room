import { type Card, fullDeck } from "../src/engine/cards.ts";
import { clockwiseFrom } from "../src/engine/pots.ts";

/**
 * Builds a deck so the given seats get the given hole cards and the board comes out as given.
 * Hole cards are dealt one at a time starting left of the button, then the board.
 */
export function stackedDeck(button: number, holes: Record<number, Card[]>, board: Card[] = []): Card[] {
  const seats = Object.keys(holes).map(Number);
  const order = clockwiseFrom(seats, button);
  const n = holes[seats[0]].length;
  const deck: Card[] = [];
  for (let r = 0; r < n; r++) for (const s of order) deck.push(holes[s][r]);
  deck.push(...board);
  const used = new Set(deck);
  if (used.size !== deck.length) throw new Error("Duplicate card in stacked deck");
  return deck.concat(fullDeck().filter(c => !used.has(c)));
}
