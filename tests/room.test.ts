import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type HandRecord, Room, RoomError, type RoomSnapshot, TIMING } from "../src/server/room.ts";
import { viewFor } from "../src/server/view.ts";
import type { Settings } from "../src/shared/protocol.ts";

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

function setup(n: number, settings: Partial<Settings> = {}, stack = 100) {
  const saves: RoomSnapshot[] = [];
  const hands: HandRecord[] = [];
  const room = Room.create(settings, {
    onSave: s => saves.push(structuredClone(s)),
    onHandDone: r => hands.push(r),
  });
  const ps = [...Array(n).keys()].map(i => {
    const p = room.requestSeat(null, { name: `P${i}`, seat: i, amount: stack });
    room.approveSeat(p.id);
    return p;
  });
  return { room, ps, saves, hands };
}
const code = (fn: () => unknown) => {
  try { fn(); } catch (e) { return (e as RoomError).code; }
  return null;
};
/** Current actor's player id. */
const actorId = (room: Room) => room.hand!.p(room.hand!.actor!).id;
const totalChips = (room: Room) => room.players.reduce((s, p) => s + p.stack, 0);

describe("seats and requests", () => {
  it("asks for a seat, the host approves with a different amount, and the ledger records it", () => {
    const room = Room.create();
    const a = room.requestSeat(null, { name: " Amy  Lee ", seat: 3, amount: 500 });
    expect(a.name).toBe("Amy Lee");
    expect(a.status).toBe("pending");
    expect(a.token.length).toBeGreaterThan(20);
    expect(code(() => room.requestSeat(null, { name: "Bob", seat: 3, amount: 100 }))).toBe("seatTaken");
    expect(code(() => room.requestSeat(null, { name: "amy lee", seat: 4, amount: 100 }))).toBe("nameTaken");
    expect(code(() => room.requestSeat(null, { name: "Bob", seat: 9, amount: 100 }))).toBe("badSeat");
    expect(code(() => room.requestSeat(null, { name: "Bob", seat: 2, amount: 1.5 }))).toBe("badAmount");
    expect(code(() => room.requestSeat(null, { name: "", seat: 2, amount: 10 }))).toBe("badName");
    expect(code(() => room.requestSeat(a.id, { name: "Amy", seat: 2, amount: 10 }))).toBe("alreadySeated");
    room.approveSeat(a.id, 300);
    expect(a).toMatchObject({ status: "seated", seat: 3, stack: 300 });
    expect(room.ledgerRows()).toEqual([{ playerId: a.id, name: "Amy Lee", buyIn: 300, cashOut: 0, stack: 300, net: 0 }]);
    expect(room.byToken(a.token)).toBe(a);
    expect(room.byToken("nope")).toBeNull();
  });

  it("rejecting frees the seat; the same person can ask again", () => {
    const room = Room.create();
    const a = room.requestSeat(null, { name: "Amy", seat: 0, amount: 100 });
    room.rejectSeat(a.id);
    expect(a.status).toBe("spectator");
    const b = room.requestSeat(null, { name: "Bob", seat: 0, amount: 100 });
    expect(b.status).toBe("pending");
    expect(room.requestSeat(a.id, { name: "Amy", seat: 1, amount: 50 })).toBe(a);
  });

  it("validates settings, including seats that are in use", () => {
    expect(code(() => Room.create({ variant: "PLO5", maxSeats: 10 }))).toBe("badSettings");
    expect(code(() => Room.create({ bigBlind: 1, smallBlind: 2 }))).toBe("badSettings");
    const { room } = setup(6);
    expect(code(() => room.updateSettings({ maxSeats: 5 }))).toBe("badSettings");
    room.updateSettings({ maxSeats: 6, bigBlind: 4, smallBlind: 2, nonsense: 1 });
    expect(room.settings).toMatchObject({ maxSeats: 6, bigBlind: 4, smallBlind: 2 });
    expect("nonsense" in room.settings).toBe(false);
  });
});

