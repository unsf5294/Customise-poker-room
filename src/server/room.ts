// One game room: seats, seat requests, chips, the hand loop and its timers.
// No sockets or database here; the server passes in hooks to broadcast and save.
import { basicDecide, botDecide, botVote } from "../engine/bot.ts";
import type { Card } from "../engine/cards.ts";
import { holeCount } from "../engine/evaluate.ts";
import {
  isSevenDeuce, newStandUp, type StandUpState, standUpAddPlayer, standUpAfterHand, standUpRemovePlayer, type Transfer,
} from "../engine/extras.ts";
import { type Action, Hand } from "../engine/hand.ts";
import { clockwiseFrom } from "../engine/pots.ts";
import {
  type ChatMsg, DEFAULT_SETTINGS, DEFAULT_TOURNAMENT, type ErrorCode, ERRORS, type LedgerEntry, type LedgerRow,
  type PlayerStatus, type Settings, SYSTEM_MSGS, type SystemKey, type TournamentResult, fillVars,
} from "../shared/protocol.ts";
import { safeEqual, secret, shortId } from "./ids.ts";
import { levelAt, placesFor, prizesFor } from "./tournament.ts";

export class RoomError extends Error {
  constructor(readonly code: ErrorCode) {
    super(ERRORS[code].en);
  }
}
const fail = (code: ErrorCode): never => { throw new RoomError(code); };

export interface PlayerRec {
  id: string;
  token: string;
  name: string;
  status: PlayerStatus;
  /** Seat held (seated) or asked for (pending). */
  seat: number | null;
  /** Chips asked for with a seat request. */
  requestAmount: number;
  requestedAt: number;
  /** Chips at the table. While a hand is running this is the stack from before the hand. */
  stack: number;
  sittingOut: boolean;
  /** Stand up and cash out when the current hand ends. */
  leaving: boolean;
  kicked: boolean;
  /** Approved rebuys, added when the current hand ends. */
  /** Host's stack edit, applied when the current hand ends. */
  pendingStack: number | null;
  /** Seconds of time bank left. */
  timeBank: number;
  /** Wants to straddle when under the gun. */
  straddle: boolean;
  /** Computer player added by the host. */
  bot?: boolean;
}

const BOT_NAMES = ["Bot Ann", "Bot Ben", "Bot Cat", "Bot Dan", "Bot Eve", "Bot Fox", "Bot Gus", "Bot Hal", "Bot Ivy", "Bot Jay"];

export interface TourneyState {
  status: "registering" | "running" | "finished";
  /** Time the level clock has run, not counting pauses. */
  elapsedMs: number;
  /** Level the current hand is played at. */
  level: number;
  entrants: number;
  prizes: number[];
  results: TournamentResult[];
}

export interface RoomSnapshot {
  v: 1;
  id: string;
  adminKey: string;
  createdAt: number;
  settings: Settings;
  players: PlayerRec[];
  ledger: LedgerEntry[];
  button: number | null;
  handNumber: number;
  started: boolean;
  paused: boolean;
  /** Number of a hand that was running when this was saved; it is cancelled on restore. */
  handInProgress: number | null;
  tourney?: TourneyState | null;
  standUp?: StandUpState | null;
  bombNext?: boolean;
}

export interface HandRecord {
  gameId: string;
  number: number;
  startedAt: number;
  endedAt: number;
  settings: Settings;
  button: number;
  players: { seat: number; id: string; name: string; startStack: number; endStack: number; hole: Card[] }[];
  boards: Card[][];
  events: Hand["events"];
  result: NonNullable<Hand["result"]>;
}

export interface RoomHooks {
  /** Something visible changed: send fresh views. */
  onChange?(): void;
  /** Save the room. */
  onSave?(snap: RoomSnapshot): void;
  onHandDone?(rec: HandRecord): void;
  onChat?(msg: ChatMsg): void;
  /** Deck order for tests. */
  deck?(): Card[];
}

export const TIMING = {
  /** Pause before the first hand after the game starts or players arrive. */
  startDelay: 2000,
  // Pauses after a hand, so players can see the result and show their cards.
  afterFoldWin: 7500,
  afterShowdown: 11000,
  afterRunTwice: 14000,
  /** All in: time between streets of the run-out. */
  runoutStep: 2000,
  ritVote: 15000,
  /** How long a bot "thinks" before acting (random between the two). */
  botMin: 700,
  botMax: 1800,
};

export const LIMITS = { players: 40, chat: 100, chatLength: 300, maxChips: 1e9 };

/** The always-open practice table: its fixed id, settings, and how long a player may be gone before losing the seat. */
export const PRACTICE = {
  id: "practice",
  bots: [2, 6],
  idleMs: 90_000,
  settings: {
    variant: "NLH", smallBlind: 10, bigBlind: 20, ante: 0, maxSeats: 9, defaultBuyIn: 2000,
    actionTime: 30, timeBank: 30, mode: "cash",
  } as Partial<Settings>,
};

const isWhole = (n: unknown, min = 0, max = LIMITS.maxChips): n is number =>
  typeof n === "number" && Number.isInteger(n) && n >= min && n <= max;

