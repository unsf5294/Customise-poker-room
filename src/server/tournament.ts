// Sit & go helpers: blind level by clock, prizes, and finishing places. Pure functions.
import type { BlindLevel } from "../shared/protocol.ts";

/** Which level the clock is in, and how long until it ends (null on the last level, which never ends). */
export function levelAt(levels: BlindLevel[], elapsedMs: number): { index: number; leftMs: number | null } {
  let end = 0;
  for (let i = 0; i < levels.length; i++) {
    end += levels[i].minutes * 60_000;
    if (elapsedMs < end || i === levels.length - 1) {
      return { index: i, leftMs: i === levels.length - 1 ? null : end - elapsedMs };
    }
  }
  return { index: 0, leftMs: null };
}

/** Prize for each paid place. Rounded down; the leftover chips go to 1st. Places beyond the field are dropped. */
export function prizesFor(pool: number, percents: number[], entrants: number): number[] {
  const paid = percents.slice(0, Math.max(1, entrants));
  const total = paid.reduce((a, b) => a + b, 0) || 1;
  const prizes = paid.map(p => Math.floor((pool * p) / total));
  prizes[0] += pool - prizes.reduce((a, b) => a + b, 0);
  return prizes;
}

/**
 * Places for players knocked out in the same hand. `aliveBefore` is how many were still in before the hand.
 * Whoever started the hand with more chips finishes higher.
 */
export function placesFor(aliveBefore: number, busted: { id: string; startStack: number; seat: number }[]) {
  const order = [...busted].sort((a, b) => b.startStack - a.startStack || a.seat - b.seat);
  const best = aliveBefore - busted.length + 1;
  return order.map((b, i) => ({ id: b.id, place: best + i }));
}
