// Builds what one viewer is allowed to see. This is the only place hole cards leave the server:
// a player gets their own cards, everyone else's only once shown; the host gets everything.
import type { Card } from "../engine/cards.ts";
import { buildPots } from "../engine/pots.ts";
import type { HandView, SeatView, TableView, TournamentView } from "../shared/protocol.ts";
import type { Room } from "./room.ts";
import { levelAt } from "./tournament.ts";

export interface Viewer {
  playerId: string | null;
  admin: boolean;
}

export function viewFor(room: Room, viewer: Viewer): TableView {
  const h = room.hand;
  const me = viewer.playerId ? room.players.find(p => p.id === viewer.playerId) ?? null : null;
  const live = room.handLive;

  const seats: (SeatView | null)[] = [];
  for (let seat = 0; seat < room.settings.maxSeats; seat++) {
    const p = room.seatHolder(seat);
    if (!p) { seats.push(null); continue; }
    const hp = h?.players.find(x => x.id === p.id && x.seat === seat);
    let cards: (Card | null)[] | null = null;
    if (hp) {
      const own = me?.id === p.id;
      const allInReveal = h!.phase === "ritVote" && !hp.folded; // everyone all in: hands are turned up
      if (viewer.admin || own || hp.shown || allInReveal) cards = hp.hole.slice();
      else if (!hp.folded) cards = hp.hole.map(() => null);
    }
    seats.push({
      seat, playerId: p.id, name: p.name, pending: p.status === "pending",
      stack: hp && live ? hp.stack : p.stack,
      connected: room.isOnline(p.id), bot: !!p.bot, sittingOut: p.sittingOut, leaving: p.leaving || p.kicked,
      inHand: !!hp, folded: hp?.folded ?? false, allIn: (live && hp?.allIn) || false,
      bet: hp && live ? hp.streetBet : 0, lastAction: hp?.lastAction ?? null,
      cards, timeBank: p.timeBank,
      standing: room.standUpState?.participants.includes(p.id) ? room.standUpState.standing.includes(p.id) : null,
      ...(viewer.admin ? { pendingStack: p.pendingStack } : {}),
    });
  }

  let hand: HandView | null = null;
  if (h) {
    const collected = buildPots(h.players.map(x => ({ seat: x.seat, amount: x.total - x.streetBet, folded: x.folded })));
    const hs = room.handSettings ?? room.settings;
    hand = {
      number: room.handNumber,
      stakes: { variant: hs.variant, smallBlind: hs.smallBlind, bigBlind: hs.bigBlind, ante: hs.ante, bbAnte: hs.bbAnte }, phase: h.phase, board: h.board.slice(), boards: h.result?.boards ?? [h.board.slice()],
      button: h.button, sbSeat: h.sbSeat, bbSeat: h.bbSeat, actor: h.actor, currentBet: h.currentBet,
      pots: collected.map(p => p.amount), potTotal: h.potTotal, events: h.events.slice(), result: h.result,
      ritVoted: Object.keys(h.ritVotes).map(Number),
      bombPot: h.isBombPot,
      straddleSeat: h.straddleSeat,
    };
  }

  const mySeat = me && h ? h.players.find(x => x.id === me.id)?.seat ?? null : null;
  const canVote = live && h!.phase === "ritVote" && mySeat != null && !h!.p(mySeat).folded;

  return {
    gameId: room.id,
    isAdmin: viewer.admin,
    practice: room.practice,
    now: Date.now(),
    settings: room.settings,
    started: room.started,
    paused: room.paused,
    handNumber: room.handNumber,
    you: me && {
      playerId: me.id, name: me.name, status: me.status, seat: me.seat, sittingOut: me.sittingOut,
      leaving: me.leaving, straddle: me.straddle,
    },
    seats,
    hand,
    turn: live ? room.turn : null,
    legal: live && mySeat != null && !room.paused ? h!.legal(mySeat) : null,
    ritVote: live && h!.phase === "ritVote" && room.ritDeadline
      ? { deadline: room.ritDeadline, canVote, voted: mySeat != null && mySeat in h!.ritVotes }
      : null,
    requests: room.players
      .filter(p => p.status === "pending" && (viewer.admin || p.id === me?.id))
      .map(p => ({ playerId: p.id, name: p.name, seat: p.seat!, amount: p.requestAmount, at: p.requestedAt })),
    ledger: viewer.admin ? room.ledgerRows() : null,
    tournament: tournamentView(room),
    bombPotNext: room.bombNext,
  };
}

function tournamentView(room: Room): TournamentView | null {
  const t = room.tourney;
  if (!t) return null;
  const ts = room.settings.tournament;
  const elapsed = room.elapsed();
  const byTime = levelAt(ts.levels, elapsed);
  const running = t.status === "running" && room.started && !room.paused;
  return {
    status: t.status,
    level: Math.min(t.level, ts.levels.length - 1),
    levelByTime: t.status === "registering" ? 0 : byTime.index,
    levels: ts.levels,
    levelLeftMs: t.status === "registering" ? ts.levels[0].minutes * 60_000 : byTime.leftMs,
    clockRunning: running,
    entrants: t.status === "registering" ? room.players.filter(p => p.status === "seated").length : t.entrants,
    alive: room.players.filter(p => p.status === "seated" && p.stack > 0).length,
    prizePool: ts.buyIn * (t.status === "registering" ? room.players.filter(p => p.status === "seated").length : t.entrants),
    prizes: t.prizes,
    startingStack: ts.startingStack,
    results: t.results,
  };
}
