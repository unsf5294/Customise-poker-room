import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Room, type RoomError, type RoomSnapshot, TIMING } from "../src/server/room.ts";
import { levelAt, placesFor, prizesFor } from "../src/server/tournament.ts";
import { viewFor } from "../src/server/view.ts";

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

const code = (fn: () => unknown) => {
  try { fn(); } catch (e) { return (e as RoomError).code; }
  return null;
};
const actorId = (room: Room) => room.hand!.p(room.hand!.actor!).id;
const LEVELS = [
  { smallBlind: 10, bigBlind: 20, ante: 0, minutes: 1 },
  { smallBlind: 20, bigBlind: 40, ante: 0, minutes: 1 },
  { smallBlind: 50, bigBlind: 100, ante: 10, minutes: 1 },
];

function sng(n: number, extra: Record<string, unknown> = {}) {
  const saves: RoomSnapshot[] = [];
  const room = Room.create({
    mode: "tournament", actionTime: 600, timeBank: 0,
    tournament: { startingStack: 1000, buyIn: 50, levels: LEVELS, payouts: [70, 30] }, ...extra,
  }, { onSave: s => saves.push(structuredClone(s)) });
  const ps = [...Array(n).keys()].map(i => {
    const p = room.requestSeat(null, { name: `P${i}`, seat: i, amount: 99999 });
    room.approveSeat(p.id, 5);
    return p;
  });
  return { room, ps, saves };
}

/** Everyone shoves or calls until the hand ends. */
function allIn(room: Room) {
  while (room.handLive) {
    const h = room.hand!;
    if (h.phase === "runout") { vi.advanceTimersByTime(TIMING.runoutStep); continue; }
    const l = h.legal(h.actor!)!;
    if (l.raise) room.act(actorId(room), { type: "raise", to: l.raise.max });
    else room.act(actorId(room), l.check ? { type: "check" } : { type: "call" });
  }
}

describe("tournament helpers", () => {
  it("finds the level by elapsed time; the last level never ends", () => {
    expect(levelAt(LEVELS, 0)).toEqual({ index: 0, leftMs: 60_000 });
    expect(levelAt(LEVELS, 59_000)).toEqual({ index: 0, leftMs: 1_000 });
    expect(levelAt(LEVELS, 60_000)).toEqual({ index: 1, leftMs: 60_000 });
    expect(levelAt(LEVELS, 10 * 60_000)).toEqual({ index: 2, leftMs: null });
  });

  it("splits the prize pool; leftover chips go to first; short fields pay fewer places", () => {
    expect(prizesFor(1000, [50, 30, 20], 9)).toEqual([500, 300, 200]);
    expect(prizesFor(100, [50, 30, 20], 9)).toEqual([50, 30, 20]);
    expect(prizesFor(101, [50, 30, 20], 9)).toEqual([51, 30, 20]);
    expect(prizesFor(150, [50, 30, 20], 2)).toEqual([94, 56]);
  });

  it("players knocked out together: the bigger starting stack finishes higher", () => {
    expect(placesFor(5, [{ id: "a", startStack: 100, seat: 1 }, { id: "b", startStack: 300, seat: 2 }]))
      .toEqual([{ id: "b", place: 4 }, { id: "a", place: 5 }]);
  });
});

