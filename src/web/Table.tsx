// The oval table: seats around the rail (you at the bottom), bets, board and pots in the middle.
import { createContext, Fragment, useContext, useEffect, useRef, useState } from "react";
import { bestHand, holeCount } from "../engine/evaluate.ts";
import { handName, preflopName } from "../engine/names.ts";
import type { HandView, SeatView, TableView } from "../shared/protocol.ts";
import { Card, CardSlot } from "./Card.tsx";
import type { Equity } from "./useEquity.ts";
import { useLang } from "./i18n.tsx";
import { FeltMark } from "./Logo.tsx";

/** Re-renders every `ms` while `on` is true (for the action clock). */
export function useTicker(on: boolean, ms = 200) {
  const [, setN] = useState(0);
  useEffect(() => {
    if (!on) return;
    const id = setInterval(() => setN(n => n + 1), ms);
    return () => clearInterval(id);
  }, [on, ms]);
}

/** Chip amounts as numbers, or in big blinds while a stack is held down. */
type Fmt = (n: number) => string;
const FmtCtx = createContext<Fmt>(n => n.toLocaleString());
const useFmt = () => useContext(FmtCtx);

/** "100", "12.5", "12.33": at most 2 decimals. */
export const bbText = (n: number, bb: number) => `${Number((n / bb).toFixed(2)).toLocaleString()} BB`;

/** Big blind the table is playing now (the hand's, else the current level's, else the table setting). */
export function currentBB(view: TableView) {
  const lvl = view.tournament ? view.tournament.levels[view.tournament.level] : null;
  return view.hand?.stakes.bigBlind ?? lvl?.bigBlind ?? view.settings.bigBlind;
}

const HOLD_MS = 500;

/** What each player did last on this street ("" if nothing yet). */
function streetActions(h: HandView | null): Record<number, string> {
  const out: Record<number, string> = {};
  if (!h || h.phase === "complete") return out;
  for (let i = h.events.length - 1; i >= 0; i--) {
    const e = h.events[i];
    if (e.t === "street") break;
    if (e.t === "act" && !(e.seat in out)) out[e.seat] = e.allIn && e.action !== "fold" ? "allin" : e.action;
  }
  return out;
}

interface Props {
  view: TableView;
  serverNow(): number;
  onSit(seat: number): void;
  /** Host only: live win chances. */
  equity?: Equity | null;
}

/** "Hand #12 · Flop · NLH 1/2 (ante 1)" for the top bar. */
export function HandInfo({ view }: { view: TableView }) {
  const { t } = useLang();
  const h = view.hand;
  const lvl = view.tournament ? view.tournament.levels[view.tournament.level] : null;
  const st = h?.stakes ?? (lvl ? { ...view.settings, ...lvl } : view.settings);
  const game = st.variant === "NLH" ? "NLH" : st.variant === "PLO4" ? "PLO" : "PLO5";
  const blinds = `${game} ${st.smallBlind}/${st.bigBlind}${st.ante ? ` · ${t(st.bbAnte ? "bbAnteLabel" : "anteLabel")} ${st.ante}` : ""}`;
  return <span className="hand-info">{h ? `${t("hand", { n: h.number })} · ${t(h.phase)} · ` : ""}{blinds}</span>;
}

