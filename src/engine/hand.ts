// One hand of poker as a state machine. Pure logic: no timers, no I/O.
// The room (server) feeds it actions and reads its state.
import { type Card, shuffledDeck } from "./cards.ts";
import { type HandValue, type Variant, bestHand, holeCount, isOmaha } from "./evaluate.ts";
import { buildPots, clockwiseFrom, type Pot, splitPot } from "./pots.ts";

export type Street = "preflop" | "flop" | "turn" | "river";
/** "runout": everyone is all in and the rest of the board is dealt one street at a time (see dealRunout). */
export type Phase = Street | "ritVote" | "runout" | "complete";

export interface SeatIn { seat: number; id: string; stack: number }

export interface HandConfig {
  variant: Variant;
  smallBlind: number;
  bigBlind: number;
  /** Dead ante from every player (or only from the big blind, with bbAnte). */
  ante?: number;
  /** Big blind ante: the big blind alone posts the ante, after the blinds (the blind comes first if they are short). */
  bbAnte?: boolean;
  /** If > 0 this is a bomb pot: everyone posts this, no preflop betting, play starts on the flop. */
  bombPotAnte?: number;
  /** Seat that posts a 2x big blind straddle. Must be the player left of the big blind (UTG). */
  straddleSeat?: number | null;
  /** Offer run it twice when players are all in before the river. */
  runItTwice?: boolean;
  /**
   * When everyone is all in, stop in the "runout" phase and deal each remaining street only when
   * dealRunout() is called (the table uses this to show the board a street at a time). Off: deal it all at once.
   */
  stagedRunout?: boolean;
  /** Seat of the dealer button. Must be one of the players' seats. */
  button: number;
  players: SeatIn[];
  /** Fixed deck order, for tests. Defaults to a secure shuffle. */
  deck?: Card[];
}

export interface HandPlayer {
  seat: number;
  id: string;
  startStack: number;
  stack: number;
  hole: Card[];
  /** Chips put in on the current street. */
  streetBet: number;
  /** Chips put in during the whole hand, including antes. */
  total: number;
  folded: boolean;
  allIn: boolean;
  /** Has acted since the last full raise; if so, a short all-in raise does not let them raise again. */
  actedSinceFullRaise: boolean;
  needsAction: boolean;
  lastAction: string | null;
  shown: boolean;
}

export type Action =
  | { type: "fold" }
  | { type: "check" }
  | { type: "call" }
  /** Bet or raise to a total of `to` chips on this street. */
  | { type: "raise"; to: number };

export interface Legal {
  fold: boolean;
  check: boolean;
  /** Chips needed to call (0 when checking is possible). */
  call: number;
  /** Allowed raise-to totals, or null when raising is not allowed. */
  raise: { min: number; max: number } | null;
}

export interface PotResult {
  amount: number;
  eligible: number[];
  /** Which board this share was played on (0, or 1 for the second run). */
  run: number;
  winners: { seat: number; amount: number }[];
  value: HandValue | null;
}

export interface HandResult {
  showdown: boolean;
  boards: Card[][];
  pots: PotResult[];
  /** Chips each seat collected from pots. */
  payouts: Record<number, number>;
  /** Each live player's best hand on each board (showdown only). */
  values: Record<number, HandValue[]>;
}

export type HandEvent =
  | { t: "post"; seat: number; kind: "ante" | "bomb" | "sb" | "bb" | "straddle"; amount: number; allIn: boolean }
  | { t: "act"; seat: number; action: "fold" | "check" | "call" | "bet" | "raise"; amount: number; to: number; allIn: boolean }
  | { t: "street"; street: Street; cards: Card[] }
  | { t: "return"; seat: number; amount: number }
  | { t: "rit"; runs: 1 | 2 }
  | { t: "runout"; run: number; cards: Card[] }
  | { t: "win"; seat: number; amount: number; run: number; potIndex: number; value: HandValue | null }
  | { t: "show"; seat: number; cards: Card[] };

export class Hand {
  readonly variant: Variant;
  readonly sb: number;
  readonly bb: number;
  readonly button: number;
  readonly sbSeat: number;
  readonly bbSeat: number;
  readonly straddleSeat: number | null;
  readonly isBombPot: boolean;
  /** Big blind ante actually posted (BB ante games): dead money for the main pot. */
  bbAnteDead = 0;
  readonly runItTwiceAllowed: boolean;
  readonly stagedRunout: boolean;
  readonly players: HandPlayer[];
  readonly events: HandEvent[] = [];