export function validateSettings(s: Settings): boolean {
  if (!["NLH", "PLO4", "PLO5"].includes(s.variant)) return false;
  const maxPlayers = Math.min(10, Math.floor(47 / holeCount(s.variant)));
  const t = s.tournament;
  const tournamentOk = !!t && isWhole(t.startingStack, 1) && isWhole(t.buyIn, 0)
    && Array.isArray(t.levels) && t.levels.length >= 1 && t.levels.length <= 60
    && t.levels.every(l => isWhole(l.smallBlind, 1) && isWhole(l.bigBlind, l.smallBlind) && isWhole(l.ante, 0) && isWhole(l.minutes, 1, 240))
    && Array.isArray(t.payouts) && t.payouts.length >= 1 && t.payouts.length <= 10
    && t.payouts.every(x => isWhole(x, 1, 100)) && t.payouts.reduce((a, b) => a + b, 0) === 100;
  return isWhole(s.smallBlind, 1) && isWhole(s.bigBlind, s.smallBlind) && isWhole(s.ante, 0)
    && isWhole(s.maxSeats, 2, maxPlayers) && isWhole(s.actionTime, 5, 600) && isWhole(s.timeBank, 0, 3600)
    && typeof s.runItTwice === "boolean" && typeof s.bbAnte === "boolean" && isWhole(s.defaultBuyIn, 1)
    && (s.mode === "cash" || s.mode === "tournament") && tournamentOk && typeof s.straddle === "boolean"
    && isWhole(s.bombPotEvery, 0, 1000) && isWhole(s.bombPotBB, 1, 100) && isWhole(s.sevenDeuce, 0) && isWhole(s.standUp, 0);
}

/** Copies only known settings from what a browser sent (validate afterwards). */
export function mergeSettings(base: Settings, partial: Record<string, unknown>): Settings {
  const next = { ...base } as Record<string, unknown>;
  for (const k of Object.keys(DEFAULT_SETTINGS)) if (k in partial && k !== "tournament") next[k] = partial[k];
  const t = partial.tournament as Record<string, unknown> | undefined;
  if (t && typeof t === "object") {
    const bt = base.tournament;
    next.tournament = {
      startingStack: t.startingStack ?? bt.startingStack,
      buyIn: 0, // Sit & Gos are free: no entry fee, no prizes
      levels: Array.isArray(t.levels)
        ? t.levels.map(l => {
          const x = (l ?? {}) as Record<string, unknown>;
          return { smallBlind: x.smallBlind, bigBlind: x.bigBlind, ante: x.ante ?? 0, minutes: x.minutes };
        })
        : bt.levels,
      payouts: Array.isArray(t.payouts) ? t.payouts.slice() : bt.payouts,
    };
  }
  return next as unknown as Settings;
}

export function cleanName(name: unknown): string {
  if (typeof name !== "string") return fail("badName");
  // Drop control characters and collapse spaces.
  const n = name.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, "").replace(/\s+/g, " ").trim();
  if (n.length < 1 || [...n].length > 20) fail("badName");
  return n;
}

type TimerKind = "turn" | "rit" | "runout" | "next";

export class Room {
  readonly id: string;
  readonly adminKey: string;
  readonly createdAt: number;
  settings: Settings;
  players: PlayerRec[] = [];
  ledger: LedgerEntry[] = [];
  chat: ChatMsg[] = [];
  button: number | null = null;
  handNumber = 0;
  started = false;
  paused = false;

  /** The current hand, or the last one (kept on screen until the next hand starts). */
  hand: Hand | null = null;
  /** Settings the current (or last) hand was dealt with; the host may change the table's in the meantime. */
  handSettings: Settings | null = null;
  handStartedAt = 0;
  turn: { seat: number; deadline: number; timeBank: boolean } | null = null;
  ritDeadline: number | null = null;

  private timer: ReturnType<typeof setTimeout> | null = null;
  private timerKind: TimerKind | null = null;
  private botTimer: ReturnType<typeof setTimeout> | null = null;
  /** Time left on the turn or vote clock while paused. */
  private frozen: number | null = null;
  tourney: TourneyState | null = null;
  /** When the tournament clock last started running (null while stopped). */
  private clockSince: number | null = null;
  standUpState: StandUpState | null = null;
  /** Host called a bomb pot for the next hand. */
  bombNext = false;
  /** 7-2 bounty already paid for the hand on screen. */
  private bountyPaid = false;
  private online = new Map<string, number>();
  /** When each player last went offline. */
  private offlineAt = new Map<string, number>();
  /**
   * Practice table: seats are given at once (no host), bots play only while a person plays with them,
   * busted players get chips back, nothing goes in the ledger, and people who leave lose their seat.
   */
  practice = false;
  private sweeper: ReturnType<typeof setInterval> | null = null;
  private chatId = 0;
  private lastChat = new Map<string, number>();

  constructor(
    init: { id: string; adminKey: string; createdAt: number; settings: Settings },
    private hooks: RoomHooks = {},
  ) {
    this.id = init.id;
    this.adminKey = init.adminKey;
    this.createdAt = init.createdAt;
    this.settings = init.settings;
  }

  static create(settings: Record<string, unknown> = {}, hooks: RoomHooks = {}): Room {
    const s = mergeSettings(DEFAULT_SETTINGS, settings);
    if (!validateSettings(s)) fail("badSettings");
    const room = new Room({ id: shortId(), adminKey: secret(), createdAt: Date.now(), settings: s }, hooks);
    if (s.mode === "tournament") room.tourney = newTourney();
    room.save();
    return room;
  }

  /** The practice table (kept in memory only: pass hooks without onSave / onHandDone). */
  static practice(hooks: RoomHooks = {}): Room {
    const s = mergeSettings(DEFAULT_SETTINGS, PRACTICE.settings as Record<string, unknown>);
    const room = new Room({ id: PRACTICE.id, adminKey: secret(), createdAt: Date.now(), settings: s }, hooks);
    room.practice = true;
    for (const seat of PRACTICE.bots) room.addBot(seat);
    room.started = true;
    room.chat = [];
    room.sweeper = setInterval(() => room.sweep(), 15_000);
    room.sweeper.unref?.();
    return room;
  }

