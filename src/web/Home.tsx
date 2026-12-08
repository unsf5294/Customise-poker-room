// Start page. Players: open the host's link, or try the practice game.
// Host: sign in once with the host password, then every game on the server is a card with its
// links and controls, and "New game" opens a short form.
import { useCallback, useEffect, useState } from "react";
import type { Variant } from "../engine/evaluate.ts";
import { DEFAULT_SETTINGS } from "../shared/protocol.ts";
import { useLang } from "./i18n.tsx";
import { Logo } from "./Logo.tsx";
import { CopyButton } from "./Side.tsx";

interface GameRow {
  gameId: string; adminPath: string; createdAt: number; updatedAt: number;
  variant: Variant; mode: "cash" | "tournament"; smallBlind: number; bigBlind: number;
  seated: number; hands: number; paused: boolean; finished: boolean; watching: number;
}

// The host password is kept for this browser tab only, so the host types it once per visit.
const PW_KEY = "poker.hostpw";
const loadPw = () => { try { return sessionStorage.getItem(PW_KEY) ?? ""; } catch { return ""; } };
const savePw = (pw: string) => { try { if (pw) sessionStorage.setItem(PW_KEY, pw); else sessionStorage.removeItem(PW_KEY); } catch { /* ignore */ } };

export function Home() {
  const { t, lang, setLang } = useLang();
  const [password, setPassword] = useState(loadPw);
  const [games, setGames] = useState<GameRow[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  const call = useCallback(async (url: string, extra: object = {}, pw = password) => {
    const r = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ password: pw, ...extra }) });
    const body = await r.json().catch(() => ({}));
    if (!r.ok) throw Object.assign(new Error(r.status === 401 ? t("wrongPassword") : body.error ?? "Error"), { status: r.status });
    return body;
  }, [password, t]);

  const load = useCallback(async (pw = password) => {
    setBusy(true);
    setErr("");
    try {
      const list = (await call("/api/manage/games", {}, pw)).games as GameRow[];
      setGames(list.sort((a, b) => b.updatedAt - a.updatedAt));
      savePw(pw);
    } catch (x) {
      setErr(x instanceof Error ? x.message : String(x));
      if ((x as { status?: number }).status === 401) { savePw(""); setGames(null); }
    } finally { setBusy(false); }
  }, [call, password]);

  // Signed in earlier in this tab: show the games straight away.
  useEffect(() => { if (password) void load(password); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const signOut = () => { savePw(""); setPassword(""); setGames(null); setErr(""); };

  return (
    <div className="home">
      <header className="topbar">
        <strong className="brand"><Logo size={26} /><span>{t("appName")}</span></strong>
        <div className="spacer" />
        {games && <button className="btn sm ghost" onClick={signOut}>{t("signOut")}</button>}
        <button className="btn sm" onClick={() => setLang(lang === "en" ? "zh" : "en")}>{t("language")}</button>
      </header>
      <main className={`home-main ${games ? "wide" : ""}`}>
        {!games ? (
          <>
            <h1>{t("homeTitle")}</h1>
            <div className="home-split">
              <section className="panel home-card">
                <h2>{t("playerSide")}</h2>
                <p className="hint">{t("playerSideLede")}</p>
                <a className="btn primary big" href="/practice">{t("practiceBtn")}</a>
                <p className="hint">{t("practiceLede")}</p>
              </section>
              <form className="panel form home-card" onSubmit={e => { e.preventDefault(); void load(); }}>
                <h2>{t("hostSide")}</h2>
                <p className="hint">{t("hostSideLede")}</p>
                <label>{t("hostPassword")}<input type="password" value={password} onChange={e => setPassword(e.target.value)} required autoComplete="current-password" /></label>
                {err && <p className="error">{err}</p>}
                <button className="btn primary" disabled={busy}>{t("signIn")}</button>
              </form>
            </div>
          </>
        ) : (
          <Dashboard games={games} busy={busy} err={err} call={call} reload={() => load()}
            setGames={setGames} />
        )}
      </main>
    </div>
  );
}

function Dashboard({ games, busy, err, call, reload, setGames }: {
  games: GameRow[]; busy: boolean; err: string;
  call(url: string, extra?: object): Promise<Record<string, unknown>>;
  reload(): void;
  setGames(f: (g: GameRow[] | null) => GameRow[] | null): void;
}) {
  const { t } = useLang();
  const [creating, setCreating] = useState(false);
  const [made, setMade] = useState<{ gameId: string; adminPath: string } | null>(null);
  const [error, setError] = useState("");

  const close = async (id: string) => {
    if (!confirm(t("closeConfirm", { id }))) return;
    try {
      await call(`/api/manage/games/${id}/close`);
      setGames(g => g?.filter(x => x.gameId !== id) ?? null);
      if (made?.gameId === id) setMade(null);
    } catch (x) { setError(x instanceof Error ? x.message : String(x)); }
  };

  return (
    <>
      <div className="dash-head">
        <h1>{t("yourGames")} <span className="count">{games.length}</span></h1>
        <div className="spacer" />
        <button className="btn sm ghost" disabled={busy} onClick={reload}>{t("refresh")}</button>
        <button className="btn primary" onClick={() => { setCreating(true); setMade(null); }}>+ {t("newGame")}</button>
      </div>
      {(err || error) && <p className="error">{err || error}</p>}

      {creating && (
        <NewGame call={call} onCancel={() => setCreating(false)} onMade={g => {
          setCreating(false);
          setMade(g);
          reload();
        }} />
      )}
      {made && <MadeLinks made={made} onClose={() => setMade(null)} />}

      {games.length === 0 && !creating && <p className="hint empty">{t("noGames")}</p>}
      <ul className="game-cards">
        {games.map(g => <GameCard key={g.gameId} g={g} fresh={made?.gameId === g.gameId} onClose={() => close(g.gameId)} />)}
      </ul>
      <p className="hint">{t("manageLede")}</p>
      <a className="practice-link" href="/practice">
        <strong>{t("practiceTitle")}</strong>
        <span>{t("practiceLede")}</span>
      </a>
    </>
  );
}

function statusOf(g: GameRow): { key: "statusFinished" | "statusPaused" | "statusRunning" | "statusWaiting"; cls: string } {
  if (g.finished) return { key: "statusFinished", cls: "" };
  if (g.paused) return { key: "statusPaused", cls: "warn" };
  if (g.seated >= 2 && g.hands > 0) return { key: "statusRunning", cls: "good" };
  return { key: "statusWaiting", cls: "" };
}

function ago(ms: number, lang: string) {
  const s = Math.round((ms - Date.now()) / 1000);
  const rtf = new Intl.RelativeTimeFormat(lang === "zh" ? "zh-CN" : "en", { numeric: "auto" });
  if (Math.abs(s) < 60) return rtf.format(s, "second");
  if (Math.abs(s) < 3600) return rtf.format(Math.round(s / 60), "minute");
  if (Math.abs(s) < 86400) return rtf.format(Math.round(s / 3600), "hour");
  return rtf.format(Math.round(s / 86400), "day");
}

function GameCard({ g, fresh, onClose }: { g: GameRow; fresh: boolean; onClose(): void }) {
  const { t, lang } = useLang();
  const st = statusOf(g);
  const player = `${location.origin}/g/${g.gameId}`;
  const key = g.adminPath.split("key=")[1] ?? "";
  const kind = `${t(g.variant === "NLH" ? "nlh" : g.variant === "PLO4" ? "plo4" : "plo5")} · ${
    g.mode === "cash" ? `${t("cashGame")} ${g.smallBlind}/${g.bigBlind}` : t("sitAndGo")}`;
  return (
    <li className={`game-card ${fresh ? "fresh" : ""}`}>
      <div className="game-card-top">
        <strong className="game-id">{g.gameId}</strong>
        <span className={`pill ${st.cls}`}>{t(st.key)}</span>
      </div>
      <div className="game-kind">{kind}</div>
      <div className="hint">
        {t("seatedN", { n: g.seated })} · {t("handsN", { n: g.hands })} · {t("watchingN", { n: g.watching })} · {t("lastActive")} {ago(g.updatedAt, lang)}
      </div>
      <div className="game-card-actions">
        <a className="btn sm primary" href={g.adminPath}>{t("openAdmin")}</a>
        <CopyButton text={player} label={t("copyPlayerLink")} />
        <a className="btn sm ghost" href={`/api/games/${g.gameId}/ledger.csv?key=${key}`}>{t("downloadCsv")}</a>
        <span className="spacer" />
        <button className="btn sm danger" onClick={onClose}>{t("closeGame")}</button>
      </div>
    </li>
  );
}

function MadeLinks({ made, onClose }: { made: { gameId: string; adminPath: string }; onClose(): void }) {
  const { t } = useLang();
  const player = `${location.origin}/g/${made.gameId}`;
  const admin = location.origin + made.adminPath;
  return (
    <section className="panel made-links">
      <div className="dash-head"><h2>{t("gameReady", { id: made.gameId })}</h2><div className="spacer" /><button className="btn sm ghost" onClick={onClose}>✕</button></div>
      <div className="link-row"><span className="label">{t("playerLink")}</span><code>{player}</code><CopyButton text={player} /></div>
      <div className="link-row"><span className="label">{t("adminLink")}</span><code>{admin}</code><CopyButton text={admin} /></div>
      <p className="warn-text">{t("adminWarn")}</p>
      <a className="btn primary" href={made.adminPath}>{t("openAdmin")}</a>
    </section>
  );
}

function NewGame({ call, onCancel, onMade }: {
  call(url: string, extra?: object): Promise<Record<string, unknown>>;
  onCancel(): void;
  onMade(g: { gameId: string; adminPath: string }): void;
}) {
  const { t } = useLang();
  const [s, setS] = useState({ ...DEFAULT_SETTINGS });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const num = (k: keyof typeof s) => (e: React.ChangeEvent<HTMLInputElement>) => setS({ ...s, [k]: Number(e.target.value) });
  const maxSeats = s.variant === "PLO5" ? 9 : 10;

  const create = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErr("");
    try {
      const body = await call("/api/games", { settings: s });
      onMade({ gameId: String(body.gameId), adminPath: String(body.adminPath) });
    } catch (x) { setErr(x instanceof Error ? x.message : String(x)); }
    finally { setBusy(false); }
  };

  return (
    <form className="panel form new-game" onSubmit={create}>
      <div className="dash-head"><h2>{t("newGame")}</h2><div className="spacer" /><button type="button" className="btn sm ghost" onClick={onCancel}>✕</button></div>
      <div className="seg" role="radiogroup" aria-label={t("modeLabel")}>
        {(["cash", "tournament"] as const).map(m => (
          <button key={m} type="button" role="radio" aria-checked={s.mode === m} className={s.mode === m ? "on" : ""}
            onClick={() => setS({ ...s, mode: m })}>{t(m === "cash" ? "cashGame" : "sitAndGo")}</button>
        ))}
      </div>
      <div className="seg" role="radiogroup" aria-label={t("game")}>
        {(["NLH", "PLO4", "PLO5"] as const).map(v => (
          <button key={v} type="button" role="radio" aria-checked={s.variant === v} className={s.variant === v ? "on" : ""}
            onClick={() => setS({ ...s, variant: v, maxSeats: v === "PLO5" ? Math.min(9, s.maxSeats) : s.maxSeats })}>
            {t(v === "NLH" ? "nlh" : v === "PLO4" ? "plo4" : "plo5")}
          </button>
        ))}
      </div>
      {s.mode === "cash" ? (
        <div className="grid2">
          <label>{t("smallBlind")}<input type="number" min={1} value={s.smallBlind} onChange={num("smallBlind")} /></label>
          <label>{t("bigBlind")}<input type="number" min={1} value={s.bigBlind} onChange={num("bigBlind")} /></label>
          <label>{t("buyIn")}<input type="number" min={1} value={s.defaultBuyIn} onChange={num("defaultBuyIn")} /></label>
          <label>{t("seats")}<input type="number" min={2} max={maxSeats} value={s.maxSeats} onChange={num("maxSeats")} /></label>
        </div>
      ) : (
        <>
          <div className="grid2">
            <label>{t("startingStack")}<input type="number" min={1} value={s.tournament.startingStack}
              onChange={e => setS({ ...s, tournament: { ...s.tournament, startingStack: Number(e.target.value) } })} /></label>
            <label>{t("seats")}<input type="number" min={2} max={maxSeats} value={s.maxSeats} onChange={num("maxSeats")} /></label>
          </div>
          <p className="hint">{t("levelsFixed")}</p>
        </>
      )}
      <p className="hint">{t("moreInSettings")}</p>
      {err && <p className="error">{err}</p>}
      <button className="btn primary" disabled={busy}>{busy ? t("creating") : t("create")}</button>
    </form>
  );
}
