// Computer players ("bots") for testing and for filling a short table. Simple and readable, not strong.
// How a bot decides:
//  1. Win chance: deal the opponents still in the hand random cards, finish the board, and see who wins.
//     Repeat a few hundred times. (Bots do not read bets: they treat every opponent as holding a random hand.)
//  2. Compare that with a fair share (1 / players in the hand) and with the price of calling (pot odds).
//  3. Bet or raise strong hands, call when the price is right, fold the rest, and bluff now and then.
import { type Card, fullDeck, rankOf, suitOf } from "./cards.ts";
import { makeEquityJob } from "./equity.ts";
import { Cat, type Variant, bestHand, holeCount } from "./evaluate.ts";
import type { Action, Legal } from "./hand.ts";

export interface BotSpot {
  variant: Variant;
  hole: Card[];
  board: Card[];
  /** Opponents who have not folded. */
  opponents: number;
  /** All chips in the middle, including bets on this street. */
  pot: number;
  legal: Legal;
  /** Highest bet on this street. */
  currentBet: number;
  /** Chips behind (not yet bet). */
  stack: number;
}

/** Chance of winning (ties count as a share) against `opponents` random hands. */
export function winChance(
  variant: Variant, hole: Card[], board: Card[], opponents: number, trials = 250, random: () => number = Math.random,
): number {
  if (opponents <= 0) return 1;
  const used = new Set([...hole, ...board]);
  const rest = fullDeck().filter(c => !used.has(c));
  const k = holeCount(variant);
  const need = opponents * k;
  let total = 0;
  for (let t = 0; t < trials; t++) {
    for (let j = 0; j < need; j++) {
      const x = j + Math.floor(random() * (rest.length - j));
      [rest[j], rest[x]] = [rest[x], rest[j]];
    }
    const holes = [hole];
    for (let o = 0; o < opponents; o++) holes.push(rest.slice(o * k, o * k + k));
    const job = makeEquityJob(variant, holes, board, random);
    job.simulate(1); // finishes the board once (or just scores it on the river)
    total += job.result()[0];
  }
  return total / trials;
}

/** Thresholds, as multiples of a fair share of the pot. */
export const BOT_STYLE = {
  /** Bet this strong a hand most of the time. */
  valueBet: 1.6,
  /** Sometimes bet a hand this good. */
  thinBet: 1.2,
  /** Raise a bet with a hand this strong. */
  raise: 2.0,
  /** Bet with nothing this often when checked to. */
  bluff: 0.08,
  /** Extra win chance wanted over the pot odds before calling. */
  callMargin: 0.03,
  /** More margin when the call is over half of the stack. */
  bigCallMargin: 0.07,
};

export function botDecide(s: BotSpot, random: () => number = Math.random, equity?: number): Action {
  const { legal } = s;
  const eq = equity ?? winChance(s.variant, s.hole, s.board, s.opponents, 250, random);
  const rel = eq * (s.opponents + 1); // 1 = an average hand among the players still in
  const toCall = legal.call;
  const S = BOT_STYLE;

  /** Raise (or bet) to the current bet plus `frac` of the pot after calling; shove when little would be left. */
  const sized = (frac: number): Action | null => {
    const r = legal.raise;
    if (!r) return null;
    const potAfter = s.pot + toCall;
    let to = Math.round(s.currentBet + frac * potAfter);
    if (r.max - to < potAfter / 2) to = r.max;
    to = Math.max(r.min, Math.min(r.max, to));
    return { type: "raise", to };
  };

  if (legal.check) {
    let bet: Action | null = null;
    if (rel >= S.valueBet && random() < 0.85) bet = sized(0.6 + random() * 0.2);
    else if (rel >= S.thinBet && random() < 0.45) bet = sized(0.5);
    else if (random() < S.bluff) bet = sized(0.5);
    return bet ?? { type: "check" };
  }

  if (rel >= S.raise && random() < 0.55) {
    const r = sized(0.8);
    if (r) return r;
  }
  const odds = toCall / (s.pot + toCall);
  const margin = S.callMargin + (toCall > s.stack / 2 ? S.bigCallMargin : 0);
  if (eq >= odds + margin) return { type: "call" };
  if (odds < 0.15 && random() < 0.15) return { type: "call" }; // cheap look now and then
  return { type: "fold" };
}

/** Run it twice: bots usually agree. */
export const botVote = (random: () => number = Math.random) => random() < 0.7;

// ---------------- basic strategy (practice table) ----------------
// A fixed, readable strategy instead of simulations: a starting-hand chart before the flop, then
// bet or call by how good the made hand is (and draws at a fair price). No reads, no memory.

export interface BasicSpot extends BotSpot {
  bigBlind: number;
}