describe("hand loop", () => {
  it("starts a hand after the host starts the game, and keeps dealing", () => {
    const { room, hands } = setup(3);
    room.start();
    expect(room.hand).toBeNull();
    vi.advanceTimersByTime(TIMING.startDelay);
    expect(room.handLive).toBe(true);
    expect(room.handNumber).toBe(1);
    expect(room.turn!.seat).toBe(room.hand!.actor);
    // Everyone folds to the big blind.
    room.act(actorId(room), { type: "fold" });
    room.act(actorId(room), { type: "fold" });
    expect(room.handLive).toBe(false);
    expect(hands).toHaveLength(1);
    expect(totalChips(room)).toBe(300);
    vi.advanceTimersByTime(TIMING.afterFoldWin);
    expect(room.handNumber).toBe(2);
    expect(room.hand!.button).not.toBe(hands[0].button); // button moved
  });

  it("rejects actions out of turn and illegal actions", () => {
    const { room, ps } = setup(3);
    room.start();
    vi.advanceTimersByTime(TIMING.startDelay);
    const notActor = ps.find(p => p.id !== actorId(room))!;
    expect(code(() => room.act(notActor.id, { type: "call" }))).toBe("notYourTurn");
    expect(code(() => room.act(actorId(room), { type: "check" }))).toBe("illegalAction");
    expect(code(() => room.act(actorId(room), { type: "raise", to: 3 }))).toBe("illegalAction");
  });

  it("when the clock runs out it uses the time bank, then checks or folds and sits the player out", () => {
    const { room } = setup(3, { actionTime: 20, timeBank: 30 });
    room.start();
    vi.advanceTimersByTime(TIMING.startDelay);
    const id = actorId(room);
    const p = room.byId(id);
    vi.advanceTimersByTime(20_000);
    expect(room.turn).toMatchObject({ timeBank: true });
    expect(actorId(room)).toBe(id);
    vi.advanceTimersByTime(30_000);
    expect(p.timeBank).toBe(0);
    expect(p.sittingOut).toBe(true);
    expect(room.hand!.players.find(x => x.id === id)!.folded).toBe(true);
    // Not dealt into later hands while sitting out.
    while (room.handLive) room.act(actorId(room), { type: "fold" });
    vi.advanceTimersByTime(TIMING.afterShowdown);
    expect(room.hand!.players.some(x => x.id === id)).toBe(false);
  });

  it("only charges the time bank for the seconds used", () => {
    const { room } = setup(2, { actionTime: 10, timeBank: 60 });
    room.start();
    vi.advanceTimersByTime(TIMING.startDelay);
    const id = actorId(room);
    vi.advanceTimersByTime(10_000 + 15_000);
    room.act(id, { type: "call" });
    expect(room.byId(id).timeBank).toBe(45);
  });

  it("a player who stands up mid-hand is folded on their turn and cashed out after the hand", () => {
    const { room, ps } = setup(3);
    room.start();
    vi.advanceTimersByTime(TIMING.startDelay);
    const leaver = ps.find(p => p.id !== actorId(room))!;
    room.standUp(leaver.id);
    expect(leaver.status).toBe("seated");
    while (room.handLive) {
      const l = room.hand!.legal(room.hand!.actor!)!;
      room.act(actorId(room), l.check ? { type: "check" } : { type: "call" });
    }
    expect(leaver.status).toBe("spectator");
    expect(leaver.seat).toBeNull();
    const rows = room.ledgerRows();
    expect(rows.find(r => r.playerId === leaver.id)!.cashOut).toBeGreaterThanOrEqual(0);
    expect(rows.reduce((s, r) => s + r.net, 0)).toBe(0);
  });

  it("stack edits by the host during a hand apply when it ends", () => {
    const { room, ps } = setup(2);
    room.start();
    vi.advanceTimersByTime(TIMING.startDelay);
    room.setStack(ps[0].id, 150);
    room.setStack(ps[1].id, 80);
    expect(ps[0].pendingStack).toBe(150);
    room.act(actorId(room), { type: "fold" });
    expect(ps[0].pendingStack).toBeNull();
    expect(ps[0].stack).toBe(150);
    expect(ps[1].stack).toBe(80);
    expect(totalChips(room)).toBe(230);
    const rows = room.ledgerRows();
    expect(rows.reduce((s, r) => s + r.net, 0)).toBe(0);
  });

  it("the host can refill time banks, one player or everyone", () => {
    const { room, ps } = setup(3, { timeBank: 40 });
    ps.forEach(p => { p.timeBank = 0; });
    room.setTimeBank(ps[0].id, 90);
    expect(ps.map(p => p.timeBank)).toEqual([90, 0, 0]);
    room.setTimeBank(null);
    expect(ps.map(p => p.timeBank)).toEqual([40, 40, 40]);
    expect(code(() => room.setTimeBank(null, -1))).toBe("badAmount");
    // Pending stack edits are visible to the host only.
    room.start();
    vi.advanceTimersByTime(TIMING.startDelay);
    room.setStack(ps[0].id, 500);
    const seat = (admin: boolean) => viewFor(room, { playerId: ps[1].id, admin }).seats[ps[0].seat!]!;
    expect(seat(true).pendingStack).toBe(500);
    expect("pendingStack" in seat(false)).toBe(false);
  });

  it("a settings change mid-hand applies to the next hand; the running hand keeps its stakes", () => {
    const { room, hands } = setup(2);
    room.start();
    vi.advanceTimersByTime(TIMING.startDelay);
    room.updateSettings({ smallBlind: 5, bigBlind: 10 });
    expect(viewFor(room, { playerId: null, admin: true }).hand!.stakes).toMatchObject({ smallBlind: 1, bigBlind: 2 });
    room.act(actorId(room), { type: "fold" });
    expect(hands[0].settings.bigBlind).toBe(2);
    vi.advanceTimersByTime(TIMING.afterFoldWin);
    expect(viewFor(room, { playerId: null, admin: true }).hand!.stakes.bigBlind).toBe(10);
    expect(room.hand!.bb).toBe(10);
  });

  it("pausing stops the clock; resuming restarts it with the time that was left", () => {
    const { room } = setup(2, { actionTime: 30, timeBank: 0 });
    room.start();
    vi.advanceTimersByTime(TIMING.startDelay);
    const id = actorId(room);
    vi.advanceTimersByTime(10_000);
    room.pause();
    expect(code(() => room.act(id, { type: "call" }))).toBe("paused");
    vi.advanceTimersByTime(600_000);
    expect(actorId(room)).toBe(id);
    room.resume();
    expect(room.turn!.deadline - Date.now()).toBe(20_000);
    vi.advanceTimersByTime(20_000);
    expect(room.byId(id).sittingOut).toBe(true);
  });

  it("run it twice: missing votes count as no when the vote clock runs out", () => {
    const { room } = setup(2, { runItTwice: true });
    room.start();
    vi.advanceTimersByTime(TIMING.startDelay);
    room.act(actorId(room), { type: "raise", to: 100 });
    room.act(actorId(room), { type: "call" });
    expect(room.hand!.phase).toBe("ritVote");
    expect(room.ritDeadline).not.toBeNull();
    const voter = room.hand!.players[0].id;
    room.voteRunItTwice(voter, true);
    expect(room.hand!.phase).toBe("ritVote");
    vi.advanceTimersByTime(TIMING.ritVote);
    expect(room.hand!.runs).toBe(1);
    // Run once: the board comes a street at a time, with the hands face up.
    expect(room.hand!.phase).toBe("runout");
    expect(room.hand!.players.every(p => p.shown)).toBe(true);
    expect(room.hand!.board.length).toBe(0);
    vi.advanceTimersByTime(TIMING.runoutStep);
    expect(room.hand!.board.length).toBe(3);
    vi.advanceTimersByTime(TIMING.runoutStep);
    expect(room.hand!.board.length).toBe(4);
    expect(room.hand!.isOver).toBe(false);
    vi.advanceTimersByTime(TIMING.runoutStep);
    expect(room.hand!.board.length).toBe(5);
    expect(room.hand!.isOver).toBe(true);
    expect(totalChips(room)).toBe(200);
  });

  it("a server restart mid-hand cancels the hand and puts stacks back", () => {
    const { room, saves } = setup(3);
    room.start();
    vi.advanceTimersByTime(TIMING.startDelay);
    room.act(actorId(room), { type: "raise", to: 30 });
    const snap = saves[saves.length - 1];
    expect(snap.handInProgress).toBe(1);
    room.dispose();
    const back = Room.restore(structuredClone(snap));
    expect(back.paused).toBe(true);
    expect(back.handLive).toBe(false);
    expect(back.players.map(p => p.stack)).toEqual([100, 100, 100]);
    expect(back.chat.at(-1)!.text).toMatch(/cancelled/);
    back.resume();
    vi.advanceTimersByTime(TIMING.startDelay);
    expect(back.handNumber).toBe(2);
  });
});

