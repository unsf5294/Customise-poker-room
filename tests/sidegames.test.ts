import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Card } from "../src/engine/cards.ts";
import { Room, TIMING } from "../src/server/room.ts";
import { viewFor } from "../src/server/view.ts";
import { stackedDeck } from "./helpers.ts";

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

const h = (s: string) => s.split(" ");
const actorId = (room: Room) => room.hand!.p(room.hand!.actor!).id;
const chips = (room: Room) => room.players.reduce((a, p) => a + p.stack, 0);

function table(n: number, settings: Record<string, unknown>, decks: (() => Card[]) | null = null) {
  const room = Room.create({ actionTime: 600, ...settings }, decks ? { deck: decks } : {});
  const ps = [...Array(n).keys()].map(i => {
    const p = room.requestSeat(null, { name: `P${i}`, seat: i, amount: 100 });
    room.approveSeat(p.id);
    return p;
  });
  // Next button is the first seat after this one, so seat 0 gets the button.
  room.button = n - 1;
  return { room, ps };
}
const foldAround = (room: Room) => { while (room.handLive) room.act(actorId(room), { type: "fold" }); };
const checkDown = (room: Room) => {
  while (room.handLive) {
    const l = room.hand!.legal(room.hand!.actor!)!;
    room.act(actorId(room), l.check ? { type: "check" } : { type: "call" });
  }
};

describe("bomb pots", () => {
  it("every N hands, and when the host calls one", () => {
    const { room } = table(3, { bombPotEvery: 2, bombPotBB: 3 });
    room.start();
    vi.advanceTimersByTime(TIMING.startDelay);
    expect(room.hand!.isBombPot).toBe(false);
    foldAround(room);
    vi.advanceTimersByTime(TIMING.afterFoldWin);
    expect(room.hand!.isBombPot).toBe(true);
    expect(room.hand!.potTotal).toBe(18); // 3 players x 3 big blinds
    expect(room.hand!.phase).toBe("flop");
    foldAround(room);
    room.callBombPot(true);
    expect(viewFor(room, { playerId: null, admin: false }).bombPotNext).toBe(true);
    vi.advanceTimersByTime(TIMING.afterShowdown);
    expect(room.hand!.isBombPot).toBe(true);
    expect(room.bombNext).toBe(false);
  });
});

describe("straddle", () => {
  it("only when the table allows it and the player under the gun opted in", () => {
    const { room, ps } = table(4, { straddle: true });
    // Button seat 0 -> SB 1, BB 2, UTG 3.
    room.setStraddle(ps[3].id, true);
    room.start();
    vi.advanceTimersByTime(TIMING.startDelay);
    expect(room.hand!.straddleSeat).toBe(3);
    expect(room.hand!.currentBet).toBe(4);
    expect(viewFor(room, { playerId: ps[3].id, admin: false }).you!.straddle).toBe(true);

    const off = table(4, { straddle: false });
    off.room.setStraddle(off.ps[3].id, true);
    off.room.start();
    vi.advanceTimersByTime(TIMING.startDelay);
    expect(off.room.hand!.straddleSeat).toBeNull();
  });
});

describe("7-2 bounty", () => {
  const deck = () => stackedDeck(0, { 0: h("7h 2c"), 1: h("Kd Qc") }, h("7d 7s 2d 9c Jh"));

  it("paid at showdown by everyone else dealt in", () => {
    const { room, ps } = table(2, { sevenDeuce: 5 }, deck);
    room.start();
    vi.advanceTimersByTime(TIMING.startDelay);
    checkDown(room);
    expect(ps[0].stack).toBe(100 + 2 + 5);
    expect(ps[1].stack).toBe(100 - 2 - 5);
    expect(room.chat.at(-1)!.text).toMatch(/7-2/);
    expect(chips(room)).toBe(200);
  });

  it("after a fold win, only once the winner shows; never twice", () => {
    const { room, ps } = table(2, { sevenDeuce: 5 }, deck);
    room.start();
    vi.advanceTimersByTime(TIMING.startDelay);
    room.act(ps[0].id, { type: "raise", to: 6 });
    room.act(ps[1].id, { type: "fold" });
    expect(ps[0].stack).toBe(102);
    room.show(ps[0].id);
    room.show(ps[0].id);
    expect(ps[0].stack).toBe(107);
    expect(ps[1].stack).toBe(93);
  });
});

describe("stand up game", () => {
  it("the last player still standing pays everyone who won a pot", () => {
    const { room, ps } = table(3, { standUp: 10 });
    room.start();
    vi.advanceTimersByTime(TIMING.startDelay);
    // Button 0: everyone folds to the big blind (seat 2), who sits down.
    foldAround(room);
    const v = viewFor(room, { playerId: null, admin: true });
    expect(v.seats.slice(0, 3).map(s => s!.standing)).toEqual([true, true, false]);
    vi.advanceTimersByTime(TIMING.afterFoldWin);
    // Button 1: big blind is seat 0, who sits down; seat 1 is the last one standing.
    foldAround(room);
    expect(room.chat.some(m => m.sys?.key === "standUpPaid")).toBe(true);
    expect(chips(room)).toBe(300);
    // Hand 1: seat 2 wins the blinds (100, 99, 101). Hand 2: seat 0 wins (101, 99, 100). Seat 1 pays 10 to each.
    expect(ps.map(p => p.stack)).toEqual([111, 79, 110]);
    expect(viewFor(room, { playerId: null, admin: true }).seats.slice(0, 3).map(s => s!.standing)).toEqual([true, true, true]);
  });
});
