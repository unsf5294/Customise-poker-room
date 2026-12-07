// The dock under the table for a player: seat tools on the left; betting buttons, pre-actions or the
// run it twice vote on the right.
import { useEffect, useRef, useState } from "react";
import type { Legal } from "../engine/hand.ts";
import type { TableView } from "../shared/protocol.ts";
import { useLang } from "./i18n.tsx";

export type Ask = (event: string, payload?: object) => Promise<{ ok: boolean; error?: string; message?: string }>;

interface Props {
  view: TableView;
  ask: Ask;
}

export function Controls({ view, ask }: Props) {
  const { t } = useLang();
  const you = view.you;
  const h = view.hand;
  const mine = you?.seat != null ? view.seats[you.seat] : null;
  const [pre, setPre] = useState<Pre | null>(null);
  const fired = useRef("");

  // A pre-action only counts for the street it was picked on, and "Check" / "Call 20" drop when the bet changes.
  const toCall = h && mine ? Math.min(Math.max(0, h.currentBet - mine.bet), mine.stack) : 0;
  const live = pre && h && pre.hand === h.number && pre.phase === h.phase
    && !(pre.kind === "check" && toCall > 0) && !(pre.kind === "call" && toCall !== pre.amount) ? pre : null;

  // When your turn comes, play the pre-action.
  useEffect(() => {
    if (!view.legal || !h || !live) return;
    const key = `${h.number}-${h.events.length}`;
    if (fired.current === key) return;
    fired.current = key;
    const L = view.legal;
    let a: object | null = null;
    if (live.kind === "checkFold") a = L.check ? { type: "check" } : { type: "fold" };
    else if (live.kind === "check") a = L.check ? { type: "check" } : null;
    else if (live.kind === "call") a = L.check ? (live.amount === 0 ? { type: "check" } : null) : L.call === live.amount ? { type: "call" } : null;
    else a = L.check ? { type: "check" } : { type: "call" };
    setPre(null);
    if (a) void ask("act", a);
  }, [view.legal, h, live, ask]);

  if (view.isAdmin) return null;
  if (!you || you.status === "spectator") return <div className="dock note">{t("spectating")}</div>;
  if (you.status === "pending") {
    return (
      <div className="dock note">
        <span>{t("waitingApproval")}</span>
        <button className="btn" onClick={() => ask("cancelRequest")}>{t("cancelRequest")}</button>
      </div>
    );
  }

  const canShow = h?.phase === "complete" && mine?.inHand && !h.events.some(e => e.t === "show" && e.seat === you.seat);
  const betting = !!h && !!mine && mine.inHand && !mine.folded && !mine.allIn
    && (h.phase === "preflop" || h.phase === "flop" || h.phase === "turn" || h.phase === "river");
  const pick = (kind: PreKind) => setPre(live?.kind === kind ? null : { kind, hand: h!.number, phase: h!.phase, amount: toCall });

  let actions = null;
  if (view.legal && h && mine && !live) {
    actions = <BetBar legal={view.legal} pot={h.potTotal} currentBet={h.currentBet} myBet={mine.bet} myStack={mine.stack}
      bb={h.stakes.bigBlind} preflop={h.phase === "preflop"} ask={ask} key={`${h.number}-${h.events.length}`} />;
  } else if (view.ritVote?.canVote) {
    actions = (
      <div className="rit">
        <strong>{t("runTwice")}</strong>
        {view.ritVote.voted
          ? <span>{t("voted")}</span>
          : <div className="act-buttons">
              <button className="btn act" onClick={() => ask("voteRunItTwice", { yes: false })}>{t("no")}</button>
              <button className="btn act call" onClick={() => ask("voteRunItTwice", { yes: true })}>{t("yes")}</button>
            </div>}
      </div>
    );
  } else if (betting && !view.legal) {
    actions = (
      <div className="pre" role="group" aria-label={t("preActions")}>
        <button className={`btn pre-btn ${live?.kind === "checkFold" ? "on" : ""}`} aria-pressed={live?.kind === "checkFold"} onClick={() => pick("checkFold")}>
          <i />{t("preCheckFold")}
        </button>
        <button className={`btn pre-btn ${live?.kind === (toCall ? "call" : "check") ? "on" : ""}`}
          aria-pressed={live?.kind === (toCall ? "call" : "check")} onClick={() => pick(toCall ? "call" : "check")}>
          <i />{toCall ? t("call", { n: toCall.toLocaleString() }) : t("check")}
        </button>
        <button className={`btn pre-btn ${live?.kind === "callAny" ? "on" : ""}`} aria-pressed={live?.kind === "callAny"} onClick={() => pick("callAny")}>
          <i />{t("preCallAny")}
        </button>
      </div>
    );
  } else if (canShow) {
    actions = <div className="act-buttons one"><button className="btn act" onClick={() => ask("show")}>{t("showCards")}</button></div>;
  }

  return (
    <div className="dock">
      <div className="dock-tools">
        {you.sittingOut
          ? <button className="btn sm primary" onClick={() => ask("sitOut", { value: false })}>{t("imBack")}</button>
          : <button className="btn sm" onClick={() => ask("sitOut", { value: true })}>{t("sitOutNext")}</button>}
        {view.tournament?.status !== "running" && (
          <button className="btn sm ghost" onClick={() => { if (confirm(t("confirmStand"))) void ask("standUp"); }}>{t("standUp")}</button>
        )}
        {view.settings.straddle && (
          <label className="toggle">
            <input type="checkbox" checked={you.straddle} onChange={e => ask("straddle", { value: e.target.checked })} />
            {t("straddleMe")}
          </label>
        )}
      </div>
      <div className="dock-actions">{actions}</div>
    </div>
  );
}