  /** Practice table: free the seats of people who have been gone a while, and forget spectators who left. */
  sweep(now = Date.now()) {
    let touched = false;
    for (const p of [...this.players]) {
      if (p.bot || this.isOnline(p.id)) continue;
      if (!this.offlineAt.has(p.id)) { this.offlineAt.set(p.id, now); continue; }
      if (now - this.offlineAt.get(p.id)! < PRACTICE.idleMs) continue;
      if (p.status === "seated" && !p.leaving) {
        p.leaving = true;
        if (!this.inLiveHand(p)) this.settle();
        touched = true;
      } else if (p.status !== "seated") {
        this.players.splice(this.players.indexOf(p), 1);
        this.offlineAt.delete(p.id);
        touched = true;
      }
    }
    if (touched) { this.changed(); this.nudgeHand(); }
  }

  /** Rebuilds a room from a save. A hand that was running is cancelled: stacks go back to before it. */
  static restore(snap: RoomSnapshot, hooks: RoomHooks = {}): Room {
    // Games saved before the big blind ante existed keep antes from every player.
    const settings = {
      ...DEFAULT_SETTINGS, ...snap.settings, bbAnte: snap.settings.bbAnte ?? false,
      tournament: { ...DEFAULT_TOURNAMENT, ...snap.settings.tournament },
    };
    const room = new Room({ ...snap, settings }, hooks);
    room.players = snap.players.map(p => ({ ...p, straddle: p.straddle ?? false }));
    room.tourney = snap.tourney ?? (settings.mode === "tournament" ? newTourney() : null);
    room.standUpState = snap.standUp ?? null;
    room.bombNext = snap.bombNext ?? false;
    room.ledger = snap.ledger;
    room.button = snap.button;
    room.handNumber = snap.handNumber;
    room.started = snap.started;
    room.paused = snap.paused;
    if (snap.handInProgress != null) {
      room.paused = room.started;
      room.settle();
      room.system("restarted", { n: snap.handInProgress });
    }
    room.save();
    return room;
  }

  snapshot(): RoomSnapshot {
    return {
      v: 1, id: this.id, adminKey: this.adminKey, createdAt: this.createdAt, settings: this.settings,
      players: this.players, ledger: this.ledger, button: this.button, handNumber: this.handNumber,
      started: this.started, paused: this.paused, handInProgress: this.handLive ? this.handNumber : null,
      tourney: this.tourney && { ...this.tourney, elapsedMs: this.elapsed() },
      standUp: this.standUpState, bombNext: this.bombNext,
    };
  }

  isAdminKey(key: unknown) { return typeof key === "string" && safeEqual(key, this.adminKey); }
  byToken(token: unknown) {
    return typeof token === "string" ? this.players.find(p => safeEqual(p.token, token)) ?? null : null;
  }
  byId(id: string) { return this.players.find(p => p.id === id) ?? fail("notPlayer"); }
  get handLive() { return !!this.hand && !this.hand.isOver; }
  isOnline(id: string) { return (this.online.get(id) ?? 0) > 0 || !!this.players.find(p => p.id === id)?.bot; }
  /** Is this player dealt into the hand that is running now? */
  inLiveHand(p: PlayerRec) { return this.handLive && this.hand!.players.some(h => h.id === p.id); }

  // ---------------- connections ----------------
  connect(id: string) {
    this.online.set(id, (this.online.get(id) ?? 0) + 1);
    this.offlineAt.delete(id);
    this.changed(false);
  }
  disconnect(id: string) {
    const n = (this.online.get(id) ?? 1) - 1;
    if (n <= 0) { this.online.delete(id); this.offlineAt.set(id, Date.now()); } else this.online.set(id, n);
    this.changed(false);
  }

  // ---------------- players ----------------
  /** Ask for a seat. Creates the player on first use; returns the player (with their seat token). */
  /** Players do not pick their chips: a request is for the default buy-in, and the host can change it on approval. */
  requestSeat(playerId: string | null, req: { name: unknown; seat: unknown; amount?: unknown }): PlayerRec {
    const name = cleanName(req.name);
    const seat = req.seat;
    if (!isWhole(seat, 0, this.settings.maxSeats - 1)) fail("badSeat");
    const t = this.tourney;
    if (t && t.status !== "registering") fail("tournamentStarted");
    const amount = t ? this.settings.tournament.startingStack : req.amount ?? this.settings.defaultBuyIn;
    if (!isWhole(amount, 1)) fail("badAmount");
    let p = playerId ? this.byId(playerId) : null;
    if (p && p.status !== "spectator") fail("alreadySeated");
    if (this.seatHolder(seat as number)) fail("seatTaken");
    if (this.players.some(x => x !== p && x.status !== "spectator" && x.name.toLowerCase() === name.toLowerCase())) fail("nameTaken");
    if (!p) {
      if (this.players.length >= LIMITS.players) fail("tooManyPlayers");
      p = {
        id: shortId(), token: secret(), name, status: "spectator", seat: null, requestAmount: 0, requestedAt: 0,
        stack: 0, sittingOut: false, leaving: false, kicked: false,
        pendingStack: null, timeBank: this.settings.timeBank, straddle: false,
      };
      this.players.push(p);
    }
    Object.assign(p, {
      name, status: "pending", seat, requestAmount: amount, requestedAt: Date.now(),
      sittingOut: false, leaving: false, kicked: false,
    });
    if (this.practice) { this.approveSeat(p.id); return p; } // no host: sit right down
    this.changed();
    return p;
  }

  cancelRequest(playerId: string) {
    const p = this.byId(playerId);
    if (p.status !== "pending") fail("noRequest");
    p.status = "spectator";
    p.seat = null;
    this.changed();
  }