  phase: Phase = "preflop";
  board: Card[] = [];
  actor: number | null = null;
  currentBet = 0;
  minRaiseInc = 0;
  /** Bet level after the last full raise; used to decide when short all-ins add up to a reopening raise. */
  private lastFullLevel = 0;
  private deck: Card[];
  ritVotes: Record<number, boolean> = {};
  runs: 1 | 2 = 1;
  result: HandResult | null = null;

  constructor(cfg: HandConfig) {
    if (cfg.players.length < 2) throw new Error("A hand needs at least 2 players");
    if (cfg.players.length * holeCount(cfg.variant) + 5 > 52) throw new Error("Too many players for this game type");
    this.variant = cfg.variant;
    this.sb = cfg.smallBlind;
    this.bb = cfg.bigBlind;
    this.button = cfg.button;
    this.runItTwiceAllowed = !!cfg.runItTwice;
    this.stagedRunout = !!cfg.stagedRunout;
    this.deck = cfg.deck ? cfg.deck.slice() : shuffledDeck();
    this.players = [...cfg.players]
      .sort((a, b) => a.seat - b.seat)
      .map(p => ({
        seat: p.seat, id: p.id, startStack: p.stack, stack: p.stack, hole: [],
        streetBet: 0, total: 0, folded: false, allIn: false,
        actedSinceFullRaise: false, needsAction: false, lastAction: null, shown: false,
      }));
    if (!this.players.some(p => p.seat === cfg.button)) throw new Error("Button must be on a player's seat");

    const order = this.orderAfter(this.button); // left of the button first
    const headsUp = this.players.length === 2;
    this.sbSeat = headsUp ? this.button : order[0];
    this.bbSeat = headsUp ? order[0] : order[1];
    this.isBombPot = (cfg.bombPotAnte ?? 0) > 0;
    const utg = this.orderAfter(this.bbSeat)[0];
    this.straddleSeat =
      !this.isBombPot && !headsUp && cfg.straddleSeat != null && cfg.straddleSeat === utg ? utg : null;

    // Dead money first: antes or the bomb pot ante.
    const dead = this.isBombPot ? cfg.bombPotAnte! : cfg.ante ?? 0;
    const bbAnte = !this.isBombPot && !!cfg.bbAnte;
    if (dead > 0 && !bbAnte) for (const p of this.players) this.post(p, dead, this.isBombPot ? "bomb" : "ante", false);

    if (!this.isBombPot) {
      this.post(this.p(this.sbSeat), this.sb, "sb", true);
      this.post(this.p(this.bbSeat), this.bb, "bb", true);
      if (this.straddleSeat != null) this.post(this.p(this.straddleSeat), this.bb * 2, "straddle", true);
      const bbp = this.p(this.bbSeat);
      if (bbAnte && dead > 0 && bbp.stack > 0) {
        const before = bbp.total;
        this.post(bbp, dead, "ante", false);
        this.bbAnteDead = bbp.total - before;
      }
      this.currentBet = this.straddleSeat != null ? this.bb * 2 : this.bb;
      this.minRaiseInc = this.currentBet;
      this.lastFullLevel = this.currentBet;
    }

    // Deal hole cards one at a time, starting left of the button.
    for (let round = 0; round < holeCount(this.variant); round++)
      for (const seat of order) this.p(seat).hole.push(this.deck.shift()!);

    if (this.isBombPot) {
      this.dealStreet("flop");
      this.startBetting();
    } else {
      for (const p of this.players) if (!p.allIn) { p.needsAction = true; p.actedSinceFullRaise = false; }
      // If blinds/antes put everyone else all in, a player with nothing to call has no decision to make.
      if (this.canActCount < 2) for (const p of this.players) if (p.streetBet >= this.currentBet) p.needsAction = false;
      this.actor = this.nextNeeding(this.straddleSeat ?? this.bbSeat);
    }
    this.progress();
  }

