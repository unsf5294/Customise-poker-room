import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { basicDecide, hasDraw, madeStrength, startingGroup } from "../src/engine/bot.ts";
import { Hand } from "../src/engine/hand.ts";
import { stackedDeck } from "./helpers.ts";
import type { Legal } from "../src/engine/hand.ts";
import { PRACTICE, Room } from "../src/server/room.ts";
import { viewFor } from "../src/server/view.ts";
import { standardLevels } from "../src/shared/protocol.ts";

const h = (s: string) => s.split(" ");
function seeded(seed: number) {
  let s = seed >>> 0;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 0x100000000);
}

describe("big blind ante", () => {
  it("only the big blind pays the ante, after the blinds", () => {
    const hand = new Hand({
      variant: "NLH", smallBlind: 15, bigBlind: 30, ante: 30, bbAnte: true, button: 0,
      players: [0, 1, 2, 3].map(seat => ({ seat, id: `p${seat}`, stack: 1000 })),
    });
    const posts = hand.events.filter(e => e.t === "post");
    expect(posts.map(e => e.t === "post" && [e.seat, e.kind, e.amount])).toEqual([[1, "sb", 15], [2, "bb", 30], [2, "ante", 30]]);
    expect(hand.potTotal).toBe(75);
    expect(hand.p(2).streetBet).toBe(30); // the ante is dead money, not part of the bet
  });

  it("a short big blind posts the blind first", () => {
    const hand = new Hand({
      variant: "NLH", smallBlind: 15, bigBlind: 30, ante: 30, bbAnte: true, button: 0,
      players: [{ seat: 0, id: "a", stack: 1000 }, { seat: 1, id: "b", stack: 1000 }, { seat: 2, id: "c", stack: 40 }],
    });
    expect(hand.p(2).streetBet).toBe(30);
    expect(hand.p(2).total).toBe(40);
    expect(hand.p(2).allIn).toBe(true);
  });

  it("the ante is dead money in the main pot, never a side pot of its own (hand 27)", () => {
    // 0 button, 1 SB, 2 BB, 3 UTG. UTG raises, BB calls; BB bets the river, UTG raises, BB calls and loses.
    const deck = stackedDeck(0, { 0: h("Kc 9d"), 1: h("7s Ts"), 2: h("2h 3h"), 3: h("6s 8s") }, h("Js 2d Ks Kd 9s"));
    const hand = new Hand({
      variant: "NLH", smallBlind: 15, bigBlind: 30, ante: 30, bbAnte: true, button: 0, deck,
      players: [0, 1, 2, 3].map(seat => ({ seat, id: `p${seat}`, stack: 3000 })),
    });
    hand.act(3, { type: "raise", to: 60 }); hand.act(0, { type: "fold" }); hand.act(1, { type: "fold" }); hand.act(2, { type: "call" });
    for (let i = 0; i < 2; i++) { hand.act(2, { type: "check" }); hand.act(3, { type: "check" }); }
    hand.act(2, { type: "raise", to: 30 }); hand.act(3, { type: "raise", to: 368 }); hand.act(2, { type: "call" });
    expect(hand.result!.payouts).toEqual({ 3: 901 });
    expect(hand.result!.pots).toHaveLength(1);
  });

  it("a player all in for less than a big blind can still win the whole ante", () => {
    // UTG (seat 3) is all in for 20; the BB checks; UTG wins the main pot: 20 + 20 + SB 15 + ante 30.
    const deck = stackedDeck(0, { 0: h("7c 2d"), 1: h("8c 3d"), 2: h("9c 4d"), 3: h("As Ah") }, h("Kd Qs 5h 6c Jd"));
    const hand = new Hand({
      variant: "NLH", smallBlind: 15, bigBlind: 30, ante: 30, bbAnte: true, button: 0, deck,
      players: [{ seat: 0, id: "a", stack: 1000 }, { seat: 1, id: "b", stack: 1000 }, { seat: 2, id: "c", stack: 1000 }, { seat: 3, id: "d", stack: 20 }],
    });
    expect(hand.pots(true)).toEqual([{ amount: 30, eligible: [0, 1, 2, 3] }]);
    hand.act(3, { type: "call" }); hand.act(0, { type: "fold" }); hand.act(1, { type: "fold" }); hand.act(2, { type: "check" });
    expect(hand.result!.payouts).toEqual({ 3: 85 });
    expect(hand.p(2).stack).toBe(950); // the uncalled 10 of its blind comes back; the ante does not
  });

  it("a short big blind fills the blind first, and the ante it did post goes to the main pot", () => {
    // BB (seat 2) has 40: blind 30, ante 10. UTG calls, others fold, BB loses at showdown.
    const deck = stackedDeck(0, { 0: h("7c 2d"), 1: h("8c 3d"), 2: h("9c 4d"), 3: h("As Ah") }, h("Kd Qs 5h 6c Jd"));
    const hand = new Hand({
      variant: "NLH", smallBlind: 15, bigBlind: 30, ante: 30, bbAnte: true, button: 0, deck,
      players: [{ seat: 0, id: "a", stack: 1000 }, { seat: 1, id: "b", stack: 1000 }, { seat: 2, id: "c", stack: 40 }, { seat: 3, id: "d", stack: 1000 }],
    });
    hand.act(3, { type: "call" }); hand.act(0, { type: "fold" }); hand.act(1, { type: "fold" });
    expect(hand.result!.payouts).toEqual({ 3: 85 }); // 30 + 30 + 15 + 10: the BB is knocked out, keeping nothing
  });

  it("the default Sit & Go levels", () => {
    const L = standardLevels();
    expect(L.map(l => [l.smallBlind, l.bigBlind, l.ante])).toEqual([
      [10, 20, 0], [15, 30, 0], [15, 30, 30], [20, 40, 40], [25, 50, 50], [30, 60, 60],
      [35, 70, 70], [40, 80, 80], [50, 100, 100], [60, 120, 120], [75, 150, 150], [150, 300, 300], [300, 600, 600],
    ]);
    expect(L.map(l => l.minutes)).toEqual([3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 20, 20]);
  });
});

