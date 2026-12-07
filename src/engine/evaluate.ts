// Hand evaluation. Ported from the Flip Engine page, where it was cross-checked
// against an independent Python evaluator on tens of thousands of hands.
import { type Card, toInt } from "./cards.ts";

export const Cat = {
  HighCard: 0, Pair: 1, TwoPair: 2, Trips: 3, Straight: 4,
  Flush: 5, FullHouse: 6, Quads: 7, StraightFlush: 8,
} as const;
export type Cat = (typeof Cat)[keyof typeof Cat];

/** Number of tiebreak ranks that follow the category, per category. */
const TIEBREAK_LEN = [5, 4, 3, 3, 1, 5, 2, 2, 1];

export interface HandValue {
  /** Bigger is better; equal means a tie. */
  score: number;
  cat: Cat;
  /** Tiebreak ranks after the category, e.g. pair of 8s with A K 5 = [8, 14, 13, 5]. */
  ranks: number[];
  /** The five cards that make the hand. */
  five: Card[];
}

// ---------- fast scorer (no allocations; used for showdowns and equity) ----------
const CNT = new Int8Array(15);
const SM = new Int32Array(4);
const KK = [0, 0, 0, 0, 0];

const enc = (a: number, b = 0, c = 0, d = 0, e = 0, f = 0) =>
  (((((a * 16 + b) * 16 + c) * 16 + d) * 16 + e) * 16 + f);

function popcount(x: number) { let c = 0; while (x) { x &= x - 1; c++; } return c; }

function straightHigh(m: number) {
  if (m & (1 << 14)) m |= 2; // Ace also plays low (A-2-3-4-5)
  for (let h = 14; h >= 5; h--) { const w = 31 << (h - 4); if ((m & w) === w) return h; }
  return 0;
}

function kickers(n: number, ex1 = 0, ex2 = 0) {
  let k = 0;
  for (let r = 14; r >= 2 && k < n; r--) if (CNT[r] && r !== ex1 && r !== ex2) KK[k++] = r;
  while (k < 5) KK[k++] = 0;
  return KK;
}

/** Score the best 5-card hand among `len` packed cards (5 to 7). */
export function fastScore(cs: ArrayLike<number>, len = cs.length): number {
  CNT.fill(0); SM.fill(0);
  let rm = 0;
  for (let i = 0; i < len; i++) { const r = cs[i] >> 2; CNT[r]++; SM[cs[i] & 3] |= 1 << r; rm |= 1 << r; }
  let fs = -1;
  for (let s = 0; s < 4; s++) if (popcount(SM[s]) >= 5) fs = s;
  if (fs >= 0) { const h = straightHigh(SM[fs]); if (h) return enc(Cat.StraightFlush, h); }
  let q = 0, t1 = 0, t2 = 0, p1 = 0, p2 = 0;
  for (let r = 14; r >= 2; r--) {
    const n = CNT[r];
    if (n === 4) q = r;
    else if (n === 3) { if (!t1) t1 = r; else if (!t2) t2 = r; }
    else if (n === 2) { if (!p1) p1 = r; else if (!p2) p2 = r; }
  }
  if (q) return enc(Cat.Quads, q, kickers(1, q)[0]);
  if (t1 && (t2 || p1)) return enc(Cat.FullHouse, t1, Math.max(t2, p1));
  if (fs >= 0) {
    let k = 0; const m = SM[fs];
    for (let r = 14; r >= 2 && k < 5; r--) if (m & (1 << r)) KK[k++] = r;
    return enc(Cat.Flush, KK[0], KK[1], KK[2], KK[3], KK[4]);
  }
  const sh = straightHigh(rm);
  if (sh) return enc(Cat.Straight, sh);
  if (t1) { const k = kickers(2, t1); return enc(Cat.Trips, t1, k[0], k[1]); }
  if (p1 && p2) return enc(Cat.TwoPair, p1, p2, kickers(1, p1, p2)[0]);
  if (p1) { const k = kickers(3, p1); return enc(Cat.Pair, p1, k[0], k[1], k[2]); }
  const k = kickers(5);
  return enc(Cat.HighCard, k[0], k[1], k[2], k[3], k[4]);
}

export function decodeScore(score: number): { cat: Cat; ranks: number[] } {
  const digits: number[] = [];
  let s = score;
  for (let i = 0; i < 6; i++) { digits.unshift(s % 16); s = Math.floor(s / 16); }
  const cat = digits[0] as Cat;
  return { cat, ranks: digits.slice(1, 1 + TIEBREAK_LEN[cat]) };
}

// ---------- best hand with the actual five cards ----------
function combos<T>(items: readonly T[], k: number, visit: (pick: T[]) => void) {
  const pick: T[] = [];
  (function walk(start: number) {
    if (pick.length === k) { visit(pick); return; }
    for (let i = start; i <= items.length - (k - pick.length); i++) { pick.push(items[i]); walk(i + 1); pick.pop(); }
  })(0);
}

const FIVE = new Int32Array(5);
function score5(cards: Card[]) {
  for (let i = 0; i < 5; i++) FIVE[i] = toInt(cards[i]);
  return fastScore(FIVE, 5);
}

function fromBest(score: number, five: Card[]): HandValue {
  const { cat, ranks } = decodeScore(score);
  return { score, cat, ranks, five };
}

/** Hold'em: best five of any of the cards (hole + board, 5 to 7 cards). */
export function bestHoldem(cards: Card[]): HandValue {
  if (cards.length < 5) throw new Error("Need at least 5 cards");
  let best = -1, bestFive: Card[] = [];
  combos(cards, 5, five => { const s = score5(five); if (s > best) { best = s; bestFive = five.slice(); } });
  return fromBest(best, bestFive);
}

/** Omaha: exactly two hole cards and exactly three board cards. */
export function bestOmaha(hole: Card[], board: Card[]): HandValue {
  if (board.length < 3 || hole.length < 2) throw new Error("Omaha needs 2+ hole cards and 3+ board cards");
  let best = -1, bestFive: Card[] = [];
  combos(hole, 2, h => combos(board, 3, b => {
    const five = h.concat(b);
    const s = score5(five);
    if (s > best) { best = s; bestFive = five; }
  }));
  return fromBest(best, bestFive);
}

export type Variant = "NLH" | "PLO4" | "PLO5";
export const holeCount = (v: Variant) => (v === "NLH" ? 2 : v === "PLO4" ? 4 : 5);
export const isOmaha = (v: Variant) => v !== "NLH";

export function bestHand(variant: Variant, hole: Card[], board: Card[]): HandValue {
  return isOmaha(variant) ? bestOmaha(hole, board) : bestHoldem(hole.concat(board));
}
