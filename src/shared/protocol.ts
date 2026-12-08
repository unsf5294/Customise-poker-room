// Types shared by the server and the browser: game settings and what each viewer is sent.
import type { Card } from "../engine/cards.ts";
import type { HandEvent, HandResult, Legal, Phase } from "../engine/hand.ts";
import type { Variant } from "../engine/evaluate.ts";

export interface Settings {
  variant: Variant;
  smallBlind: number;
  bigBlind: number;
  ante: number;
  /** The big blind alone pays the ante (for the whole table), instead of every player. */
  bbAnte: boolean;
  /** Number of seats at the table (2-10). */
  maxSeats: number;
  /** Seconds a player gets for each decision. */
  actionTime: number;
  /** Extra seconds each player can use once per game, after the action clock runs out. */
  timeBank: number;
  /** Offer run it twice when players are all in before the river. */
  runItTwice: boolean;
  /** Suggested chip amount when someone asks for a seat. */
  defaultBuyIn: number;
  /** Cash game, or a sit & go tournament with rising blinds. */
  mode: "cash" | "tournament";
  tournament: TournamentSettings;
  /** Players may choose to straddle (2x big blind) when they are under the gun. */
  straddle: boolean;
  /** Bomb pot every this many hands (0 = only when the host calls one). */
  bombPotEvery: number;
  /** Each player puts in this many big blinds for a bomb pot. */
  bombPotBB: number;
  /** 7-2 bounty: chips each other player pays someone who wins a pot with 7-2 and shows it (0 = off). */
  sevenDeuce: number;
  /** Stand up game: chips the last player standing pays each other player (0 = off). */
  standUp: number;
}

export interface BlindLevel {
  smallBlind: number;
  bigBlind: number;
  ante: number;
  minutes: number;
}

export interface TournamentSettings {
  startingStack: number;
  /** Entry fee per player. Sit & Gos here are free, so it is always 0 (older games may still have one). */
  buyIn: number;
  levels: BlindLevel[];
  /** Share of the prize pool for 1st, 2nd, ... in percent; adds up to 100. */
  payouts: number[];
}

/**
 * The Sit & Go blind structure (fixed; not editable): 3-minute levels with a big blind ante from
 * level 3, then 150/300/300 for 20 minutes, then 300/600/600 for the rest of the game.
 */
export function standardLevels(): BlindLevel[] {
  const blinds: [number, number, number][] = [
    [10, 20, 0], [15, 30, 0], [15, 30, 30], [20, 40, 40], [25, 50, 50], [30, 60, 60],
    [35, 70, 70], [40, 80, 80], [50, 100, 100], [60, 120, 120], [75, 150, 150],
  ];
  return [
    ...blinds.map(([smallBlind, bigBlind, ante]) => ({ smallBlind, bigBlind, ante, minutes: 3 })),
    { smallBlind: 150, bigBlind: 300, ante: 300, minutes: 20 },
    { smallBlind: 300, bigBlind: 600, ante: 600, minutes: 20 }, // last level: lasts the rest of the game
  ];
}

export const DEFAULT_TOURNAMENT: TournamentSettings = {
  startingStack: 3000,
  buyIn: 0,
  levels: standardLevels(),
  payouts: [50, 30, 20],
};

export const DEFAULT_SETTINGS: Settings = {
  variant: "NLH",
  smallBlind: 1,
  bigBlind: 2,
  ante: 0,
  bbAnte: true,
  maxSeats: 9,
  actionTime: 30,
  timeBank: 60,
  runItTwice: false,
  defaultBuyIn: 200,
  mode: "cash",
  tournament: DEFAULT_TOURNAMENT,
  straddle: false,
  bombPotEvery: 0,
  bombPotBB: 2,
  sevenDeuce: 0,
  standUp: 0,
};

export type PlayerStatus = "spectator" | "pending" | "seated";

export interface SeatView {
  seat: number;
  playerId: string;
  name: string;
  /** Waiting for the host to approve this seat. */
  pending: boolean;
  /** Chips in front of the player (not counting chips bet this street). */
  stack: number;
  connected: boolean;
  /** Computer player added by the host. */
  bot: boolean;
  sittingOut: boolean;
  /** Will stand up when the current hand ends. */
  leaving: boolean;
  /** Dealt into the current (or last) hand. */
  inHand: boolean;
  folded: boolean;
  allIn: boolean;
  /** Chips bet on the current street. */
  bet: number;
  lastAction: string | null;
  /**
   * Hole cards: null = no cards; a card = face up; null entries = face down.
   * Players only ever receive their own cards, and others' cards once they are shown.
   */
  cards: (Card | null)[] | null;
  timeBank: number;
  /** Stand up game: still standing this round (null when the game is off or they are not in it). */
  standing: boolean | null;
  /** Host only: a stack edit waiting for the hand to end. */
  pendingStack?: number | null;
}

