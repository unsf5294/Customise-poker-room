// A game page: the player link and the admin link both use this.
import { useCallback, useEffect, useRef, useState } from "react";
import { Console } from "./Console.tsx";
import { Controls, SeatDialog } from "./Controls.tsx";
import { useLang } from "./i18n.tsx";
import { Logo } from "./Logo.tsx";
import type { LoggedHand } from "./log.ts";
import { ChatLog, HostPanel } from "./Side.tsx";
import { isMuted, play, setMuted, unlockAudio } from "./sounds.ts";
import { HandInfo, Table } from "./Table.tsx";
import { TourneyBar } from "./Tourney.tsx";
import { useEquity } from "./useEquity.ts";
import { type GameConn, saveToken, useGame } from "./useGame.ts";

/** A game on the server, over the network. */
export function Game({ gameId, adminKey }: { gameId: string; adminKey: string | null }) {
  const conn = useGame(gameId, adminKey);
  return <GameView gameId={gameId} adminKey={adminKey} conn={conn} />;
}

/** The game screen, for a game on the server or the practice game running in this browser. */
export function GameView({ gameId, adminKey, conn }: { gameId: string; adminKey: string | null; conn: GameConn }) {
  const { t, lang, setLang, errorText } = useLang();
  const { view } = conn;
  const [sitAt, setSitAt] = useState<number | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [hands, setHands] = useState<LoggedHand[]>([]);
  const [muted, setMutedState] = useState(isMuted());
  const [fourColor, setFourColor] = useState(() => { try { return localStorage.getItem("poker.4c") === "1"; } catch { return false; } });
  const prev = useRef(view);
  const equity = useEquity(view);
  // Stream view: just the table (with every card and win chances), for OBS. ?stream=1 opens in it.
  const [stream, setStream] = useState(() => adminKey != null && new URLSearchParams(location.search).get("stream") === "1");
  useEffect(() => {
    if (!stream) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setStream(false); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [stream]);

  // Requests that fail show a short message.
  const ask = useCallback(async (event: string, payload?: object) => {
    const r = await conn.ask(event, payload);
    if (!r.ok) {
      setToast(errorText(r.error, r.message));
      setTimeout(() => setToast(null), 3500);
    }
    return r;
  }, [conn.ask, errorText]);

  // Keep a log of recent hands, with names captured while they were seated.
  useEffect(() => {
    const h = view?.hand;
    if (!view || !h) return;
    setHands(list => {
      const old = list.find(x => x.number === h.number);
      const names = { ...(old?.names ?? {}) };
      for (const s of view.seats) if (s?.inHand) names[s.seat] = s.name;
      return [...list.filter(x => x.number !== h.number), { number: h.number, names, events: h.events }].slice(-30);
    });
  }, [view]);

  // Sounds and the tab title.
  useEffect(() => {
    const before = prev.current;
    prev.current = view;
    const myTurn = !!view?.legal;
    document.title = myTurn ? `● ${t("yourTurn")} · ${t("appName")}` : t("appName");
    if (!view?.hand || !before) return;
    if (myTurn && !before.legal) { play("turn"); navigator.vibrate?.(120); }
    const h = view.hand;
    const ph = before.hand;
    if (!ph || ph.number !== h.number) { play("deal"); return; }
    for (const e of h.events.slice(ph.events.length)) {
      if (e.t === "act") play(e.action === "fold" ? "fold" : e.action === "check" ? "check" : "chip");
      else if (e.t === "street" || e.t === "runout") play("deal");
      else if (e.t === "win" && e.seat === view.you?.seat) play("win");
    }
  }, [view, t]);

  useEffect(() => {
    document.documentElement.classList.toggle("four-color", fourColor);
    try { localStorage.setItem("poker.4c", fourColor ? "1" : "0"); } catch { /* ignore */ }
  }, [fourColor]);

  if (conn.fatal) {
    return <div className="center-page"><p className="error">{conn.fatal === "notAdmin" ? t("badAdmin") : conn.fatal === "gameClosed" ? t("gameClosed") : t("noGame")}</p><a href="/">{t("appName")}</a></div>;
  }
  if (!view) return <div className="center-page"><p>{t("connecting")}</p></div>;

  return (
    <div className={`game ${stream ? "stream" : ""}`} onPointerDown={unlockAudio} onKeyDown={unlockAudio}>
      <header className="topbar">
        <strong className="brand"><Logo size={26} /><span>{t("appName")}</span></strong>
        {view.isAdmin && <span className="tag admin">{t("hostTools")}</span>}
        <span className={`dot ${conn.status}`} title={conn.status} />
        {conn.latency != null && (
          <span className={`ping ${conn.latency < 150 ? "good" : conn.latency < 300 ? "ok" : "bad"}`} title={t("pingTitle")}>{conn.latency} ms</span>
        )}
        <HandInfo view={view} />
        <div className="spacer" />
        {view.isAdmin && (
          <button className="btn sm stream-toggle" onClick={() => setStream(!stream)}>{stream ? t("exitStream") : t("streamView")}</button>
        )}
        <button className="btn sm ghost" onClick={() => setFourColor(!fourColor)} aria-pressed={fourColor}>{t("fourColor")}</button>
        <button className="btn sm ghost" onClick={() => { setMuted(!muted); setMutedState(!muted); }} aria-pressed={!muted}>
          {t("sound")}: {muted ? "✕" : "✓"}
        </button>
        <button className="btn sm" onClick={() => setLang(lang === "en" ? "zh" : "en")}>{t("language")}</button>
      </header>
      {conn.status === "offline" && <div className="banner warn">{t("reconnecting")}</div>}
      {view.practice && !stream && <div className="banner info">{t("practiceBanner")}</div>}
      <main className="layout">
        <section className="table-area">
          <TourneyBar view={view} serverNow={conn.serverNow} />
          <Table view={view} serverNow={conn.serverNow} onSit={seat => setSitAt(seat)} equity={equity} />
          {view.isAdmin
            ? !stream && <Console view={view} ask={ask} adminKey={adminKey!} />
            : <Controls view={view} ask={ask} />}
        </section>
        {!stream && (
          <aside className="side">
            {view.isAdmin && <HostPanel view={view} ask={ask} />}
            <ChatLog chat={conn.chat} hands={hands} view={view} ask={ask} />
          </aside>
        )}
      </main>
      {sitAt != null && (
        <SeatDialog seat={sitAt} view={view} ask={conn.ask} onDone={() => setSitAt(null)} onToken={tok => saveToken(gameId, tok)} />
      )}
      {toast && <div className="toast" role="status">{toast}</div>}
    </div>
  );
}