export function Table({ view, serverNow, onSit, equity }: Props) {
  const { t } = useLang();
  const n = view.settings.maxSeats;
  const mySeat = view.you?.status === "seated" ? view.you.seat : null;
  const canSit = !view.isAdmin && (!view.you || view.you.status === "spectator");
  const h = view.hand;
  useTicker(!!view.turn || !!view.ritVote);
  // Press and hold a stack (your own; the host any) to see every amount in big blinds.
  // Holding a stack for half a second switches every amount to big blinds; holding again switches back.
  const [inBB, setInBB] = useState(false);
  const holdTimer = useRef<number | null>(null);
  const cancelHold = () => { if (holdTimer.current != null) { clearTimeout(holdTimer.current); holdTimer.current = null; } };
  const startHold = () => {
    cancelHold();
    holdTimer.current = window.setTimeout(() => { holdTimer.current = null; setInBB(v => !v); navigator.vibrate?.(15); }, HOLD_MS);
  };
  useEffect(() => {
    window.addEventListener("pointerup", cancelHold);
    window.addEventListener("pointercancel", cancelHold);
    window.addEventListener("blur", cancelHold);
    return () => {
      cancelHold();
      window.removeEventListener("pointerup", cancelHold);
      window.removeEventListener("pointercancel", cancelHold);
      window.removeEventListener("blur", cancelHold);
    };
  }, []);
  const bb = currentBB(view);
  const fmt: Fmt = inBB && bb > 0 ? n => bbText(n, bb) : n => n.toLocaleString();
  const acts = streetActions(h);

  // Rotate so your seat is at the bottom.
  const pos = (seat: number) => {
    const rel = (seat - (mySeat ?? 0) + n) % n;
    const a = Math.PI / 2 + (rel * 2 * Math.PI) / n;
    return { x: Math.cos(a), y: Math.sin(a) };
  };

  return (
    <FmtCtx.Provider value={fmt}>
    <div className={`table seats-${n} ${inBB ? "in-bb" : ""}`}>
      <div className="felt">
        <FeltMark />
        <Center view={view} />
      </div>
      {view.seats.map((s, seat) => {
        const p = pos(seat);
        const style = { ["--cx" as string]: p.x.toFixed(4), ["--cy" as string]: p.y.toFixed(4) };
        if (!s) {
          return (
            <div key={seat} className="seat-spot empty" style={style}>
              {canSit
                ? <button className="sit-btn" onClick={() => onSit(seat)}>{t("sit")}<small>#{seat + 1}</small></button>
                : <span className="empty-label">{seat + 1}</span>}
            </div>
          );
        }
        return (
          <Fragment key={seat}>
            <div style={style} className="seat-spot">
              <Seat s={s} view={view} mine={s.playerId === view.you?.playerId} serverNow={serverNow} dealer={h?.button === seat}
                eq={equity?.bySeat[seat]} lead={!!equity && equity.bySeat[seat] === Math.max(...Object.values(equity.bySeat))}
                onHold={s.playerId === view.you?.playerId || view.isAdmin ? startHold : undefined}
                act={acts[seat]} />
            </div>
            {(s.bet > 0 || acts[seat]) && (
              <div className={`bet ${s.playerId === view.you?.playerId ? "mine" : ""} ${s.bet > 0 ? "" : "no-chips"}`} style={style}>
                {acts[seat] && <span className={`bet-act ${acts[seat]}`}>{actionWord(acts[seat], t)}</span>}
                {s.bet > 0 && <><span className="chip-dot" />{fmt(s.bet)}</>}
              </div>
            )}
          </Fragment>
        );
      })}
    </div>
    </FmtCtx.Provider>
  );
}

function Seat({ s, view, mine, serverNow, dealer, eq, lead, onHold, act }: {
  s: SeatView; view: TableView; mine: boolean; serverNow(): number; dealer: boolean; eq?: number; lead?: boolean;
  /** Pressing the stack shows amounts in big blinds (only where allowed). */
  onHold?: () => void;
  /** What they did on this street (shown in front of them). */
  act?: string;
}) {
  const { t, lang } = useLang();
  const fmt = useFmt();
  const h = view.hand;
  const acting = view.turn?.seat === s.seat;
  const over = h?.phase === "complete";
  const won = over && h?.result ? h.result.payouts[s.seat] ?? 0 : 0;
  const variant = h?.stakes.variant ?? view.settings.variant;
  const variantCards = holeCount(variant);

  // What hand this player has, when their cards are visible.
  let made = "";
  if (s.cards && s.cards.every(c => c) && h && !s.folded) {
    const hole = s.cards as string[];
    const board = h.boards[0] ?? h.board;
    if (board.length >= 3) made = handName(bestHand(variant, hole, board), lang);
    else if (hole.length === 2) made = preflopName(hole, lang);
  }

  let status = "";
  if (s.pending) status = t("pending");
  else if (s.leaving) status = t("leaving");
  else if (!s.connected) status = t("away");
  else if (s.sittingOut) status = t("sittingOut");
  // Lasting states only; what they did on this street shows in front of them, by their bet.
  let badge = "";
  if (s.inHand && h && !over) {
    if (s.folded && act !== "fold") badge = t("folded");
    else if (s.allIn && act !== "allin") badge = t("allIn");
  }

  let clock: number | null = null;
  let bank = false;
  if (acting && view.turn) {
    bank = view.turn.timeBank;
    const total = bank ? Math.max(1, s.timeBank) * 1000 : view.settings.actionTime * 1000;
    clock = Math.max(0, Math.min(1, (view.turn.deadline - serverNow()) / total));
  }

  const cls = ["seat", mine && "mine", acting && "acting", s.folded && "folded", won > 0 && "winner",
    (s.sittingOut || !s.connected || s.pending) && "faded"].filter(Boolean).join(" ");
  const tag = won > 0 ? `+${fmt(won)}` : badge;
  return (
    <div className={cls}>
      <div className={`hole n${variantCards}`}>
        {s.cards?.map((c, i) => <Card key={`${h?.number}-${i}`} card={c} size={mine ? "lg" : "sm"} i={i} />)}
      </div>
      <div className="plate">
        {dealer && <div className="dealer-btn" title={t("dealer")}>D</div>}
        <div className="name" title={s.name}>
          {s.standing && <span className="mini-tag standing" title={t("standingTag")}>{t("standingTag")}</span>}
          {s.name}
          {s.bot && <span className="mini-tag">{t("botTag")}</span>}
        </div>
        {status ? <div className="status-text">{status}</div> : (
          <div className={`stack ${onHold ? "holdable" : ""}`} title={onHold ? t("holdBB") : undefined}
            onPointerDown={onHold ? e => { e.preventDefault(); onHold(); } : undefined}
            onContextMenu={onHold ? e => e.preventDefault() : undefined}>
            {fmt(s.stack)}
          </div>
        )}
        {eq != null && (
          <div className={`eq ${lead ? "lead" : ""}`} title="Win chance">
            <span>{(eq * 100).toFixed(eq > 0 && eq < 0.01 ? 1 : 0)}%</span><i style={{ width: `${eq * 100}%` }} />
          </div>
        )}
        {clock != null && <div className={`clock ${bank ? "bank" : ""}`}><i style={{ width: `${clock * 100}%` }} /></div>}
      </div>
      {(tag || made || (view.isAdmin && s.pendingStack != null)) && (
        <div className="foot">
          {tag && <span className={`act-tag ${won > 0 ? "win" : ""} ${s.allIn && !won ? "allin" : ""}`}>{tag}</span>}
          {made && <span className="made">{made}</span>}
          {view.isAdmin && s.pendingStack != null && <span className="pending-note">→ {fmt(s.pendingStack)}</span>}
        </div>
      )}
    </div>
  );
}