export interface HandView {
  number: number;
  /** Game and blinds this hand is played with (table settings may already have changed for the next one). */
  stakes: Pick<Settings, "variant" | "smallBlind" | "bigBlind" | "ante" | "bbAnte">;
  phase: Phase;
  board: Card[];
  /** Both boards when the hand was run twice. */
  boards: Card[][];
  button: number;
  sbSeat: number;
  bbSeat: number;
  actor: number | null;
  currentBet: number;
  /** Pots collected from earlier streets (main pot first). */
  pots: number[];
  /** All chips in the middle, including this street's bets. */
  potTotal: number;
  events: HandEvent[];
  result: HandResult | null;
  /** Seats that have voted in the run it twice vote. */
  ritVoted: number[];
  bombPot: boolean;
  straddleSeat: number | null;
}

export interface LedgerEntry {
  at: number;
  playerId: string;
  name: string;
  kind: "buyin" | "rebuy" | "cashout" | "adjust";
  /** Chips: positive for buy-ins and cash-outs; adjustments can be negative. */
  amount: number;
}

export interface LedgerRow {
  playerId: string;
  name: string;
  buyIn: number;
  cashOut: number;
  stack: number;
  /** cashOut + stack - buyIn */
  net: number;
}

export interface RequestView {
  playerId: string;
  name: string;
  seat: number;
  amount: number;
  at: number;
}

export interface ChatMsg {
  id: number;
  at: number;
  playerId: string | null;
  name: string;
  kind: "player" | "host" | "system";
  text: string;
  /** System messages also carry a key, so each browser can show them in its own language. */
  sys?: { key: SystemKey; vars: Record<string, string | number> };
}

export const SYSTEM_MSGS = {
  sat: { en: "{name} sat down with {n}.", zh: "{name} 带 {n} 筹码入座。" },
  removed: { en: "{name} was removed from the table.", zh: "{name} 被移出牌桌。" },
  paused: { en: "The host paused the game.", zh: "房主暂停了牌局。" },
  resumed: { en: "The game is back on.", zh: "牌局继续。" },
  settings: { en: "The host changed the table settings. They apply from the next hand.", zh: "房主修改了牌桌设置，下一手生效。" },
  timedOut: { en: "{name} ran out of time and is now sitting out.", zh: "{name} 超时，已设为暂离。" },
  left: { en: "{name} left the table with {n}.", zh: "{name} 带 {n} 筹码离桌。" },
  sevenDeuce: { en: "{name} wins with 7-2 and collects {n} from each player.", zh: "{name} 用 7-2 赢下底池，每位玩家付 {n}。" },
  standUpPaid: { en: "{name} is the last one standing and pays {n} to each player.", zh: "{name} 是最后一个站着的，付给每位玩家 {n}。" },
  standUpSplit: { en: "The last players standing all won a pot. New stand up round.", zh: "最后站着的玩家同时赢下底池，新一轮站立游戏开始。" },
  tourneyStart: { en: "The tournament has started. {n} players, {chips} chips each.", zh: "比赛开始。{n} 名玩家，每人 {chips} 筹码。" },
  levelUp: { en: "Level {level}: blinds {sb}/{bb}.", zh: "第 {level} 级：盲注 {sb}/{bb}。" },
  levelUpAnte: { en: "Level {level}: blinds {sb}/{bb}, ante {ante}.", zh: "第 {level} 级：盲注 {sb}/{bb}，前注 {ante}。" },
  busted: { en: "{name} finishes in place {place}.", zh: "{name} 获得第 {place} 名。" },
  bustedPaid: { en: "{name} finishes in place {place} and wins {prize}.", zh: "{name} 获得第 {place} 名，奖金 {prize}。" },
  tourneyWon: { en: "{name} wins the tournament!", zh: "{name} 赢得比赛！" },
  tourneyWonPaid: { en: "{name} wins the tournament and {prize}!", zh: "{name} 赢得比赛，奖金 {prize}！" },
  bombPotCalled: { en: "The host called a bomb pot for the next hand.", zh: "房主宣布下一手为炸弹底池。" },
  restarted: {
    en: "The server restarted. Hand #{n} was cancelled and chips went back to where they were before it.",
    zh: "服务器重启，第 {n} 手已取消，筹码已恢复到该手之前。",
  },
} as const;
export type SystemKey = keyof typeof SYSTEM_MSGS;