  /** Host approves a seat request, optionally with a different chip amount. */
  approveSeat(playerId: string, amount?: unknown) {
    const p = this.byId(playerId);
    if (p.status !== "pending") fail("noRequest");
    const t = this.tourney;
    if (t && t.status !== "registering") fail("tournamentStarted");
    const chips = t ? this.settings.tournament.startingStack : amount ?? p.requestAmount;
    if (!isWhole(chips, 1)) fail("badAmount");
    p.status = "seated";
    p.stack = chips as number;
    p.timeBank = this.settings.timeBank;
    if (!t) this.log(p, "buyin", chips as number);
    else if (this.settings.tournament.buyIn > 0) this.log(p, "buyin", this.settings.tournament.buyIn);
    this.system("sat", { name: p.name, n: chips as number });
    this.changed();
    this.maybeStart();
  }

  rejectSeat(playerId: string) {
    this.cancelRequest(playerId);
  }

  /** Host adds a computer player to a free seat (the first one if none is given). Remove it like any player. */
  addBot(seat?: unknown): PlayerRec {
    const t = this.tourney;
    if (t && t.status !== "registering") fail("tournamentStarted");
    let s = seat;
    if (s == null) {
      s = Array.from({ length: this.settings.maxSeats }, (_, i) => i).find(i => !this.seatHolder(i));
      if (s == null) fail("tableFull");
    }
    if (!isWhole(s, 0, this.settings.maxSeats - 1)) fail("badSeat");
    if (this.seatHolder(s as number)) fail("seatTaken");
    if (this.players.length >= LIMITS.players) fail("tooManyPlayers");
    const taken = new Set(this.players.filter(p => p.status !== "spectator").map(p => p.name.toLowerCase()));
    const name = BOT_NAMES.find(n => !taken.has(n.toLowerCase())) ?? `Bot ${this.players.length + 1}`;
    const chips = t ? this.settings.tournament.startingStack : this.settings.defaultBuyIn;
    const p: PlayerRec = {
      id: shortId(), token: secret(), name, status: "seated", seat: s as number, requestAmount: chips,
      requestedAt: Date.now(), stack: chips, sittingOut: false, leaving: false, kicked: false,
      pendingStack: null, timeBank: this.settings.timeBank, straddle: false, bot: true,
    };
    this.players.push(p);
    if (!t) this.log(p, "buyin", chips);
    else if (this.settings.tournament.buyIn > 0) this.log(p, "buyin", this.settings.tournament.buyIn);
    this.system("sat", { name, n: chips });
    this.changed();
    this.maybeStart();
    return p;
  }

  setSittingOut(playerId: string, value: boolean) {
    const p = this.byId(playerId);
    if (p.status !== "seated") fail("notSeated");
    p.sittingOut = !!value;
    this.changed();
    if (value) this.nudgeHand(); else this.maybeStart();
  }

  /** Leave the table and cash out (after the current hand if dealt in). */
  standUp(playerId: string) {
    const p = this.byId(playerId);
    if (p.status === "pending") return this.cancelRequest(playerId);
    if (p.status !== "seated") fail("notSeated");
    if (this.tourney?.status === "running") fail("inTournament");
    p.leaving = true;
    if (!this.inLiveHand(p)) this.settle();
    this.changed();
    this.nudgeHand();
  }

  kick(playerId: string) {
    const p = this.byId(playerId);
    if (p.status === "pending") return this.cancelRequest(playerId);
    if (p.status !== "seated") fail("notSeated");
    p.kicked = true;
    this.system("removed", { name: p.name });
    if (!this.inLiveHand(p)) this.settle();
    this.changed();
    this.nudgeHand();
  }

  /** Host sets a player's stack (applied after the hand if they are in one). */
  setStack(playerId: string, stack: unknown) {
    const p = this.byId(playerId);
    if (p.status !== "seated") fail("notSeated");
    if (!isWhole(stack, 0)) fail("badAmount");
    p.pendingStack = stack as number;
    if (!this.inLiveHand(p)) this.settle();
    this.changed();
    this.maybeStart();
  }

  /** Host sets one player's time bank, or everyone's (playerId null) back to the table setting. */
  setTimeBank(playerId: string | null, seconds?: unknown) {
    const secs = seconds ?? this.settings.timeBank;
    if (!isWhole(secs, 0, 3600)) fail("badAmount");
    const list = playerId ? [this.byId(playerId)] : this.players.filter(p => p.status === "seated");
    for (const p of list) p.timeBank = secs as number;
    this.changed();
  }

  /** Player opts in or out of straddling when under the gun. */
  setStraddle(playerId: string, value: boolean) {
    const p = this.byId(playerId);
    if (p.status !== "seated") fail("notSeated");
    p.straddle = !!value;
    this.changed();
  }

  /** Host calls (or cancels) a bomb pot for the next hand. */
  callBombPot(value: boolean) {
    this.bombNext = !!value;
    if (value) this.system("bombPotCalled");
    this.changed();
  }

  // ---------------- host controls ----------------
  start() {
    const t = this.tourney;
    if (t?.status === "finished") fail("tournamentStarted");
    if (t?.status === "registering") {
      const field = this.players.filter(p => p.status === "seated");
      if (field.length < 2) fail("needTwo");
      const ts = this.settings.tournament;
      t.status = "running";
      t.entrants = field.length;
      t.prizes = prizesFor(ts.buyIn * field.length, ts.payouts, field.length);
      t.elapsedMs = 0;
      t.level = 0;
      this.clockSince = null;
      for (const p of field) { p.stack = ts.startingStack; p.pendingStack = null; }
      this.system("tourneyStart", { n: field.length, chips: ts.startingStack });
    }
    this.started = true;
    this.paused = false;
    this.runClock();
    this.changed();
    this.maybeStart();
  }

  /** Time the tournament clock has run. */
  elapsed(): number {
    const t = this.tourney;
    if (!t) return 0;
    return t.elapsedMs + (this.clockSince != null ? Date.now() - this.clockSince : 0);
  }
  private runClock() {
    if (this.tourney?.status === "running" && this.clockSince == null && !this.paused) this.clockSince = Date.now();
  }
  private stopClock() {
    if (this.tourney && this.clockSince != null) {
      this.tourney.elapsedMs = this.elapsed();
      this.clockSince = null;
    }
  }