describe("basic strategy bot", () => {
  it("groups starting hands and rates made hands and draws", () => {
    expect(startingGroup(h("As Ah"))).toBe(1);
    expect(startingGroup(h("Kd As"))).toBe(1);
    expect(startingGroup(h("Ts Th"))).toBe(2);
    expect(startingGroup(h("8s 7s"))).toBe(3);
    expect(startingGroup(h("7c 2d"))).toBe(4);
    expect(madeStrength(h("As Kd"), h("Ah 7c 2d"))).toBe(2); // top pair
    expect(madeStrength(h("7s 7d"), h("Ah 7c 2d"))).toBe(3); // set
    expect(madeStrength(h("9s 8d"), h("Ah 7c 7d"))).toBe(0); // the board's pair only
    expect(madeStrength(h("3s 3d"), h("Ah Kc 7d"))).toBe(1); // small pair
    expect(hasDraw(h("Ah Kh"), h("7h 2h 9c"))).toBe(true);
    expect(hasDraw(h("9s 8d"), h("7h 6c 2d"))).toBe(true);
    expect(hasDraw(h("9s 8d"), h("7h 6c 2d Kc Qs"))).toBe(false);
  });

  const legal = (call: number, min: number, max: number): Legal => ({ fold: true, check: call === 0, call, raise: { min, max } });
  it("raises good hands, folds trash, and stays legal", () => {
    const r = seeded(5);
    for (let i = 0; i < 40; i++) {
      const open = basicDecide({ variant: "NLH", hole: h("As Ad"), board: [], opponents: 2, pot: 30, legal: legal(20, 40, 2000), currentBet: 20, stack: 2000, bigBlind: 20 }, r);
      expect(open).toEqual({ type: "raise", to: 60 });
      const trash = basicDecide({ variant: "NLH", hole: h("7c 2d"), board: [], opponents: 2, pot: 90, legal: legal(60, 100, 2000), currentBet: 60, stack: 2000, bigBlind: 20 }, r);
      expect(trash.type).toBe("fold");
      const set = basicDecide({ variant: "NLH", hole: h("7s 7d"), board: h("Ah 7c 2d"), opponents: 1, pot: 200, legal: legal(0, 20, 1500), currentBet: 0, stack: 1500, bigBlind: 20 }, r);
      expect(set.type).toBe("raise");
      if (set.type === "raise") { expect(set.to).toBeGreaterThanOrEqual(20); expect(set.to).toBeLessThanOrEqual(1500); }
    }
  });
});

describe("practice game", () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it("is a 3-seat table with 2 bots that wait for the person, seats them at once, and plays", () => {
    const room = Room.practice();
    expect(room.settings.maxSeats).toBe(3);
    expect(room.players.filter(p => p.bot).map(p => p.seat)).toEqual(PRACTICE.bots);
    vi.advanceTimersByTime(30_000);
    expect(room.hand).toBeNull(); // bots alone do not play

    const me = room.requestSeat(null, { name: "Amy", seat: 0 });
    room.connect(me.id);
    expect(me.status).toBe("seated");
    expect(me.stack).toBe(2000);
    vi.advanceTimersByTime(3000);
    expect(room.hand).not.toBeNull();
    expect(viewFor(room, { admin: false, playerId: me.id }).practice).toBe(true);

    // Play a few hands: fold when it is our turn.
    for (let i = 0; i < 2000 && room.handNumber < 6; i++) {
      if (room.handLive && room.hand!.actor === 0) {
        const l = room.hand!.legal(0)!;
        room.act(me.id, l.check ? { type: "check" } : { type: "fold" });
      }
      vi.advanceTimersByTime(500);
    }
    expect(room.handNumber).toBeGreaterThanOrEqual(6);
    expect(room.ledger).toEqual([]); // play chips: nothing recorded

    // Sitting out stops the bots.
    room.setSittingOut(me.id, true);
    for (let i = 0; i < 200 && room.handLive; i++) {
      if (room.hand!.actor === 0) room.act(me.id, { type: "fold" });
      vi.advanceTimersByTime(500);
    }
    const n = room.handNumber;
    vi.advanceTimersByTime(60_000);
    expect(room.handNumber).toBe(n);
    room.dispose();
  });
});