  // ---------------- queries ----------------
  p(seat: number): HandPlayer {
    const pl = this.players.find(x => x.seat === seat);
    if (!pl) throw new Error(`No player in seat ${seat}`);
    return pl;
  }
  has(seat: number) { return this.players.some(x => x.seat === seat); }
  get live() { return this.players.filter(x => !x.folded); }
  private get canActCount() { return this.players.filter(x => !x.folded && !x.allIn).length; }
  /** All chips in the middle, including bets on the current street. */
  get potTotal() { return this.players.reduce((s, x) => s + x.total, 0); }
  /**
   * Main pot and side pots (with `collectedOnly`, only chips from earlier streets).
   * The big blind ante is dead money: it never makes a side pot of its own and always goes
   * to the main pot, which every player still in can win, even one all in for less than a big blind.
   */
  pots(collectedOnly = false): Pot[] {
    const pots = buildPots(this.players.map(x => ({
      seat: x.seat,
      amount: x.total - (collectedOnly ? x.streetBet : 0) - (x.seat === this.bbSeat ? this.bbAnteDead : 0),
      folded: x.folded,
    })));
    if (this.bbAnteDead > 0) {
      if (pots.length) pots[0].amount += this.bbAnteDead;
      else pots.push({ amount: this.bbAnteDead, eligible: this.live.map(x => x.seat) });
    }
    return pots;
  }
  /** Chips already collected into the pot from earlier streets. */
  get potCollected() { return this.players.reduce((s, x) => s + x.total - x.streetBet, 0); }
  get isOver() { return this.phase === "complete"; }

  private orderAfter(seat: number) { return clockwiseFrom(this.players.map(x => x.seat), seat); }

  legal(seat: number): Legal | null {
    if (this.actor !== seat || !isStreet(this.phase)) return null;
    const pl = this.p(seat);
    const toCall = Math.max(0, this.currentBet - pl.streetBet);
    const maxTotal = pl.streetBet + pl.stack;
    const othersCanAct = this.players.some(x => x.seat !== seat && !x.folded && !x.allIn);
    let raise: Legal["raise"] = null;
    if (!pl.actedSinceFullRaise && pl.stack > toCall && othersCanAct) {
      let max = maxTotal;
      if (isOmaha(this.variant)) max = Math.min(max, this.currentBet + this.potTotal + toCall); // pot limit
      let min = Math.min(this.currentBet + this.minRaiseInc, maxTotal); // short all-in is allowed
      if (min > max) min = max;
      raise = { min, max };
    }
    return { fold: true, check: toCall === 0, call: Math.min(toCall, pl.stack), raise };
  }

  // ---------------- actions ----------------
  act(seat: number, action: Action): void {
    const legal = this.legal(seat);
    if (!legal) throw new Error("Not your turn");
    const pl = this.p(seat);
    const before = this.currentBet;
    switch (action.type) {
      case "fold":
        pl.folded = true;
        this.events.push({ t: "act", seat, action: "fold", amount: 0, to: pl.streetBet, allIn: false });
        break;
      case "check":
        if (!legal.check) throw new Error("Cannot check");
        this.events.push({ t: "act", seat, action: "check", amount: 0, to: pl.streetBet, allIn: false });
        break;
      case "call": {
        if (legal.check) throw new Error("Nothing to call");
        const amt = legal.call;
        this.pay(pl, amt);
        this.events.push({ t: "act", seat, action: "call", amount: amt, to: pl.streetBet, allIn: pl.allIn });
        break;
      }
      case "raise": {
        if (!legal.raise) throw new Error("Cannot raise");
        const to = Math.floor(action.to);
        if (!(to >= legal.raise.min && to <= legal.raise.max)) {
          throw new Error(`Raise must be between ${legal.raise.min} and ${legal.raise.max}`);
        }
        if (to <= before) throw new Error("Raise must be more than the current bet");
        const paid = to - pl.streetBet;
        this.pay(pl, paid);
        const inc = to - before;
        if (inc >= this.minRaiseInc) {
          this.minRaiseInc = inc;
          this.lastFullLevel = to;
          this.reopen(seat);
        } else if (to - this.lastFullLevel >= this.minRaiseInc) {
          // Several short all-ins that add up to a full raise reopen the betting.
          this.lastFullLevel = to;
          this.reopen(seat);
        }
        this.currentBet = to;
        for (const x of this.players) if (x.seat !== seat && !x.folded && !x.allIn) x.needsAction = true;
        this.events.push({ t: "act", seat, action: before === 0 ? "bet" : "raise", amount: paid, to, allIn: pl.allIn });
        break;
      }
    }
    pl.lastAction = action.type === "raise" ? (before === 0 ? "bet" : "raise") : action.type;
    if (pl.allIn && action.type !== "fold") pl.lastAction = "allin";
    pl.actedSinceFullRaise = true;
    pl.needsAction = false;
    this.progress();
  }