  pause() {
    if (!this.started || this.paused) return;
    this.paused = true;
    this.stopClock();
    if (this.timerKind === "turn" && this.turn) this.frozen = Math.max(0, this.turn.deadline - Date.now());
    else if (this.timerKind === "rit" && this.ritDeadline) this.frozen = Math.max(0, this.ritDeadline - Date.now());
    this.clearTimer();
    this.clearBotTimer();
    this.system("paused");
    this.changed();
  }

  resume() {
    if (!this.paused) return;
    this.paused = false;
    this.runClock();
    this.system("resumed");
    if (this.handLive) {
      const left = this.frozen ?? this.settings.actionTime * 1000;
      if (this.hand!.phase === "ritVote") {
        this.ritDeadline = Date.now() + left;
        this.arm("rit", left);
      } else if (this.turn) {
        this.turn.deadline = Date.now() + left;
        this.arm("turn", left);
      } else this.step();
      this.wakeBot();
    } else this.maybeStart();
    this.frozen = null;
    this.changed();
  }

  updateSettings(partial: Record<string, unknown>) {
    const next = mergeSettings(this.settings, partial);
    if (!validateSettings(next)) fail("badSettings");
    if (next.mode !== this.settings.mode) {
      // Switching between cash and tournament only before anyone has a seat.
      if (this.started || this.players.some(p => p.status !== "spectator")) fail("badSettings");
      this.tourney = next.mode === "tournament" ? newTourney() : null;
    }
    if (next.standUp === 0) this.standUpState = null;
    const highest = Math.max(-1, ...this.players.filter(p => p.status !== "spectator").map(p => p.seat!));
    if (highest >= next.maxSeats) fail("badSettings"); // someone sits in a seat that would disappear
    this.settings = next;
    this.system("settings");
    this.changed();
  }

  // ---------------- chat ----------------
  say(playerId: string | null, text: unknown) {
    if (typeof text !== "string") fail("badInput");
    const t = (text as string).replace(/\p{Cc}/gu, "").trim().slice(0, LIMITS.chatLength);
    if (!t) return;
    const key = playerId ?? "host";
    const now = Date.now();
    if (now - (this.lastChat.get(key) ?? 0) < 500) fail("slowDown");
    this.lastChat.set(key, now);
    const p = playerId ? this.byId(playerId) : null;
    this.pushChat({ playerId, name: p ? p.name : "Host", kind: p ? "player" : "host", text: t });
  }

  system(key: SystemKey, vars: Record<string, string | number> = {}) {
    this.pushChat({ playerId: null, name: "", kind: "system", text: fillVars(SYSTEM_MSGS[key].en, vars), sys: { key, vars } });
  }

  private pushChat(m: Omit<ChatMsg, "id" | "at">) {
    const msg: ChatMsg = { id: ++this.chatId, at: Date.now(), ...m };
    this.chat.push(msg);
    if (this.chat.length > LIMITS.chat) this.chat.splice(0, this.chat.length - LIMITS.chat);
    this.hooks.onChat?.(msg);
  }

  // ---------------- in-hand actions ----------------
  act(playerId: string, action: Action) {
    const seat = this.mySeatInHand(playerId);
    if (this.paused) fail("paused");
    const h = this.hand!;
    if (h.actor !== seat) fail("notYourTurn");
    this.useTime(seat);
    try {
      h.act(seat, action);
    } catch {
      fail("illegalAction");
    }
    this.step();
    this.changed();
  }

  voteRunItTwice(playerId: string, yes: boolean) {
    const seat = this.mySeatInHand(playerId);
    if (this.paused) fail("paused");
    if (this.hand!.phase !== "ritVote") fail("noVote");
    if (this.hand!.p(seat).folded) fail("noVote");
    this.hand!.voteRunItTwice(seat, !!yes);
    this.step();
    this.changed();
  }

  /** Show your cards after the hand. */
  show(playerId: string) {
    const h = this.hand;
    const hp = h?.players.find(x => x.id === playerId);
    if (!h || !hp || !h.isOver) fail("cannotShow");
    h!.show(hp!.seat);
    this.payBounty();
    this.changed();
  }

  private mySeatInHand(playerId: string): number {
    const hp = this.handLive ? this.hand!.players.find(x => x.id === playerId) : undefined;
    return hp ? hp.seat : fail("notYourTurn");
  }

  // ---------------- the hand loop ----------------
  private maybeStart() {
    if (this.started && !this.paused && !this.handLive && this.timerKind == null) {
      this.arm("next", TIMING.startDelay);
    }
  }

  /** Players who will be dealt into the next hand. */
  dealable(): PlayerRec[] {
    if (this.tourney && this.tourney.status !== "running") return [];
    // In a tournament, players who are away are still dealt in (and fold), as in any tournament.
    const inTourney = !!this.tourney;
    const list = this.players
      .filter(p => p.status === "seated" && p.stack > 0 && (inTourney || !p.sittingOut) && !p.leaving && !p.kicked)
      .sort((a, b) => a.seat! - b.seat!);
    // Practice table: the bots only play while at least one person is playing.
    if (this.practice && !list.some(p => !p.bot)) return [];
    return list;
  }

