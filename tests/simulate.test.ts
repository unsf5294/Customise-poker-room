// Plays thousands of hands with random-action bots and every table option mixed in.
// After every hand the chips must add up exactly and the hand must have finished.
import { describe, expect, it } from "vitest";
import { Hand, type HandConfig } from "../src/engine/hand.ts";
import { type Variant, holeCount } from "../src/engine/evaluate.ts";
import { clockwiseFrom } from "../src/engine/pots.ts";

const pick = <T>(a: T[]) => a[Math.floor(Math.random() * a.length)];
const rint = (lo: number, hi: number) => lo + Math.floor(Math.random() * (hi - lo + 1));

function randomConfig(): HandConfig {
  const variant = pick<Variant>(["NLH", "NLH", "PLO4", "PLO5"]);
  const maxPlayers = Math.min(10, Math.floor((52 - 5) / holeCount(variant)));
  const n = rint(2, maxPlayers);
  const seats = [...Array(10).keys()].sort(() => Math.random() - 0.5).slice(0, n).sort((a, b) => a - b);
  const bb = pick([2, 2, 4, 10]);
  const players = seats.map(seat => ({ seat, id: `p${seat}`, stack: rint(1, 400) }));
  const button = pick(seats);
  const bbSeat = n === 2 ? clockwiseFrom(seats, button)[0] : clockwiseFrom(seats, button)[1];
  return {
    variant, smallBlind: bb / 2, bigBlind: bb, button, players,
    ante: Math.random() < 0.3 ? rint(1, 3) : 0,
    bombPotAnte: Math.random() < 0.1 ? rint(1, 10) : 0,
    straddleSeat: Math.random() < 0.3 ? clockwiseFrom(seats, bbSeat)[0] : null,
    runItTwice: Math.random() < 0.5,
  };
}

function playRandom(hand: Hand) {
  let steps = 0;
  while (!hand.isOver) {
    if (++steps > 1000) throw new Error("Hand did not finish");
    if (hand.phase === "ritVote") {
      const voter = hand.live.find(p => !(p.seat in hand.ritVotes));
      if (!voter || Math.random() < 0.1) hand.resolveRunItTwice(); // vote clock ran out
      else hand.voteRunItTwice(voter.seat, Math.random() < 0.6);
      continue;
    }
    const seat = hand.actor;
    if (seat == null) throw new Error(`No actor in phase ${hand.phase}`);
    const l = hand.legal(seat)!;
    const r = Math.random();
    if (r < 0.05) hand.timeout(seat);
    else if (r < 0.2 && !l.check) hand.act(seat, { type: "fold" });
    else if (r < 0.55 && l.raise) {
      const to = Math.random() < 0.3 ? l.raise.max : rint(l.raise.min, l.raise.max);
      hand.act(seat, { type: "raise", to });
    } else hand.act(seat, l.check ? { type: "check" } : { type: "call" });
  }
}

describe("random bot simulation", () => {
  it("12,000 hands: chips always add up, every hand finishes", () => {
    const counts = { showdowns: 0, rit: 0, bomb: 0, straddle: 0, plo: 0, sidePots: 0 };
    for (let i = 0; i < 12000; i++) {
      const cfg = randomConfig();
      const before = cfg.players.reduce((s, p) => s + p.stack, 0);
      const hand = new Hand(cfg);
      try {
        playRandom(hand);
      } catch (e) {
        throw new Error(`${(e as Error).message}\nconfig: ${JSON.stringify(cfg)}\nevents: ${JSON.stringify(hand.events)}`);
      }
      const after = hand.players.reduce((s, p) => s + p.stack, 0);
      expect(after, JSON.stringify(cfg)).toBe(before);
      const res = hand.result!;
      const paid = Object.values(res.payouts).reduce((s, v) => s + v, 0);
      expect(paid).toBe(hand.potTotal);
      for (const p of hand.players) {
        expect(p.stack).toBeGreaterThanOrEqual(0);
        expect(Number.isInteger(p.stack)).toBe(true);
      }
      if (res.showdown) counts.showdowns++;
      if (res.boards.length === 2) counts.rit++;
      if (hand.isBombPot) counts.bomb++;
      if (hand.straddleSeat != null) counts.straddle++;
      if (cfg.variant !== "NLH") counts.plo++;
      if (new Set(res.pots.map(p => p.eligible.join())).size > 1) counts.sidePots++;
    }
    // Make sure the random mix actually exercised each feature.
    for (const [k, v] of Object.entries(counts)) expect(v, k).toBeGreaterThan(50);
    console.log("simulation coverage:", counts);
  });
});
