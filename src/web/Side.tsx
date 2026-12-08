// Side panel: chat, hand log and (in a Sit & Go) blind structure tabs, plus basic host tools on the admin link.
import { useEffect, useRef, useState } from "react";
import { type ChatMsg, fillVars, SYSTEM_MSGS, type TableView } from "../shared/protocol.ts";
import type { Ask } from "./Controls.tsx";
import { useLang } from "./i18n.tsx";
import { type LoggedHand, logLines } from "./log.ts";

export function ChatLog({ chat, hands, view, ask }: { chat: ChatMsg[]; hands: LoggedHand[]; view: TableView; ask: Ask }) {
  const { t, lang, errorText } = useLang();
  const [tab, setTab] = useState<"chat" | "log" | "blinds">("chat");
  const tourney = view.tournament;
  const [text, setText] = useState("");
  const [err, setErr] = useState("");
  const box = useRef<HTMLDivElement>(null);
  const canChat = view.isAdmin || (view.you != null && view.you.status !== "spectator");
  const lastHand = hands[hands.length - 1];

  useEffect(() => {
    const el = box.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [chat.length, tab, lastHand?.events.length, hands.length]);

  return (
    <section className="panel chatlog">
      <div className="tabs" role="tablist">
        <button role="tab" aria-selected={tab === "chat"} className={tab === "chat" ? "on" : ""} onClick={() => setTab("chat")}>{t("chat")}</button>
        <button role="tab" aria-selected={tab === "log"} className={tab === "log" ? "on" : ""} onClick={() => setTab("log")}>{t("log")}</button>
        {tourney && (
          <button role="tab" aria-selected={tab === "blinds"} className={tab === "blinds" ? "on" : ""} onClick={() => setTab("blinds")}>{t("blindsTab")}</button>
        )}
      </div>
      <div className="scroll" ref={box}>
        {tab === "blinds" && tourney ? <BlindsTable view={view} />
          : tab === "chat"
          ? chat.map(m => (
              <p key={m.id} className={`msg ${m.kind}`}>
                {m.kind !== "system" && <b>{m.kind === "host" ? t("host") : m.name}: </b>}
                {m.sys ? fillVars(SYSTEM_MSGS[m.sys.key]?.[lang] ?? m.text, m.sys.vars) : m.text}
              </p>
            ))
          : hands.map(h => (
              <div key={h.number} className="log-hand">
                <p className="log-title">{t("hand", { n: h.number })}</p>
                {logLines(h, t, lang).map((l, i) => <p key={i} className="log-line">{l}</p>)}
              </div>
            ))}
      </div>
      {tab === "chat" && canChat && (
        <form className="say" onSubmit={async e => {
          e.preventDefault();
          if (!text.trim()) return;
          const r = await ask("chat", { text });
          if (r.ok) { setText(""); setErr(""); } else setErr(errorText(r.error ?? "", r.message));
        }}>
          <input value={text} maxLength={300} onChange={e => setText(e.target.value)} placeholder={t("say")} aria-label={t("say")} />
          {err && <span className="error small">{err}</span>}
        </form>
      )}
    </section>
  );
}

/** The Sit & Go blind structure: every level, when it starts on the tournament clock, and where play is now. */
function BlindsTable({ view }: { view: TableView }) {
  const { t } = useLang();
  const tv = view.tournament!;
  const running = tv.status !== "registering";
  const hm = (min: number) => `${Math.floor(min / 60)}:${String(min % 60).padStart(2, "0")}`;
  let start = 0;
  return (
    <table className="blinds-table">
      <thead>
        <tr><th>{t("levelCol")}</th><th>{t("blindsCol")}</th><th>{t(view.settings.bbAnte ? "bbAnteLabel" : "anteLabel")}</th><th>{t("minutesCol")}</th><th>{t("startsCol")}</th></tr>
      </thead>
      <tbody>
        {tv.levels.map((l, i) => {
          const at = start;
          start += l.minutes;
          const now = running && i === tv.level;
          const next = running && i === tv.levelByTime && tv.levelByTime > tv.level;
          const past = running && i < tv.level;
          return (
            <tr key={i} className={now ? "now" : past ? "past" : ""}>
              <td>{i + 1}{now && <span className="mini-tag">{t("nowTag")}</span>}{next && <span className="mini-tag">{t("nextHandTag")}</span>}</td>
              <td>{l.smallBlind.toLocaleString()}/{l.bigBlind.toLocaleString()}</td>
              <td>{l.ante ? l.ante.toLocaleString() : "–"}</td>
              <td>{i === tv.levels.length - 1 ? "∞" : l.minutes}</td>
              <td>{hm(at)}</td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

/** Basic host tools (the full admin console comes later). */
export function HostPanel({ view, ask }: { view: TableView; ask: Ask }) {
  const { t } = useLang();
  const link = `${location.origin}/g/${view.gameId}`;
  const bots = view.seats.filter(s => s?.bot && !s.leaving) as NonNullable<TableView["seats"][number]>[];
  const canAddBot = view.seats.some(s => !s) && (!view.tournament || view.tournament.status === "registering");
  return (
    <section className="panel host">
      <h2>{t("hostTools")}</h2>
      <div className="link-row">
        <span className="label">{t("playerLink")}</span>
        <code>{link}</code>
        <CopyButton text={link} />
      </div>
      <div className="row">
        {!view.started && view.tournament?.status !== "finished" && (
          <button className="btn primary" onClick={() => ask("admin:start")}>{view.tournament ? t("startTourney") : t("start")}</button>
        )}
        {view.started && !view.paused && view.tournament?.status !== "finished" && (
          <button className="btn" onClick={() => ask("admin:pause")}>{t("pause")}</button>
        )}
        {view.started && view.paused && <button className="btn primary" onClick={() => ask("admin:resume")}>{t("resume")}</button>}
        <button className={`btn ${view.bombPotNext ? "primary" : ""}`} onClick={() => ask("admin:bombPot", { value: !view.bombPotNext })}
          aria-pressed={view.bombPotNext}>
          {view.bombPotNext ? t("bombCalled") : t("bombNext")}
        </button>
      </div>
      <div className="row">
        {canAddBot && <button className="btn" onClick={() => ask("admin:addBot")}>{t("addBot")}</button>}
        {bots.length > 0 && (
          <button className="btn ghost" onClick={() => { for (const b of bots) void ask("admin:kick", { playerId: b.playerId }); }}>
            {t("removeBots")} ({bots.length})
          </button>
        )}
      </div>
      <h3>{t("requests")}</h3>
      {view.requests.length === 0 && <p className="hint">{t("noRequests")}</p>}
      {view.requests.map(r => (
        <Approve key={r.playerId} label={`${r.name} · #${r.seat + 1}`} amount={r.amount} fixed={!!view.tournament}
          onApprove={a => ask("admin:approveSeat", { playerId: r.playerId, amount: a })}
          onReject={() => ask("admin:rejectSeat", { playerId: r.playerId })} />
      ))}
    </section>
  );
}

function Approve({ label, amount, fixed, onApprove, onReject }: {
  label: string; amount: number; fixed?: boolean; onApprove(a: number): void; onReject(): void;
}) {
  const { t } = useLang();
  const [a, setA] = useState(String(amount));
  return (
    <div className="approve">
      <span className="who">{label}</span>
      {fixed
        ? <span className="num">{amount.toLocaleString()}</span>
        : <input type="number" inputMode="numeric" min={1} value={a} onChange={e => setA(e.target.value)} aria-label={t("chips")} />}
      <button className="btn primary sm" onClick={() => onApprove(Number(a))}>{t("approve")}</button>
      <button className="btn ghost sm" onClick={onReject}>{t("reject")}</button>
    </div>
  );
}

export function CopyButton({ text, label }: { text: string; label?: string }) {
  const { t } = useLang();
  const [done, setDone] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      // Plain http or an old in-app browser: fall back to a hidden text box.
      const ta = document.createElement("textarea");
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand("copy");
      ta.remove();
    }
    setDone(true);
    setTimeout(() => setDone(false), 1500);
  };
  return <button type="button" className="btn sm" onClick={copy}>{done ? t("copied") : label ?? t("copy")}</button>;
}