/** Starting hand group for Hold'em: 1 premium, 2 strong, 3 playable, 4 fold. */
export function startingGroup(hole: Card[]): 1 | 2 | 3 | 4 {
  const [a, b] = [rankOf(hole[0]), rankOf(hole[1])].sort((x, y) => y - x);
  const suited = suitOf(hole[0]) === suitOf(hole[1]);
  if (a === b) return a >= 12 ? 1 : a >= 9 ? 2 : 3;
  if (a === 14 && b === 13) return 1;
  if (a === 14 && b === 12) return 2;
  if (suited && ((a === 14 && b === 11) || (a === 13 && b === 12))) return 2;
  if (suited && a === 14) return 3;
  if (suited && a >= 10 && b >= 10) return 3; // KJs, KTs, QJs, QTs, JTs
  if (suited && a - b === 1 && b >= 4) return 3; // 54s up to T9s
  if (!suited && a >= 11 && b >= 10) return 3; // AJo, ATo, KQo, KJo, QJo ...
  return 4;
}

/** How good the made hand is, counting only what the hole cards add to the board: 0 nothing ... 3 very strong. */
export function madeStrength(hole: Card[], board: Card[]): 0 | 1 | 2 | 3 {
  const v = bestHand("NLH", hole, board);
  const counts = new Map<number, number>();
  for (const c of board) counts.set(rankOf(c), (counts.get(rankOf(c)) ?? 0) + 1);
  const multi = [...counts.values()].sort((x, y) => y - x);
  const boardCat = multi[0] >= 3 ? Cat.Trips : multi[0] === 2 ? (multi[1] === 2 ? Cat.TwoPair : Cat.Pair) : Cat.HighCard;
  if (v.cat >= Cat.Straight || v.cat - boardCat >= 2) return 3;
  if (v.cat <= boardCat) return 0;
  const top = Math.max(...board.map(rankOf));
  const hr = hole.map(rankOf);
  const overpair = hr[0] === hr[1] && hr[0] > top;
  const topPair = hr.includes(top);
  return v.cat >= Cat.TwoPair || overpair || topPair ? 2 : 1;
}

/** Four to a flush or an open-ended straight, using a hole card (not on the river). */
export function hasDraw(hole: Card[], board: Card[]): boolean {
  if (board.length >= 5) return false;
  const all = [...hole, ...board];
  for (const s of new Set(hole.map(suitOf))) if (all.filter(c => suitOf(c) === s).length === 4) return true;
  // Open-ended: four in a row with a free rank at both ends (2-5 up to T-K).
  const ranks = new Set(all.map(rankOf));
  const holeRanks = hole.map(rankOf);
  for (let lo = 2; lo <= 10; lo++) {
    const run = [lo, lo + 1, lo + 2, lo + 3];
    if (run.every(r => ranks.has(r)) && run.some(r => holeRanks.includes(r))) return true;
  }
  return false;
}

export function basicDecide(s: BasicSpot, random: () => number = Math.random): Action {
  if (s.variant !== "NLH") return botDecide(s, random);
  const { legal, bigBlind: bb } = s;
  const toCall = legal.call;
  const r = legal.raise;
  const raiseTo = (to: number): Action | null => {
    if (!r) return null;
    let x = Math.round(to);
    if (r.max - x < r.max * 0.3) x = r.max; // little would be left: all in
    return { type: "raise", to: Math.max(r.min, Math.min(r.max, x)) };
  };
  const passive: Action = legal.check ? { type: "check" } : { type: "fold" };
  const call: Action = { type: "call" };
  const behind = s.stack; // chips not yet bet

  if (s.board.length === 0) {
    const g = startingGroup(s.hole);
    const opened = s.currentBet > bb;
    if (!opened) {
      if (g <= 2 || (g === 3 && random() < 0.6)) return raiseTo(bb * 3) ?? (legal.check ? passive : call);
      if (g === 3) return legal.check ? passive : call;
      return passive;
    }
    if (g === 1) return raiseTo(s.currentBet * 3) ?? call;
    if (g === 2) return toCall <= behind * 0.15 ? call : (s.hole[0][0] === s.hole[1][0] && toCall <= behind * 0.35 ? call : passive);
    if (g === 3) return toCall <= behind * 0.06 && s.currentBet <= bb * 4 ? call : passive;
    return passive;
  }

  const m = madeStrength(s.hole, s.board);
  const draw = hasDraw(s.hole, s.board);
  const potBet = (f: number) => raiseTo(s.currentBet + f * (s.pot + toCall));
  if (legal.check) {
    if (m === 3) return potBet(0.66) ?? passive;
    if (m === 2 && random() < 0.75) return potBet(0.5) ?? passive;
    if (m === 1 && random() < 0.3) return potBet(0.33) ?? passive;
    if (draw && random() < 0.35) return potBet(0.33) ?? passive;
    if (random() < 0.08) return potBet(0.33) ?? passive;
    return passive;
  }
  const odds = toCall / (s.pot + toCall);
  const betVsPot = toCall / Math.max(1, s.pot - toCall);
  if (m === 3) return random() < 0.6 ? potBet(0.8) ?? call : call;
  if (m === 2) return betVsPot <= 1.1 || toCall <= behind * 0.4 ? call : passive;
  if (m === 1) return betVsPot <= 0.55 && toCall <= behind * 0.25 ? call : passive;
  if (draw) return odds <= 0.27 ? call : passive;
  return passive;
}
