import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { basicDecide, hasDraw, madeStrength, startingGroup } from "../src/engine/bot.ts";
import { Hand } from "../src/engine/hand.ts";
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

  it("the default Sit & Go levels", () => {
    const L = standardLevels();
    expect(L.map(l => [l.smallBlind, l.bigBlind, l.ante])).toEqual([
      [10, 20, 0], [15, 30, 0], [15, 30, 30], [20, 40, 40], [25, 50, 50], [30, 60, 60],
      [35, 70, 70], [40, 80, 80], [50, 100, 100], [60, 120, 120], [75, 150, 150],
    ]);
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

describe("practice table", () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it("has 2 bots that wait for a person, seats people at once, and plays", () => {
    const room = Room.practice();
    expect(room.settings.maxSeats).toBe(9);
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

    // Leave for good: the seat is freed and the bots stop.
    room.disconnect(me.id);
    vi.advanceTimersByTime(PRACTICE.idleMs + 60_000);
    expect(room.players.some(p => p.id === me.id)).toBe(false);
    const n = room.handNumber;
    vi.advanceTimersByTime(60_000);
    expect(room.handNumber).toBe(n);
    room.dispose();
  });
});