export function fillVars(template: string, vars: Record<string, string | number>): string {
  let s = template;
  for (const [k, v] of Object.entries(vars)) s = s.split(`{${k}}`).join(String(v));
  return s;
}

export interface YouView {
  playerId: string;
  name: string;
  status: PlayerStatus;
  seat: number | null;
  sittingOut: boolean;
  leaving: boolean;
  /** Straddles when under the gun (if the table allows it). */
  straddle: boolean;
}

export interface TournamentResult {
  playerId: string;
  name: string;
  place: number;
  prize: number;
}

export interface TournamentView {
  status: "registering" | "running" | "finished";
  /** Level the current hand is played at (0-based). */
  level: number;
  /** Level by the clock; it takes effect when the next hand starts. */
  levelByTime: number;
  levels: BlindLevel[];
  /** Milliseconds left in the clock's current level (null on the last level). */
  levelLeftMs: number | null;
  /** The level clock is running (it stops while paused). */
  clockRunning: boolean;
  entrants: number;
  /** Players still in. */
  alive: number;
  prizePool: number;
  prizes: number[];
  startingStack: number;
  /** Finished places, best first. */
  results: TournamentResult[];
}

export interface TableView {
  gameId: string;
  isAdmin: boolean;
  /** The always-open practice table (bots, play chips, no host). */
  practice: boolean;
  /** Server clock, so the browser can correct deadlines for clock differences. */
  now: number;
  settings: Settings;
  started: boolean;
  paused: boolean;
  handNumber: number;
  you: YouView | null;
  seats: (SeatView | null)[];
  hand: HandView | null;
  turn: { seat: number; deadline: number; timeBank: boolean } | null;
  /** Your legal actions when it is your turn. */
  legal: Legal | null;
  ritVote: { deadline: number; canVote: boolean; voted: boolean } | null;
  /** Admin: every seat request. Player: their own. */
  requests: RequestView[];
  /** Admin only. */
  ledger: LedgerRow[] | null;
  tournament: TournamentView | null;
  /** The host called a bomb pot for the next hand. */
  bombPotNext: boolean;
}

/** Reply to every socket request. */
export type Ack<T = object> = ({ ok: true } & T) | { ok: false; error: string; message: string };

export const ERRORS = {
  badInput: { en: "That request was not valid.", zh: "请求无效。" },
  noGame: { en: "This game does not exist.", zh: "该牌局不存在。" },
  gameClosed: { en: "The host closed this game.", zh: "房主已关闭该牌局。" },
  notAdmin: { en: "Only the host can do that.", zh: "只有房主可以这样做。" },
  notPlayer: { en: "Ask for a seat first.", zh: "请先申请座位。" },
  seatTaken: { en: "That seat is taken.", zh: "该座位已有人。" },
  tableFull: { en: "Every seat is taken.", zh: "座位已满。" },
  badSeat: { en: "There is no such seat.", zh: "没有这个座位。" },
  alreadySeated: { en: "You already have a seat.", zh: "你已经有座位了。" },
  nameTaken: { en: "Someone at the table already uses that name.", zh: "该名字已被使用。" },
  badName: { en: "Pick a name of 1 to 20 characters.", zh: "名字需 1 到 20 个字符。" },
  badAmount: { en: "Enter a whole number of chips.", zh: "请输入整数筹码数。" },
  noRequest: { en: "There is no request to answer.", zh: "没有待处理的申请。" },
  notSeated: { en: "That player has no seat.", zh: "该玩家没有座位。" },
  notYourTurn: { en: "It is not your turn.", zh: "还没轮到你。" },
  illegalAction: { en: "That action is not allowed now.", zh: "现在不能这样操作。" },
  paused: { en: "The game is paused.", zh: "牌局已暂停。" },
  noVote: { en: "There is no vote right now.", zh: "现在没有投票。" },
  cannotShow: { en: "You can show your cards once the hand is over.", zh: "牌局结束后才能亮牌。" },
  badSettings: { en: "Those settings are not valid.", zh: "设置无效。" },
  tooManyPlayers: { en: "Too many people in this game.", zh: "此牌局人数已满。" },
  slowDown: { en: "Slow down a little.", zh: "请稍等再发。" },
  needTwo: { en: "At least 2 players need a seat first.", zh: "至少需要 2 名玩家入座。" },
  tournamentStarted: { en: "The tournament has already started.", zh: "比赛已经开始。" },
  inTournament: { en: "Not in a tournament. You can sit out instead.", zh: "比赛中不能这样做，可以选择暂离。" },
} as const;
export type ErrorCode = keyof typeof ERRORS;