  private startHand() {
    if (!this.started || this.paused || this.handLive) return;
    const dealt = this.dealable();
    if (dealt.length < 2) { this.changed(); return; }
    const seats = dealt.map(p => p.seat!);
    this.button = this.button == null
      ? seats[Math.floor(Math.random() * seats.length)]
      : clockwiseFrom(seats, this.button)[0];
    const s = { ...this.settings };
    const t = this.tourney;
    if (t) {
      // Blinds come from the level the clock is in; a new level starts with the next hand.
      const levels = s.tournament.levels;
      const lv = Math.min(levelAt(levels, this.elapsed()).index, levels.length - 1);
      if (lv !== t.level) {
        t.level = lv;
        const L = levels[lv];
        if (L.ante) this.system("levelUpAnte", { level: lv + 1, sb: L.smallBlind, bb: L.bigBlind, ante: L.ante });
        else this.system("levelUp", { level: lv + 1, sb: L.smallBlind, bb: L.bigBlind });
      }
      const L = levels[Math.min(t.level, levels.length - 1)];
      Object.assign(s, { smallBlind: L.smallBlind, bigBlind: L.bigBlind, ante: L.ante });
    }
    const bomb = this.bombNext || (s.bombPotEvery > 0 && (this.handNumber + 1) % s.bombPotEvery === 0);
    this.bombNext = false;
    let straddleSeat: number | null = null;
    if (s.straddle && !bomb && seats.length > 2) {
      const bbSeat = clockwiseFrom(seats, this.button)[1];
      const utg = clockwiseFrom(seats, bbSeat)[0];
      const up = dealt.find(p => p.seat === utg);
      if (up?.straddle && !up.sittingOut) straddleSeat = utg;
    }
    if (s.standUp > 0) {
      let st = this.standUpState ?? newStandUp(dealt.map(p => p.id));
      for (const p of dealt) st = standUpAddPlayer(st, p.id);
      for (const id of st.participants) {
        if (!this.players.some(p => p.id === id && p.status === "seated")) st = standUpRemovePlayer(st, id);
      }
      this.standUpState = st;
    }
    this.handSettings = s;
    this.bountyPaid = false;
    this.hand = new Hand({
      variant: s.variant, smallBlind: s.smallBlind, bigBlind: s.bigBlind, ante: s.ante, bbAnte: s.bbAnte,
      runItTwice: s.runItTwice, stagedRunout: true, button: this.button,
      bombPotAnte: bomb ? s.bombPotBB * s.bigBlind : 0, straddleSeat,
      players: dealt.map(p => ({ seat: p.seat!, id: p.id, stack: p.stack })),
      deck: this.hooks.deck?.(),
    });
    this.handNumber++;
    this.handStartedAt = Date.now();
    this.turn = null;
    this.ritDeadline = null;
    this.save(); // stacks from before the hand, so a crash cancels it cleanly
    this.step();
    this.changed();
  }

  /**
   * Moves the hand along after anything changes: auto-acts for players who are away or leaving,
   * starts the clock for whoever is next, or wraps the hand up.
   */
  private step() {
    const h = this.hand;
    if (!h || this.paused && !h.isOver) return;
    for (let guard = 0; guard < 500; guard++) {
      if (h.isOver) return this.finishHand();
      if (h.phase === "ritVote") {
        this.turn = null;
        for (const hp of h.live) {
          const p = this.byId(hp.id);
          if ((p.sittingOut || p.leaving || p.kicked) && !(hp.seat in h.ritVotes)) {
            h.voteRunItTwice(hp.seat, false);
            break;
          }
        }
        if (h.phase !== "ritVote") continue;
        if (this.timerKind !== "rit") {
          this.ritDeadline = Date.now() + TIMING.ritVote;
          this.arm("rit", TIMING.ritVote);
        }
        this.wakeBot();
        return;
      }
      if (h.phase === "runout") {
        // Everyone is all in: the next street comes on a timer.
        this.turn = null;
        if (this.timerKind !== "runout") this.arm("runout", TIMING.runoutStep);
        return;
      }
      const seat = h.actor!;
      const p = this.byId(h.p(seat).id);
      if (p.leaving || p.kicked) { h.act(seat, { type: "fold" }); continue; }
      if (p.sittingOut) { h.timeout(seat); continue; }
      const ms = this.settings.actionTime * 1000;
      this.turn = { seat, deadline: Date.now() + ms, timeBank: false };
      this.arm("turn", ms);
      this.wakeBot();
      return;
    }
    throw new Error("Hand loop did not settle");
  }

  // ---------------- bots ----------------
  /** If a bot has to act or vote, let it move after a short "thinking" pause. */
  private wakeBot() {
    if (this.botTimer || this.paused || !this.handLive) return;
    const h = this.hand!;
    const waiting = h.phase === "ritVote"
      ? h.live.some(hp => !(hp.seat in h.ritVotes) && this.byId(hp.id).bot)
      : h.actor != null && !!this.byId(h.p(h.actor).id).bot;
    if (!waiting) return;
    const ms = TIMING.botMin + Math.random() * (TIMING.botMax - TIMING.botMin);
    this.botTimer = setTimeout(() => { this.botTimer = null; this.botMove(); }, ms);
  }

  private clearBotTimer() {
    if (this.botTimer) clearTimeout(this.botTimer);
    this.botTimer = null;
  }

  private botMove() {
    if (this.paused || !this.handLive) return;
    const h = this.hand!;
    if (h.phase === "ritVote") {
      const hp = h.live.find(x => !(x.seat in h.ritVotes) && this.byId(x.id).bot);
      if (hp) this.voteRunItTwice(hp.id, botVote());
      this.wakeBot();
      return;
    }
    if (h.actor == null) return;
    const hp = h.p(h.actor);
    const p = this.byId(hp.id);
    const legal = h.legal(h.actor);
    if (!p.bot || !legal) return;
    let action: Action;
    try {
      const spot = {
        variant: h.variant, hole: hp.hole, board: h.board, opponents: h.live.length - 1,
        pot: h.potTotal, legal, currentBet: h.currentBet, stack: hp.stack,
      };
      action = this.practice ? basicDecide({ ...spot, bigBlind: h.bb }) : botDecide(spot);
      this.act(p.id, action);
    } catch {
      this.act(p.id, legal.check ? { type: "check" } : { type: "fold" });
    }
  }