/** Mouse rather than touch: only then jump into the amount box (on a phone it would pop up the keyboard). */
const finePointer = typeof matchMedia === "function" && matchMedia("(pointer: fine)").matches;

type PreKind = "checkFold" | "check" | "call" | "callAny";
interface Pre { kind: PreKind; hand: number; phase: string; amount: number }

interface BetProps {
  legal: Legal;
  pot: number;
  currentBet: number;
  myBet: number;
  myStack: number;
  bb: number;
  preflop: boolean;
  ask: Ask;
}

/** Your turn: Fold / Check or Call / Bet or Raise. Bet or Raise opens the sizing panel; a second press confirms. */
function BetBar({ legal, pot, currentBet, myBet, myStack, bb, preflop, ask }: BetProps) {
  const { t } = useLang();
  const r = legal.raise;
  const [amount, setAmount] = useState(r?.min ?? 0);
  const [sizing, setSizing] = useState(false);
  const focused = useRef(false);
  const [busy, setBusy] = useState(false);
  // Ignore clicks in the first moment, so a click meant for a pre-action button does not land on these.
  const [shownAt] = useState(() => Date.now());
  const allInTotal = myBet + myStack;
  const clamp = (x: number) => (r ? Math.max(r.min, Math.min(r.max, Math.round(x))) : 0);
  const onlyAllIn = !!r && r.min === r.max;

  // Preflop: raise to 2x, 2.5x, 3x or 5x the biggest bet. Later streets: a share of the pot
  // (facing a bet: call first, then raise by that share of the pot after the call).
  const potRaise = (frac: number) => clamp(currentBet + frac * (pot + legal.call));
  const sizes: [string, number][] = preflop
    ? [2, 2.5, 3, 5].map(x => [`${x}x`, clamp(Math.max(currentBet, bb) * x)])
    : [0.33, 0.66, 1, 1.5].map(f => [`${Math.round(f * 100)}%`, potRaise(f)]);
  const presets: [string, number][] = r ? [
    [t("min"), r.min],
    ...sizes,
    [r.max === allInTotal ? t("allIn") : t("max"), r.max],
  ] : [];

  const send = async (payload: object) => {
    if (busy || Date.now() - shownAt < 400) return;
    setBusy(true);
    await ask("act", payload);
    setBusy(false);
  };
  const fold = () => send({ type: "fold" });
  const passive = () => send(legal.check ? { type: "check" } : { type: "call" });
  const raise = () => r && send({ type: "raise", to: clamp(amount) });
  const openRaise = () => { if (onlyAllIn) void raise(); else if (Date.now() - shownAt >= 400) { focused.current = false; setSizing(true); } };

  // Keyboard: F fold, C check/call, R bet/raise (R or Enter again to confirm), Esc back.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const k = e.key.toLowerCase();
      if (sizing && k === "escape") { setSizing(false); return; }
      if (sizing && k === "enter") { e.preventDefault(); void raise(); return; }
      if (tag === "INPUT" || tag === "TEXTAREA") return;
      if (k === "f" && !legal.check && !sizing) void fold();
      else if (k === "c" && !sizing) void passive();
      else if (k === "r" && r) { if (sizing) void raise(); else openRaise(); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const amt = clamp(amount);
  const raiseLabel = amt === allInTotal
    ? t("allInBtn", { n: allInTotal.toLocaleString() })
    : currentBet === 0 ? t("bet", { n: amt.toLocaleString() }) : t("raiseTo", { n: amt.toLocaleString() });
  const callLabel = legal.check ? t("check")
    : legal.call >= myStack ? t("allInBtn", { n: legal.call.toLocaleString() }) : t("call", { n: legal.call.toLocaleString() });
  const openLabel = onlyAllIn ? t("allInBtn", { n: r!.max.toLocaleString() }) : currentBet === 0 ? t("betBtn") : t("raiseBtn");

  return (
    <div className={`betbar ${sizing ? "open" : ""}`}>
      {sizing && r && (
        <div className="raise-panel">
          <div className="presets">
            {presets.map(([label, v]) => (
              <button key={label} type="button" className={`chip-btn ${amt === v ? "on" : ""}`} onClick={() => setAmount(v)}>{label}</button>
            ))}
          </div>
          <div className="slider-row">
            <button type="button" className="chip-btn step" onClick={() => setAmount(clamp(amt - bb))} aria-label="−">−</button>
            <input type="range" min={r.min} max={r.max} step={r.max - r.min > 200 * bb ? bb : 1} value={amt}
              onChange={e => setAmount(Number(e.target.value))} aria-label={t("chips")} />
            <button type="button" className="chip-btn step" onClick={() => setAmount(clamp(amt + bb))} aria-label="+">+</button>
            <input type="number" inputMode="numeric" className="amount" min={r.min} max={r.max} value={amount} ref={el => { if (el && finePointer && !focused.current) { focused.current = true; el.focus({ preventScroll: true }); } }}
              onChange={e => setAmount(Number(e.target.value))} onBlur={() => setAmount(clamp(amount))} aria-label={t("chips")} />
          </div>
        </div>
      )}
      <div className="act-buttons">
        {sizing
          ? <>
              <button className="btn act back" onClick={() => setSizing(false)}>{t("back")} <kbd>Esc</kbd></button>
              <button className="btn act raise" disabled={busy} onClick={raise}>{raiseLabel} <kbd>↵</kbd></button>
            </>
          : <>
              <button className="btn act fold" disabled={busy || legal.check} onClick={fold}>{t("fold")} <kbd>F</kbd></button>
              <button className="btn act call" disabled={busy} onClick={passive}>{callLabel} <kbd>C</kbd></button>
              {r && <button className="btn act raise" disabled={busy} onClick={openRaise}>{openLabel} <kbd>R</kbd></button>}
            </>}
      </div>
    </div>
  );
}

/** Dialog for asking for a seat. */
export function SeatDialog({ seat, view, ask, onDone, onToken }: {
  seat: number; view: TableView; ask: (e: string, p?: object) => Promise<{ ok: boolean; token?: unknown; error?: string; message?: string }>;
  onDone(): void; onToken(token: string): void;
}) {
  const { t } = useLang();
  const [name, setName] = useState(() => { try { return localStorage.getItem("poker.name") ?? ""; } catch { return ""; } });
  const [err, setErr] = useState("");
  const { errorText } = useLang();
  return (
    <div className="modal-back" onClick={onDone}>
      <form className="modal" onClick={e => e.stopPropagation()} onSubmit={async e => {
        e.preventDefault();
        const r = await ask("requestSeat", { seat, name });
        if (!r.ok) { setErr(errorText(r.error ?? "", r.message)); return; }
        if (typeof r.token === "string") onToken(r.token);
        try { localStorage.setItem("poker.name", name.trim()); } catch { /* ignore */ }
        onDone();
      }}>
        <h2>{t("askSeat", { seat: seat + 1 })}</h2>
        <label>{t("yourName")}<input autoFocus maxLength={20} value={name} onChange={e => setName(e.target.value)} required /></label>
        <p className="hint">
          {view.tournament
            ? `${t("startingStack")}: ${view.tournament.startingStack.toLocaleString()}`
            : view.practice
              ? t("practiceChips", { n: view.settings.defaultBuyIn.toLocaleString() })
              : t("hostSetsChips", { n: view.settings.defaultBuyIn.toLocaleString() })}
        </p>
        {err && <p className="error">{err}</p>}
        <div className="modal-buttons">
          <button type="button" className="btn ghost" onClick={onDone}>{t("cancel")}</button>
          <button type="submit" className="btn primary">{t("send")}</button>
        </div>
      </form>
    </div>
  );
}
