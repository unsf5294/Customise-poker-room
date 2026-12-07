import { describe, expect, it } from "vitest";
import { Hand, type HandConfig } from "../src/engine/hand.ts";
import { stackedDeck } from "./helpers.ts";

const h = (s: string) => s.split(" ");
const base = (over: Partial<HandConfig>): HandConfig => ({
  variant: "NLH", smallBlind: 1, bigBlind: 2, button: 0,
  players: [], ...over,
});
const stacks = (hand: Hand) => Object.fromEntries(hand.players.map(p => [p.seat, p.stack]));
const chips = (hand: Hand) => hand.players.reduce((s, p) => s + p.stack, 0);
function checkDown(hand: Hand) {
  while (!hand.isOver && hand.actor != null) {
    const l = hand.legal(hand.actor)!;
    hand.act(hand.actor, l.check ? { type: "check" } : { type: "call" });
  }
}

describe("blinds and action order", () => {
  it("heads-up: button posts the small blind and acts first preflop, last after the flop", () => {
    const hand = new Hand(base({ button: 0, players: [{ seat: 0, id: "a", stack: 100 }, { seat: 3, id: "b", stack: 100 }] }));
    expect(hand.sbSeat).toBe(0);
    expect(hand.bbSeat).toBe(3);
    expect(hand.actor).toBe(0);
    hand.act(0, { type: "call" });
    expect(hand.actor).toBe(3); // big blind option
    expect(hand.legal(3)!.check).toBe(true);
    expect(hand.legal(3)!.raise).not.toBeNull();
    hand.act(3, { type: "check" });
    expect(hand.phase).toBe("flop");
    expect(hand.actor).toBe(3);
  });

  it("everyone folds to the big blind: the unused part of the big blind comes back", () => {
    const hand = new Hand(base({ players: [0, 1, 2].map(s => ({ seat: s, id: `p${s}`, stack: 100 })) }));
    expect(hand.actor).toBe(0); // UTG is the button when 3-handed
    hand.act(0, { type: "fold" });
    hand.act(1, { type: "fold" });
    expect(hand.isOver).toBe(true);
    expect(stacks(hand)).toEqual({ 0: 100, 1: 99, 2: 101 });
  });

  it("straddle: UTG posts 2x, action starts left of the straddle, straddler gets the option", () => {
    const hand = new Hand(base({ straddleSeat: 3, players: [0, 1, 2, 3].map(s => ({ seat: s, id: `p${s}`, stack: 100 })) }));
    expect(hand.straddleSeat).toBe(3);
    expect(hand.currentBet).toBe(4);
    expect(hand.actor).toBe(0);
    hand.act(0, { type: "call" });
    hand.act(1, { type: "call" });
    hand.act(2, { type: "call" });
    expect(hand.actor).toBe(3);
    expect(hand.legal(3)).toMatchObject({ check: true, raise: { min: 8 } });
  });

  it("bomb pot: everyone antes, no preflop betting, play starts on the flop", () => {
    const hand = new Hand(base({ bombPotAnte: 5, players: [0, 1, 2].map(s => ({ seat: s, id: `p${s}`, stack: 100 })) }));
    expect(hand.phase).toBe("flop");
    expect(hand.board).toHaveLength(3);
    expect(hand.potTotal).toBe(15);
    expect(hand.currentBet).toBe(0);
    expect(hand.actor).toBe(1);
  });
});

