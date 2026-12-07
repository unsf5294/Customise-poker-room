// Main pot and side pots from what each player put in during the hand.

export interface Contribution {
  seat: number;
  /** Total chips this player put in this hand (antes, blinds and bets). */
  amount: number;
  folded: boolean;
}

export interface Pot {
  amount: number;
  /** Seats that can win this pot (did not fold and covered its level). */
  eligible: number[];
}

/**
 * Builds pots layer by layer. Each layer goes up to the next contribution level of a
 * player still in the hand; everyone (folded or not) pays into each layer up to what
 * they put in. Layers with the same eligible players are merged.
 * Uncalled bets should be returned before calling this.
 */
export function buildPots(contribs: Contribution[]): Pot[] {
  const live = contribs.filter(c => !c.folded && c.amount > 0);
  const levels = [...new Set(live.map(c => c.amount))].sort((a, b) => a - b);
  const pots: Pot[] = [];
  let prev = 0;
  for (const level of levels) {
    let amount = 0;
    for (const c of contribs) amount += Math.max(0, Math.min(c.amount, level) - prev);
    const eligible = live.filter(c => c.amount >= level).map(c => c.seat).sort((a, b) => a - b);
    const last = pots[pots.length - 1];
    if (last && sameSeats(last.eligible, eligible)) last.amount += amount;
    else if (amount > 0) pots.push({ amount, eligible });
    prev = level;
  }
  // Chips from folded players above the top live level (rare) join the last pot.
  const extra = contribs.reduce((s, c) => s + Math.max(0, c.amount - prev), 0);
  if (extra > 0) {
    if (pots.length) pots[pots.length - 1].amount += extra;
    else pots.push({ amount: extra, eligible: [] });
  }
  return pots;
}

function sameSeats(a: number[], b: number[]) {
  return a.length === b.length && a.every((s, i) => s === b[i]);
}

/**
 * Seats in clockwise order, starting with the first seat after `after`.
 * Used for action order and for who gets odd chips (first seats left of the button).
 */
export function clockwiseFrom(seats: number[], after: number): number[] {
  const sorted = [...seats].sort((a, b) => a - b);
  const i = sorted.findIndex(s => s > after);
  return i < 0 ? sorted : sorted.slice(i).concat(sorted.slice(0, i));
}

/** Split `amount` between winners. Odd chips go one at a time to winners in `order` (left of the button first). */
export function splitPot(amount: number, winners: number[], order: number[]): Map<number, number> {
  const out = new Map<number, number>();
  if (!winners.length) return out;
  const share = Math.floor(amount / winners.length);
  let odd = amount - share * winners.length;
  const ordered = order.filter(s => winners.includes(s));
  for (const s of ordered) {
    out.set(s, share + (odd > 0 ? 1 : 0));
    if (odd > 0) odd--;
  }
  return out;
}