  /** A player who just went away may be the one we are waiting on. */
  private nudgeHand() {
    if (!this.handLive || this.paused) return;
    const h = this.hand!;
    const waitingOn = h.phase === "ritVote" ? h.live.map(x => x.id) : h.actor != null ? [h.p(h.actor).id] : [];
    if (waitingOn.some(id => { const p = this.byId(id); return p.sittingOut || p.leaving || p.kicked; })) {
      if (this.turn) this.useTime(this.turn.seat);
      this.step();
      this.changed();
    }
  }

  /** Charges time bank seconds used on this turn. */
  private useTime(seat: number) {
    if (!this.turn || this.turn.seat !== seat || !this.turn.timeBank) return;
    const p = this.byId(this.hand!.p(seat).id);
    p.timeBank = Math.max(0, Math.floor((this.turn.deadline - Date.now()) / 1000));
  }

  private onTimer(kind: TimerKind) {
    this.timer = null;
    this.timerKind = null;
    if (kind === "next") return this.startHand();
    if (this.paused || !this.handLive) return;
    const h = this.hand!;
    if (kind === "rit") {
      this.ritDeadline = null;
      h.resolveRunItTwice();
    } else if (kind === "runout") {
      if (h.phase === "runout") h.dealRunout();
    } else if (this.turn) {
      const p = this.byId(h.p(this.turn.seat).id);
      if (!this.turn.timeBank && p.timeBank > 0) {
        this.turn = { seat: this.turn.seat, deadline: Date.now() + p.timeBank * 1000, timeBank: true };
        this.arm("turn", p.timeBank * 1000);
        this.changed(false);
        return;
      }
      if (this.turn.timeBank) p.timeBank = 0;
      h.timeout(this.turn.seat);
      p.sittingOut = true;
      this.system("timedOut", { name: p.name });
    }
    this.step();
    this.changed();
  }

  private finishHand() {
    const h = this.hand!;
    this.clearTimer();
    this.turn = null;
    this.ritDeadline = null;
    for (const hp of h.players) {
      const p = this.players.find(x => x.id === hp.id);
      if (p) p.stack = hp.stack;
    }
    this.hooks.onHandDone?.({
      gameId: this.id, number: this.handNumber, startedAt: this.handStartedAt, endedAt: Date.now(),
      settings: this.handSettings ?? { ...this.settings }, button: h.button,
      players: h.players.map(hp => ({
        seat: hp.seat, id: hp.id, name: this.players.find(x => x.id === hp.id)?.name ?? "?",
        startStack: hp.startStack, endStack: hp.stack, hole: hp.hole.slice(),
      })),
      boards: h.result!.boards, events: h.events.slice(), result: h.result!,
    });
    if ((this.handSettings?.sevenDeuce ?? 0) > 0) {
      // Bots always show a winning 7-2 to collect the bounty.
      for (const hp of h.players) {
        if ((h.result!.payouts[hp.seat] ?? 0) > 0 && isSevenDeuce(hp.hole) && this.players.find(x => x.id === hp.id)?.bot) h.show(hp.seat);
      }
    }
    this.payBounty();
    this.standUpAfter(h);
    this.settle(new Map(h.players.map(hp => [hp.id, hp.startStack])));
    if (this.tourney?.status === "finished") return;
    const r = h.result!;
    this.arm("next", !r.showdown ? TIMING.afterFoldWin : r.boards.length === 2 ? TIMING.afterRunTwice : TIMING.afterShowdown);
  }

  /** 7-2 bounty: a pot winner holding 7-2 who has shown it collects from everyone else dealt in. Once per hand. */
  private payBounty() {
    const h = this.hand;
    const amount = this.handSettings?.sevenDeuce ?? 0;
    if (!h || !h.isOver || !h.result || this.bountyPaid || amount <= 0) return;
    const winner = h.players.find(hp => (h.result!.payouts[hp.seat] ?? 0) > 0 && hp.shown && isSevenDeuce(hp.hole));
    if (!winner) return;
    this.bountyPaid = true;
    const transfers: Transfer[] = [];
    for (const hp of h.players) {
      if (hp.id === winner.id) continue;
      const p = this.players.find(x => x.id === hp.id && x.status === "seated");
      if (p) transfers.push({ from: p.id, to: winner.id, amount: Math.min(amount, p.stack), reason: "sevenDeuce" });
    }
    this.applyTransfers(transfers);
    this.system("sevenDeuce", { name: this.byId(winner.id).name, n: amount });
  }

  /** Stand up game: pot winners sit down; the last one standing pays everyone. */
  private standUpAfter(h: Hand) {
    const amount = this.handSettings?.standUp ?? 0;
    if (!this.standUpState || amount <= 0 || !h.result) return;
    const winners = h.players.filter(hp => (h.result!.payouts[hp.seat] ?? 0) > 0).map(hp => hp.id);
    const stacks = Object.fromEntries(this.players.map(p => [p.id, p.stack]));
    const out = standUpAfterHand(this.standUpState, winners, stacks, amount);
    this.standUpState = out.state;
    if (out.loser) {
      this.applyTransfers(out.transfers);
      this.system("standUpPaid", { name: this.byId(out.loser).name, n: amount });
    } else if (out.reset) this.system("standUpSplit");
  }

  /** Moves chips between players between hands (side games). */
  private applyTransfers(list: Transfer[]) {
    for (const tr of list) {
      const from = this.byId(tr.from), to = this.byId(tr.to);
      const amt = Math.min(tr.amount, from.stack);
      from.stack -= amt;
      to.stack += amt;
    }
  }