describe("sit & go", () => {
  it("registration: free entry (a fee sent by the host is ignored), fixed starting stack, needs two players", () => {
    const { room, ps } = sng(1); // asks for a 50 entry fee
    expect(room.settings.tournament.buyIn).toBe(0);
    expect(ps[0].stack).toBe(1000);
    expect(room.ledgerRows().every(r => r.buyIn === 0 && r.net === 0)).toBe(true);
    expect(code(() => room.start())).toBe("needTwo");
    room.updateSettings({ tournament: { buyIn: 500 } });
    expect(room.settings.tournament.buyIn).toBe(0);
    room.standUp(ps[0].id);
    expect(room.ledgerRows().every(r => r.buyIn === 0 && r.cashOut === 0)).toBe(true);
  });

  it("blinds rise with the clock, from the next hand; pausing stops the clock", () => {
    const { room, ps } = sng(3);
    room.start();
    vi.advanceTimersByTime(TIMING.startDelay);
    expect(room.hand!.bb).toBe(20);
    expect(code(() => room.requestSeat(null, { name: "Late", seat: 5, amount: 1 }))).toBe("tournamentStarted");
    expect(code(() => room.standUp(ps[0].id))).toBe("inTournament");
    vi.advanceTimersByTime(60_000);
    expect(viewFor(room, { playerId: null, admin: false }).tournament).toMatchObject({ level: 0, levelByTime: 1 });
    expect(room.hand!.bb).toBe(20); // the running hand keeps its blinds
    while (room.handLive) room.act(actorId(room), { type: "fold" });
    vi.advanceTimersByTime(TIMING.afterFoldWin);
    expect(room.hand!.bb).toBe(40);
    expect(room.chat.at(-1)!.text).toBe("Level 2: blinds 20/40.");

    room.pause();
    vi.advanceTimersByTime(30 * 60_000);
    room.resume();
    const t = viewFor(room, { playerId: null, admin: false }).tournament!;
    expect(t.levelByTime).toBe(1);
    expect(t.levelLeftMs).toBeGreaterThan(50_000); // only the pause after the fold ran, not the 30 paused minutes
  });

  it("players who are away are still dealt in and fold", () => {
    const { room, ps } = sng(3);
    room.start();
    room.setSittingOut(ps[1].id, true);
    vi.advanceTimersByTime(TIMING.startDelay);
    expect(room.hand!.players.map(p => p.id)).toContain(ps[1].id);
  });

  it("plays to a winner: places, no prizes (free entry), and no more hands", () => {
    const { room, ps } = sng(3);
    room.start();
    for (let i = 0; i < 200 && room.tourney!.status === "running"; i++) {
      vi.advanceTimersByTime(TIMING.afterRunTwice);
      allIn(room);
    }
    const t = room.tourney!;
    expect(t.status).toBe("finished");
    expect(t.results.map(r => r.place)).toEqual([1, 2, 3]);
    expect(t.results.map(r => r.prize)).toEqual([0, 0, 0]);
    expect(new Set(t.results.map(r => r.playerId))).toEqual(new Set(ps.map(p => p.id)));
    const rows = room.ledgerRows();
    expect(rows.reduce((a, r) => a + r.net, 0)).toBe(0);
    const n = room.handNumber;
    vi.advanceTimersByTime(60_000);
    expect(room.handNumber).toBe(n);
    expect(code(() => room.start())).toBe("tournamentStarted");
  });

  it("removing a player during a tournament knocks them out", () => {
    const { room, ps } = sng(3);
    room.start();
    vi.advanceTimersByTime(TIMING.startDelay);
    room.kick(ps[2].id);
    while (room.handLive) room.act(actorId(room), { type: "fold" });
    expect(room.tourney!.results).toEqual([{ playerId: ps[2].id, name: "P2", place: 3, prize: 0 }]);
    expect(ps[2].status).toBe("spectator");
  });

  it("the tournament survives a restart (paused, clock kept)", () => {
    const { room, saves } = sng(2);
    room.start();
    vi.advanceTimersByTime(TIMING.startDelay + 30_000);
    room.updateSettings({ actionTime: 600 }); // forces a save
    room.dispose();
    const back = Room.restore(structuredClone(saves.at(-1)!));
    expect(back.paused).toBe(true);
    expect(back.tourney!.status).toBe("running");
    expect(back.elapsed()).toBeGreaterThanOrEqual(30_000);
    vi.advanceTimersByTime(60 * 60_000);
    expect(back.elapsed()).toBeLessThan(40_000); // paused clock does not run
  });

  it("can only switch to tournament mode before anyone sits down", () => {
    const room = Room.create();
    room.updateSettings({ mode: "tournament" });
    expect(room.tourney?.status).toBe("registering");
    room.requestSeat(null, { name: "A", seat: 0, amount: 1 });
    expect(code(() => room.updateSettings({ mode: "cash" }))).toBe("badSettings");
    expect(code(() => room.updateSettings({ tournament: { payouts: [60, 30] } }))).toBe("badSettings");
  });
});
