import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { botDecide, winChance } from "../src/engine/bot.ts";
import type { Legal } from "../src/engine/hand.ts";
import { Room, RoomError, TIMING } from "../src/server/room.ts";
import { viewFor } from "../src/server/view.ts";

const code = (fn: () => unknown) => {
  try { fn(); } catch (e) { return (e as RoomError).code; }
  return null;
};
/** Repeatable random numbers. */
function seeded(seed: number) {
  let s = seed >>> 0;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 0x100000000);
}

describe("bot decisions", () => {
  it("rates hands sensibly", () => {
    const r = seeded(1);
    expect(winChance("NLH", ["As", "Ah"], [], 1, 2000, r)).toBeGreaterThan(0.8);
    expect(winChance("NLH", ["7c", "2d"], [], 1, 2000, r)).toBeLessThan(0.4);
    expect(winChance("NLH", ["As", "Ks"], ["Qs", "Js", "Ts"], 3, 200, r)).toBe(1); // royal flush
    expect(winChance("PLO4", ["As", "Ah", "Ks", "Kh"], [], 1, 1000, r)).toBeGreaterThan(0.6);
  });

  const facing = (call: number, raise: Legal["raise"] = { min: 40, max: 200 }): Legal => ({ fold: true, check: false, call, raise });
  const checkable: Legal = { fold: true, check: true, call: 0, raise: { min: 10, max: 200 } };

  it("bets strong hands, folds trash to a big bet, and only makes legal moves", () => {
    const r = seeded(7);
    let bets = 0, folds = 0;
    for (let i = 0; i < 50; i++) {
      const a = botDecide({ variant: "NLH", hole: ["As", "Ad"], board: ["Ac", "7h", "2s"], opponents: 1, pot: 40, legal: checkable, currentBet: 0, stack: 200 }, r);
      if (a.type === "raise") { bets++; expect(a.to).toBeGreaterThanOrEqual(10); expect(a.to).toBeLessThanOrEqual(200); }
      const b = botDecide({ variant: "NLH", hole: ["7c", "2d"], board: ["As", "Kh", "Qd"], opponents: 1, pot: 140, legal: facing(100), currentBet: 100, stack: 200 }, r);
      if (b.type === "fold") folds++;
    }
    expect(bets).toBeGreaterThan(30);
    expect(folds).toBeGreaterThan(45);
  });

  it("calls when the price is right and never raises when raising is not allowed", () => {
    const r = seeded(3);
    for (let i = 0; i < 30; i++) {
      // Flush draw plus overcards, cheap call: should continue.
      const a = botDecide({ variant: "NLH", hole: ["Ah", "Kh"], board: ["7h", "2h", "9c"], opponents: 1, pot: 100, legal: facing(10, null), currentBet: 10, stack: 200 }, r);
      expect(a.type).toBe("call");
    }
  });
});

describe("bots at the table", () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it("the host adds bots to free seats; errors when full or the tournament has started", () => {
    const room = Room.create({ maxSeats: 3, defaultBuyIn: 150 });
    const human = room.requestSeat(null, { name: "Amy", seat: 0, amount: 100 });
    const a = room.addBot();
    const b = room.addBot();
    expect(a).toMatchObject({ seat: 1, status: "seated", stack: 150, bot: true });
    expect(b.seat).toBe(2);
    expect(a.name).not.toBe(b.name);
    expect(code(() => room.addBot())).toBe("tableFull");
    room.rejectSeat(human.id);
    expect(code(() => room.addBot(2))).toBe("seatTaken");
    expect(room.addBot(0).seat).toBe(0);
    const v = viewFor(room, { admin: true, playerId: null });
    expect(v.seats.map(s => s?.bot)).toEqual([true, true, true]);
    expect(v.seats.every(s => s?.connected)).toBe(true);

    const t = Room.create({ mode: "tournament" });
    t.addBot(); t.addBot();
    t.start();
    expect(code(() => t.addBot())).toBe("tournamentStarted");
  });

  it("bots play many hands by themselves, chips add up, nobody times out, and broke bots buy back in", () => {
    const room = Room.create({ maxSeats: 6, defaultBuyIn: 100, straddle: true, runItTwice: true, bombPotEvery: 7, sevenDeuce: 5, standUp: 10, ante: 1 });
    for (let i = 0; i < 5; i++) room.addBot();
    room.start();
    for (let i = 0; i < 12000 && room.handNumber < 150; i++) {
      vi.advanceTimersByTime(1000);
      if (!room.handLive) {
        const nets = room.ledgerRows().reduce((s, r) => s + r.net, 0);
        expect(nets).toBe(0);
      }
    }
    expect(room.handNumber).toBeGreaterThanOrEqual(150);
    expect(room.chat.some(m => m.sys?.key === "timedOut")).toBe(false);
    expect(room.players.every(p => !p.sittingOut)).toBe(true);
  }, 60_000);

  it("waits for a human, and pausing stops the bots", () => {
    const room = Room.create();
    const h = room.requestSeat(null, { name: "Amy", seat: 0, amount: 100 });
    room.approveSeat(h.id);
    room.addBot(); room.addBot();
    room.start();
    let humanTurns = 0;
    for (let i = 0; i < 3000 && room.handNumber < 20; i++) {
      vi.advanceTimersByTime(500);
      const hd = room.hand;
      if (room.handLive && hd!.actor != null && hd!.p(hd!.actor).id === h.id) {
        humanTurns++;
        room.act(h.id, hd!.legal(hd!.actor)!.check ? { type: "check" } : { type: "call" });
      }
    }
    expect(room.handNumber).toBeGreaterThanOrEqual(20);
    expect(humanTurns).toBeGreaterThan(5);

    // Pause on a bot's turn: nothing moves until the host resumes.
    for (let i = 0; i < 100; i++) {
      const hd = room.hand;
      if (room.handLive && hd!.actor != null && hd!.p(hd!.actor).id !== h.id) break;
      if (room.handLive && hd!.actor != null) room.act(h.id, hd!.legal(hd!.actor)!.check ? { type: "check" } : { type: "call" });
      vi.advanceTimersByTime(200);
    }
    room.pause();
    const events = room.hand!.events.length;
    vi.advanceTimersByTime(TIMING.botMax * 5);
    expect(room.hand!.events.length).toBe(events);
    room.resume();
    vi.advanceTimersByTime(TIMING.botMax + 10);
    expect(room.hand!.events.length).toBeGreaterThan(events);
  });

  it("removing a bot cashes it out", () => {
    const room = Room.create();
    const b = room.addBot();
    room.kick(b.id);
    expect(b.status).toBe("spectator");
    expect(room.ledgerRows()[0]).toMatchObject({ buyIn: 200, cashOut: 200, net: 0 });
  });

  it("a Sit & Go of bots plays to a winner", () => {
    const room = Room.create({ mode: "tournament", variant: "PLO4" });
    for (let i = 0; i < 4; i++) room.addBot();
    room.start();
    for (let i = 0; i < 20000 && room.tourney!.status !== "finished"; i++) vi.advanceTimersByTime(5000);
    expect(room.tourney!.status).toBe("finished");
    expect(room.tourney!.results.map(r => r.place).sort()).toEqual([1, 2, 3, 4]);
  }, 60_000);
});