  /** What to do when a player's clock runs out: check if possible, otherwise fold. */
  timeout(seat: number) {
    const legal = this.legal(seat);
    if (!legal) return;
    this.act(seat, legal.check ? { type: "check" } : { type: "fold" });
  }

  /** Run it twice vote. Any "no" means run once; all "yes" means run twice. */
  voteRunItTwice(seat: number, yes: boolean) {
    if (this.phase !== "ritVote") throw new Error("No vote in progress");
    const pl = this.p(seat);
    if (pl.folded) throw new Error("Not in the hand");
    this.ritVotes[seat] = yes;
    if (!yes) return this.resolveRunItTwice();
    if (this.live.every(x => this.ritVotes[x.seat])) this.resolveRunItTwice();
  }

  /** Ends the vote (also used when the vote clock runs out: missing votes count as no). */
  resolveRunItTwice() {
    if (this.phase !== "ritVote") return;
    const enoughCards = this.deck.length >= (5 - this.board.length) * 2;
    this.runs = enoughCards && this.live.every(x => this.ritVotes[x.seat]) ? 2 : 1;
    this.events.push({ t: "rit", runs: this.runs });
    this.runOut();
  }

  /** Show cards after the hand (e.g. to claim a 7-2 bounty, or just to show a bluff). */
  show(seat: number) {
    if (this.phase !== "complete") throw new Error("Hand is not over");
    const pl = this.p(seat);
    if (pl.shown) return;
    pl.shown = true;
    this.events.push({ t: "show", seat, cards: pl.hole.slice() });
  }

  // ---------------- internals ----------------
  private post(pl: HandPlayer, amount: number, kind: "ante" | "bomb" | "sb" | "bb" | "straddle", live: boolean) {
    const amt = Math.min(amount, pl.stack);
    pl.stack -= amt;
    pl.total += amt;
    if (live) pl.streetBet += amt;
    if (pl.stack === 0) pl.allIn = true;
    this.events.push({ t: "post", seat: pl.seat, kind, amount: amt, allIn: pl.allIn });
  }

  private pay(pl: HandPlayer, amount: number) {
    const amt = Math.min(amount, pl.stack);
    pl.stack -= amt;
    pl.streetBet += amt;
    pl.total += amt;
    if (pl.stack === 0) pl.allIn = true;
  }

  private reopen(raiser: number) {
    for (const x of this.players) if (x.seat !== raiser) x.actedSinceFullRaise = false;
  }

  private nextNeeding(after: number): number | null {
    for (const seat of this.orderAfter(after)) {
      const x = this.p(seat);
      if (!x.folded && !x.allIn && x.needsAction) return seat;
    }
    return null;
  }

  private startBetting() {
    for (const x of this.players) x.streetBet = 0;
    this.currentBet = 0;
    this.minRaiseInc = this.bb;
    this.lastFullLevel = 0;
    const canAct = this.canActCount;
    for (const x of this.players) {
      x.actedSinceFullRaise = false;
      x.needsAction = canAct >= 2 && !x.folded && !x.allIn;
    }
    this.actor = this.nextNeeding(this.button);
  }

  private dealStreet(street: Street) {
    const n = street === "flop" ? 3 : 1;
    const cards = this.deck.splice(0, n);
    this.board.push(...cards);
    this.phase = street;
    this.events.push({ t: "street", street, cards });
  }

  /** Gives back the part of the top bet that nobody called. */
  private returnUncalled() {
    const sorted = [...this.players].sort((a, b) => b.streetBet - a.streetBet);
    const [top, second] = sorted;
    const extra = top.streetBet - (second?.streetBet ?? 0);
    if (extra > 0) {
      top.streetBet -= extra;
      top.total -= extra;
      top.stack += extra;
      if (top.stack > 0) top.allIn = false;
      this.events.push({ t: "return", seat: top.seat, amount: extra });
    }
  }