describe("chat", () => {
  it("cleans text and limits how fast people can post", () => {
    const { room, ps } = setup(2);
    room.say(ps[0].id, "  hi\u0007 there  ");
    expect(room.chat.at(-1)).toMatchObject({ name: "P0", kind: "player", text: "hi there" });
    expect(code(() => room.say(ps[0].id, "again"))).toBe("slowDown");
    vi.advanceTimersByTime(600);
    room.say(null, "x".repeat(1000));
    expect(room.chat.at(-1)!.text).toHaveLength(300);
    expect(room.chat.at(-1)!.kind).toBe("host");
  });
});

describe("what each viewer can see", () => {
  /**
   * Plays many hands with random bots and checks every view at every step:
   * nobody but the host ever sees another player's hole cards before they are shown.
   */
  it("players never receive other players' hole cards; the host sees all", () => {
    // Every table extra is on, so their chip moves and reveals are checked too.
    const { room, ps } = setup(6, { runItTwice: true, actionTime: 30, straddle: true, bombPotEvery: 5, sevenDeuce: 2, standUp: 3 }, 60);
    for (const p of ps) room.setStraddle(p.id, true);
    const spectator = room.requestSeat(null, { name: "Watcher", seat: 8, amount: 10 });
    room.rejectSeat(spectator.id);
    room.start();
    vi.advanceTimersByTime(TIMING.startDelay);
    let checks = 0;
    let shownSeen = 0;
    const check = () => {
      const h = room.hand;
      if (!h) return;
      for (const viewerId of [...ps.map(p => p.id), spectator.id, null]) {
        const json = JSON.stringify(viewFor(room, { playerId: viewerId, admin: false }));
        for (const hp of h.players) {
          const visible = hp.id === viewerId || hp.shown || (h.phase === "ritVote" && !hp.folded);
          for (const c of hp.hole) {
            if (visible) { shownSeen++; continue; }
            expect(json.includes(`"${c}"`), `viewer ${viewerId} saw ${hp.id}'s ${c} (phase ${h.phase})`).toBe(false);
          }
        }
        checks++;
      }
      const admin = JSON.stringify(viewFor(room, { playerId: null, admin: true }));
      for (const hp of h.players) for (const c of hp.hole) expect(admin.includes(`"${c}"`)).toBe(true);
    };

    for (let n = 0; n < 300; n++) {
      while (room.handLive) {
        check();
        const h = room.hand!;
        if (h.phase === "ritVote") {
          const voter = h.live.find(x => !(x.seat in h.ritVotes))!;
          room.voteRunItTwice(voter.id, Math.random() < 0.7);
          continue;
        }
        if (h.phase === "runout") { vi.advanceTimersByTime(TIMING.runoutStep); continue; }
        const l = h.legal(h.actor!)!;
        const r = Math.random();
        const id = actorId(room);
        if (r < 0.2 && !l.check) room.act(id, { type: "fold" });
        else if (r < 0.45 && l.raise) room.act(id, { type: "raise", to: Math.random() < 0.3 ? l.raise.max : l.raise.min });
        else room.act(id, l.check ? { type: "check" } : { type: "call" });
      }
      check();
      if (Math.random() < 0.3) room.show(room.hand!.players[0].id);
      check();
      // Rebuy anyone who busted, so the game keeps going.
      for (const p of ps) if (p.status === "seated" && p.stack === 0) room.setStack(p.id, 60);
      vi.advanceTimersByTime(TIMING.afterRunTwice);
      expect(room.handLive || room.dealable().length < 2).toBe(true);
    }
    expect(checks).toBeGreaterThan(3000);
    expect(shownSeen).toBeGreaterThan(0);
    const rows = room.ledgerRows();
    expect(rows.reduce((s, r) => s + r.net, 0)).toBe(0);
    expect(rows.reduce((s, r) => s + r.stack, 0)).toBe(totalChips(room));
  }, 30_000);

  it("legal actions are only sent to the player whose turn it is", () => {
    const { room, ps } = setup(3);
    room.start();
    vi.advanceTimersByTime(TIMING.startDelay);
    for (const p of ps) {
      const v = viewFor(room, { playerId: p.id, admin: false });
      expect(v.legal != null).toBe(p.id === actorId(room));
      expect(v.ledger).toBeNull();
    }
    expect(viewFor(room, { playerId: null, admin: true }).ledger).toHaveLength(3);
  });
});