describe("raises", () => {
  it("minimum re-raise is the size of the last raise", () => {
    const hand = new Hand(base({ players: [0, 1, 2, 3].map(s => ({ seat: s, id: `p${s}`, stack: 100 })) }));
    expect(hand.actor).toBe(3);
    expect(hand.legal(3)!.raise!.min).toBe(4);
    hand.act(3, { type: "raise", to: 6 });
    expect(hand.legal(0)!.raise!.min).toBe(10);
    expect(() => hand.act(0, { type: "raise", to: 9 })).toThrow();
  });

  it("a short all-in raise does not let players who already acted raise again", () => {
    const hand = new Hand(base({ players: [
      { seat: 0, id: "a", stack: 100 }, { seat: 1, id: "b", stack: 100 }, { seat: 2, id: "c", stack: 13 },
    ] }));
    hand.act(0, { type: "raise", to: 10 });
    hand.act(1, { type: "call" });
    expect(hand.legal(2)!.raise).toEqual({ min: 13, max: 13 }); // all in for less than a full raise
    hand.act(2, { type: "raise", to: 13 });
    expect(hand.actor).toBe(0);
    expect(hand.legal(0)).toMatchObject({ call: 3, raise: null });
    hand.act(0, { type: "call" });
    expect(hand.legal(1)).toMatchObject({ call: 3, raise: null });
  });

  it("a player who has not acted yet may still raise after a short all-in", () => {
    const hand = new Hand(base({ players: [
      { seat: 0, id: "a", stack: 15 }, { seat: 1, id: "b", stack: 100 }, { seat: 2, id: "c", stack: 100 }, { seat: 3, id: "d", stack: 100 },
    ] }));
    hand.act(3, { type: "raise", to: 10 });
    hand.act(0, { type: "raise", to: 15 }); // all in, short
    expect(hand.legal(1)!.raise!.min).toBe(23);
    hand.act(1, { type: "call" });
    hand.act(2, { type: "call" });
    expect(hand.legal(3)).toMatchObject({ call: 5, raise: null });
  });

  it("PLO is pot limit: first raiser can make it 7 with blinds 1/2", () => {
    const hand = new Hand(base({ variant: "PLO4", players: [0, 1, 2].map(s => ({ seat: s, id: `p${s}`, stack: 500 })) }));
    expect(hand.players[0].hole).toHaveLength(4);
    expect(hand.legal(0)!.raise).toEqual({ min: 4, max: 7 });
    hand.act(0, { type: "raise", to: 7 });
    // SB: call 6 more, pot after call = 1+2+7+6 = 16, so max = 7 + 16 = 23
    expect(hand.legal(1)!.raise!.max).toBe(23);
  });

  it("timeout checks when possible, otherwise folds", () => {
    const hand = new Hand(base({ players: [0, 1, 2].map(s => ({ seat: s, id: `p${s}`, stack: 100 })) }));
    hand.timeout(0);
    expect(hand.p(0).folded).toBe(true);
    hand.act(1, { type: "call" });
    hand.timeout(2);
    expect(hand.p(2).folded).toBe(false);
    expect(hand.phase).toBe("flop");
  });
});

describe("showdown and pots", () => {
  it("pays the main pot and side pot to different players and returns the uncalled bet", () => {
    const deck = stackedDeck(3, { 1: h("As Ad"), 2: h("Ks Kd"), 3: h("Qs Qd") }, h("2c 7d 9h Js 4s"));
    const hand = new Hand(base({ button: 3, deck, players: [
      { seat: 1, id: "a", stack: 50 }, { seat: 2, id: "b", stack: 100 }, { seat: 3, id: "c", stack: 200 },
    ] }));
    expect(hand.actor).toBe(3);
    hand.act(3, { type: "raise", to: 200 });
    hand.act(1, { type: "call" });
    hand.act(2, { type: "call" });
    expect(hand.isOver).toBe(true);
    expect(stacks(hand)).toEqual({ 1: 150, 2: 100, 3: 100 });
    expect(hand.result!.pots.map(p => [p.amount, p.winners.map(w => w.seat)])).toEqual([[150, [1]], [100, [2]]]);
    expect(chips(hand)).toBe(350);
  });

  it("splits a tied pot and gives the odd chip to the first winner left of the button", () => {
    const deck = stackedDeck(0, { 0: h("2c 3d"), 1: h("4c 5d"), 2: h("6c 7d") }, h("As Ks Qs Js Ts"));
    const hand = new Hand(base({ ante: 1, deck, players: [0, 1, 2].map(s => ({ seat: s, id: `p${s}`, stack: 100 })) }));
    hand.act(0, { type: "fold" });
    checkDown(hand);
    expect(hand.result!.pots[0].amount).toBe(7);
    expect(hand.result!.payouts).toEqual({ 1: 4, 2: 3 });
  });

  it("run it twice: each board wins half the pot", () => {
    const deck = stackedDeck(0, { 0: h("Ah Ac"), 1: h("Kh Kc") }, h("2c 3d 4h 9s Jc Ks 5d 6h 8s Td"));
    const hand = new Hand(base({ runItTwice: true, deck, players: [{ seat: 0, id: "a", stack: 100 }, { seat: 1, id: "b", stack: 100 }] }));
    hand.act(0, { type: "raise", to: 100 });
    hand.act(1, { type: "call" });
    expect(hand.phase).toBe("ritVote");
    hand.voteRunItTwice(0, true);
    hand.voteRunItTwice(1, true);
    expect(hand.result!.boards).toHaveLength(2);
    expect(hand.result!.payouts).toEqual({ 0: 100, 1: 100 });
  });

  it("run it twice: one 'no' vote runs it once", () => {
    const hand = new Hand(base({ runItTwice: true, players: [{ seat: 0, id: "a", stack: 100 }, { seat: 1, id: "b", stack: 100 }] }));
    hand.act(0, { type: "raise", to: 100 });
    hand.act(1, { type: "call" });
    hand.voteRunItTwice(1, false);
    expect(hand.runs).toBe(1);
    expect(hand.result!.boards).toHaveLength(1);
    expect(chips(hand)).toBe(200);
  });
});