  private progress() {
    for (;;) {
      if (this.phase === "complete" || this.phase === "ritVote") return;
      if (this.live.length === 1) return this.finishByFold();
      const next = this.actor != null && this.p(this.actor).needsAction && !this.p(this.actor).folded && !this.p(this.actor).allIn
        ? this.actor
        : this.nextNeeding(this.actor ?? this.button);
      if (next != null) { this.actor = next; return; }

      // Betting round is over.
      this.actor = null;
      this.returnUncalled();
      if (this.phase === "river") return this.showdown([this.board]);
      if (this.canActCount >= 2) {
        this.dealStreet(this.phase === "preflop" ? "flop" : this.phase === "flop" ? "turn" : "river");
        this.startBetting();
        continue;
      }
      // Everyone (or all but one) is all in: no more betting.
      for (const x of this.players) x.streetBet = 0;
      if (this.runItTwiceAllowed && this.live.length >= 2 && this.board.length < 5) {
        this.phase = "ritVote";
        this.ritVotes = {};
        return;
      }
      return this.runOut();
    }
  }

  /** Staged run-out: deals the next street; after the river, the showdown. */
  dealRunout() {
    if (this.phase !== "runout") throw new Error("No run-out in progress");
    this.dealStreet(this.board.length === 0 ? "flop" : this.board.length === 3 ? "turn" : "river");
    this.phase = "runout";
    if (this.board.length >= 5) this.showdown([this.board]);
  }

  private runOut() {
    const missing = 5 - this.board.length;
    if (this.stagedRunout && this.runs === 1 && missing > 0) {
      // Hands are turned face up first, then the board comes a street at a time.
      for (const x of this.live) {
        if (!x.shown) { x.shown = true; this.events.push({ t: "show", seat: x.seat, cards: x.hole.slice() }); }
      }
      this.phase = "runout";
      return;
    }
    const boards: Card[][] = [];
    for (let r = 0; r < this.runs; r++) {
      const cards = this.deck.splice(0, missing);
      boards.push(this.board.concat(cards));
      if (cards.length) this.events.push({ t: "runout", run: r, cards });
    }
    if (this.runs === 1) this.board = boards[0];
    this.showdown(boards);
  }

  private finishByFold() {
    this.actor = null;
    this.returnUncalled();
    const winner = this.live[0];
    const amount = this.potTotal;
    winner.stack += amount;
    this.result = {
      showdown: false, boards: [this.board.slice()], values: {},
      payouts: { [winner.seat]: amount },
      pots: [{ amount, eligible: [winner.seat], run: 0, winners: [{ seat: winner.seat, amount }], value: null }],
    };
    this.events.push({ t: "win", seat: winner.seat, amount, run: 0, potIndex: 0, value: null });
    for (const x of this.players) x.streetBet = 0;
    this.phase = "complete";
  }

  private showdown(boards: Card[][]) {
    this.actor = null;
    for (const x of this.players) x.streetBet = 0;
    const live = this.live;
    const values: Record<number, HandValue[]> = {};
    for (const x of live) values[x.seat] = boards.map(b => bestHand(this.variant, x.hole, b));
    const pots = this.pots();
    const oddChipOrder = this.orderAfter(this.button);
    const payouts: Record<number, number> = {};
    const results: PotResult[] = [];
    pots.forEach((pot, potIndex) => {
      const eligible = pot.eligible.length ? pot.eligible : [live[0].seat];
      const shares = boards.length === 2 ? [Math.ceil(pot.amount / 2), Math.floor(pot.amount / 2)] : [pot.amount];
      shares.forEach((share, run) => {
        let best = -1;
        for (const s of eligible) best = Math.max(best, values[s][run].score);
        const winners = eligible.filter(s => values[s][run].score === best);
        const split = splitPot(share, winners, oddChipOrder);
        const list = [...split].map(([seat, amount]) => ({ seat, amount }));
        for (const w of list) {
          payouts[w.seat] = (payouts[w.seat] ?? 0) + w.amount;
          this.events.push({ t: "win", seat: w.seat, amount: w.amount, run, potIndex, value: values[w.seat][run] });
        }
        results.push({ amount: share, eligible, run, winners: list, value: values[winners[0]][run] });
      });
    });
    for (const [seat, amt] of Object.entries(payouts)) this.p(Number(seat)).stack += amt;
    for (const x of live) {
      if (!x.shown) { x.shown = true; this.events.push({ t: "show", seat: x.seat, cards: x.hole.slice() }); }
    }
    this.result = { showdown: true, boards, pots: results, payouts, values };
    this.phase = "complete";
  }
}

const isStreet = (p: Phase): p is Street => p === "preflop" || p === "flop" || p === "turn" || p === "river";