  /** Tournament: players with no chips left are out; places and prizes are handed out. */
  private eliminate(startStacks: Map<string, number>) {
    const t = this.tourney;
    if (!t || t.status !== "running" || this.handLive) return;
    const seated = this.players.filter(p => p.status === "seated");
    const out = seated.filter(p => p.stack === 0);
    const alive = seated.filter(p => p.stack > 0);
    if (!out.length && alive.length > 1) return;
    const busted = out.map(p => ({ id: p.id, startStack: startStacks.get(p.id) ?? 0, seat: p.seat! }));
    for (const { id, place } of placesFor(alive.length + out.length, busted)) {
      const p = this.byId(id);
      const prize = t.prizes[place - 1] ?? 0;
      t.results.push({ playerId: p.id, name: p.name, place, prize });
      if (prize > 0) {
        this.log(p, "cashout", prize);
        this.system("bustedPaid", { name: p.name, place, prize });
      } else this.system("busted", { name: p.name, place });
      Object.assign(p, { status: "spectator", seat: null, stack: 0, leaving: false, kicked: false, sittingOut: false, straddle: false });
    }
    if (alive.length === 1) {
      const w = alive[0];
      const prize = t.prizes[0] ?? 0;
      t.results.push({ playerId: w.id, name: w.name, place: 1, prize });
      if (prize > 0) {
        this.log(w, "cashout", prize);
        this.system("tourneyWonPaid", { name: w.name, prize });
      } else this.system("tourneyWon", { name: w.name });
      t.status = "finished";
      this.stopClock();
      this.clearTimer();
    }
    t.results.sort((a, b) => a.place - b.place);
  }

  /** For players not in a running hand: apply approved chips, stack edits and leaving. */
  private settle(startStacks?: Map<string, number>) {
    const t = this.tourney;
    const starts = new Map(startStacks);
    for (const p of this.players) {
      if (p.status !== "seated" || this.inLiveHand(p)) continue;
      if (!starts.has(p.id)) starts.set(p.id, p.stack);
      if (t?.status === "running" && p.kicked) {
        p.stack = 0; // removed from a running tournament: knocked out
        p.pendingStack = null;
        continue;
      }
      if (t && (p.leaving || p.kicked)) {
        // Leaving before the tournament starts gives the entry back; after it ends there is nothing to cash out.
        if (t.status === "registering" && this.settings.tournament.buyIn > 0) this.log(p, "cashout", this.settings.tournament.buyIn);
        if (p.leaving) this.system("left", { name: p.name, n: 0 });
        Object.assign(p, { status: "spectator", seat: null, stack: 0, leaving: false, kicked: false, sittingOut: false, straddle: false });
        continue;
      }
      if (p.pendingStack != null) {
        const delta = p.pendingStack - p.stack;
        if (delta && !t) this.log(p, "adjust", delta);
        p.stack = p.pendingStack;
        p.pendingStack = null;
      }
      if ((p.bot || this.practice) && !t && p.stack === 0 && !p.leaving && !p.kicked) {
        // Bots in a cash game (and everyone at the practice table) buy back in by themselves.
        this.log(p, "rebuy", this.settings.defaultBuyIn);
        p.stack = this.settings.defaultBuyIn;
      }
      if (p.leaving || p.kicked) {
        this.log(p, "cashout", p.stack);
        if (p.leaving) this.system("left", { name: p.name, n: p.stack });
        Object.assign(p, {
          status: "spectator", seat: null, stack: 0, leaving: false, kicked: false,
          sittingOut: false, straddle: false,
        });
      }
    }
    this.eliminate(starts);
  }

  private arm(kind: TimerKind, ms: number) {
    this.clearTimer();
    this.timerKind = kind;
    this.timer = setTimeout(() => this.onTimer(kind), ms);
  }

  private clearTimer() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.timerKind = null;
  }

  /** Stops timers (when the server shuts down or the room is unloaded). */
  dispose() {
    this.clearTimer();
    this.clearBotTimer();
    if (this.sweeper) clearInterval(this.sweeper);
    this.sweeper = null;
  }

  // ---------------- ledger ----------------
  private log(p: PlayerRec, kind: LedgerEntry["kind"], amount: number) {
    if (this.practice) return; // play chips only
    this.ledger.push({ at: Date.now(), playerId: p.id, name: p.name, kind, amount });
  }

  ledgerRows(): LedgerRow[] {
    const rows = new Map<string, LedgerRow>();
    for (const e of this.ledger) {
      const r = rows.get(e.playerId) ?? { playerId: e.playerId, name: e.name, buyIn: 0, cashOut: 0, stack: 0, net: 0 };
      if (e.kind === "cashout") r.cashOut += e.amount; else r.buyIn += e.amount;
      rows.set(e.playerId, r);
    }
    for (const r of rows.values()) {
      const p = this.players.find(x => x.id === r.playerId);
      if (p) r.name = p.name;
      // While a hand runs this is the stack from before it, so the nets always add up to zero.
      r.stack = p?.status === "seated" ? p.stack : 0;
      // Tournament chips are not money: the result is prize minus entry.
      r.net = this.tourney ? r.cashOut - r.buyIn : r.cashOut + r.stack - r.buyIn;
    }
    return [...rows.values()];
  }

  // ---------------- helpers ----------------
  /** Player sitting in or asking for this seat. */
  seatHolder(seat: number) {
    return this.players.find(p => p.seat === seat && p.status !== "spectator") ?? null;
  }

  private save() { this.hooks.onSave?.(this.snapshot()); }

  /** Saves (unless only presence changed) and tells the server to send fresh views. */
  private changed(persist = true) {
    if (persist) this.save();
    this.hooks.onChange?.();
  }
}

function newTourney(): TourneyState {
  return { status: "registering", elapsedMs: 0, level: 0, entrants: 0, prizes: [], results: [] };
}