function actionWord(a: string, t: ReturnType<typeof useLang>["t"]) {
  switch (a) {
    case "fold": return t("actFold");
    case "check": return t("actCheck");
    case "call": return t("actCall");
    case "bet": return t("actBet");
    case "raise": return t("actRaise");
    case "allin": return t("allIn");
    default: return a;
  }
}

function Center({ view }: { view: TableView }) {
  const { t, lang } = useLang();
  const fmt = useFmt();
  const h = view.hand;
  const name = (seat: number) => view.seats[seat]?.name ?? `#${seat + 1}`;

  let status = "";
  if (view.tournament?.status === "finished") status = t("tourneyOver");
  else if (view.paused) status = t("paused");
  else if (!view.started) status = t("waitingHost");
  else if (!h || (h.phase === "complete" && countDealable(view) < 2)) status = t("waitingPlayers");

  return (
    <div className="center">
      {h?.bombPot && h.phase !== "complete" && <div className="tag bomb">{t("bombPotTag")}</div>}
      {h && h.phase !== "complete" && <Pots h={h} />}
      {h && <Boards h={h} />}
      {h?.phase === "complete" && h.result && (
        <div className="result">
          {h.result.pots.filter(p => p.winners.length).slice(0, 4).map((p, i) => (
            <div key={i}>
              {p.winners.map(w => name(w.seat)).join(" & ")} · {fmt(p.amount)}
              {p.value ? <small> {handName(p.value, lang)}{h.result!.boards.length > 1 ? ` (${t("board", { n: p.run + 1 })})` : ""}</small> : null}
            </div>
          ))}
        </div>
      )}
      {status && <div className="status">{status}</div>}
    </div>
  );
}

function countDealable(view: TableView) {
  return view.seats.filter(s => s && !s.pending && !s.sittingOut && !s.leaving && s.stack > 0).length;
}

function Boards({ h }: { h: HandView }) {
  const boards = h.phase === "complete" && h.boards.length > 1 ? h.boards : [h.board];
  const winning = new Set<string>();
  if (h.phase === "complete" && h.result?.showdown) for (const p of h.result.pots) p.value?.five.forEach(c => winning.add(c));
  return (
    <div className="boards">
      {boards.map((b, bi) => (
        <div className="board" key={bi}>
          {[0, 1, 2, 3, 4].map(i => b[i]
            ? <Card key={`${h.number}-${bi}-${i}`} card={b[i]} hi={winning.has(b[i])} dim={winning.size > 0 && !winning.has(b[i])} i={i < 3 ? i : 0} />
            : <CardSlot key={i} />)}
        </div>
      ))}
    </div>
  );
}

/**
 * The pot (chips collected from earlier streets) and, while there are bets on this street, the total
 * with those bets. Bets stay in front of the players until the street ends.
 */
function Pots({ h }: { h: HandView }) {
  const { t } = useLang();
  const fmt = useFmt();
  if (!h.potTotal) return null;
  const collected = h.pots.reduce((a, b) => a + b, 0);
  const live = h.potTotal - collected;
  return (
    <div className="pots">
      {live > 0 && <div className="pot-sum">{t("totalN", { n: fmt(h.potTotal) })}</div>}
      <div className="pot-total">{t("potN", { n: fmt(collected) })}</div>
      {h.pots.length > 1 && (
        <div className="side-pots">
          {h.pots.map((p, i) => <span key={i}>{i === 0 ? t("potN", { n: fmt(p) }) : t("sidePot", { n: fmt(p) })}</span>)}
        </div>
      )}
    </div>
  );
}
