// Start page: the host creates a game, or lists and closes the games on the server, with the host password.
import { useState } from "react";
import type { Variant } from "../engine/evaluate.ts";
import { DEFAULT_SETTINGS, standardLevels } from "../shared/protocol.ts";
import { useLang } from "./i18n.tsx";
import { Logo } from "./Logo.tsx";
import { CopyButton } from "./Side.tsx";

interface Saved { gameId: string; adminPath: string; createdAt: number }
const loadSaved = (): Saved[] => { try { return JSON.parse(localStorage.getItem("poker.hosted") ?? "[]"); } catch { return []; } };

export function Home() {
  const { t, lang, setLang } = useLang();
  const [password, setPassword] = useState("");
  const [s, setS] = useState({ ...DEFAULT_SETTINGS });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [made, setMade] = useState<Saved | null>(null);
  const [saved, setSaved] = useState(loadSaved);
  const [tab, setTab] = useState<"new" | "manage">("new");
  const num = (k: keyof typeof s) => (e: React.ChangeEvent<HTMLInputElement>) => setS({ ...s, [k]: Number(e.target.value) });

  const create = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErr("");
    try {
      const r = await fetch("/api/games", {
        method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ password, settings: s }),
      });
      const body = await r.json();
      if (!r.ok) { setErr(r.status === 401 ? t("wrongPassword") : body.error ?? "Error"); return; }
      const g = { gameId: body.gameId, adminPath: body.adminPath, createdAt: Date.now() };
      const list = [g, ...saved].slice(0, 20);
      try { localStorage.setItem("poker.hosted", JSON.stringify(list)); } catch { /* ignore */ }
      setSaved(list);
      setMade(g);
    } catch {
      setErr(t("reconnecting"));
    } finally {
      setBusy(false);
    }
  };

  const playerUrl = (id: string) => `${location.origin}/g/${id}`;
  return (
    <div className="home">
      <header className="topbar">
        <strong className="brand"><Logo size={26} /><span>{t("appName")}</span></strong>
        <div className="spacer" />
        <button className="btn sm" onClick={() => setLang(lang === "en" ? "zh" : "en")}>{t("language")}</button>
      </header>
      <main className="home-main">
        <h1>{t("homeTitle")}</h1>
        <p className="lede">{t("homeLede")}</p>
        <a className="practice-link" href="/g/practice">
          <strong>{t("practiceTitle")}</strong>
          <span>{t("practiceLede")}</span>
        </a>
        <div className="tabs home-tabs" role="tablist">
          <button role="tab" className={tab === "new" ? "on" : ""} aria-selected={tab === "new"} onClick={() => setTab("new")}>{t("newGame")}</button>
          <button role="tab" className={tab === "manage" ? "on" : ""} aria-selected={tab === "manage"} onClick={() => setTab("manage")}>{t("manageGames")}</button>
        </div>
        {tab === "manage" ? (
          <Manage password={password} setPassword={setPassword} onClosed={id => {
            const list = saved.filter(g => g.gameId !== id);
            try { localStorage.setItem("poker.hosted", JSON.stringify(list)); } catch { /* ignore */ }
            setSaved(list);
          }} />
        ) : made ? (
          <section className="panel made-links">
            <div className="link-row"><span className="label">{t("playerLink")}</span><code>{playerUrl(made.gameId)}</code><CopyButton text={playerUrl(made.gameId)} /></div>
            <div className="link-row"><span className="label">{t("adminLink")}</span><code>{location.origin + made.adminPath}</code><CopyButton text={location.origin + made.adminPath} /></div>
            <p className="warn-text">{t("adminWarn")}</p>
            <a className="btn primary" href={made.adminPath}>{t("openAdmin")}</a>
          </section>
        ) : (
          <form className="panel form" onSubmit={create}>
            <label>{t("hostPassword")}<input type="password" value={password} onChange={e => setPassword(e.target.value)} required autoComplete="current-password" /></label>
            <label>{t("game")}
              <select value={s.variant} onChange={e => setS({ ...s, variant: e.target.value as Variant, maxSeats: e.target.value === "PLO5" ? Math.min(9, s.maxSeats) : s.maxSeats })}>
                <option value="NLH">{t("nlh")}</option>
                <option value="PLO4">{t("plo4")}</option>
                <option value="PLO5">{t("plo5")}</option>
              </select>
            </label>
            <label>{t("modeLabel")}
              <select value={s.mode} onChange={e => setS({ ...s, mode: e.target.value as typeof s.mode })}>
                <option value="cash">{t("cashGame")}</option>
                <option value="tournament">{t("sitAndGo")}</option>
              </select>
            </label>
            {s.mode === "cash" ? (
              <div className="grid2">
                <label>{t("smallBlind")}<input type="number" min={1} value={s.smallBlind} onChange={num("smallBlind")} /></label>
                <label>{t("bigBlind")}<input type="number" min={1} value={s.bigBlind} onChange={num("bigBlind")} /></label>
                <label>{t("anteLabel")}<input type="number" min={0} value={s.ante} onChange={num("ante")} /></label>
                <label>{t("seats")}<input type="number" min={2} max={s.variant === "PLO5" ? 9 : 10} value={s.maxSeats} onChange={num("maxSeats")} /></label>
                <label>{t("buyIn")}<input type="number" min={1} value={s.defaultBuyIn} onChange={num("defaultBuyIn")} /></label>
                <label>{t("actionTime")}<input type="number" min={5} max={600} value={s.actionTime} onChange={num("actionTime")} /></label>
              </div>
            ) : (
              <div className="grid2">
                <label>{t("startingStack")}<input type="number" min={1} value={s.tournament.startingStack}
                  onChange={e => setS({ ...s, tournament: { ...s.tournament, startingStack: Number(e.target.value) } })} /></label>
                <label>{t("minutesCol")} / {t("levelCol")}<input type="number" min={1} max={240} value={s.tournament.levels[0].minutes}
                  onChange={e => setS({ ...s, tournament: { ...s.tournament, levels: standardLevels(Number(e.target.value) || 10) } })} /></label>
                <label>{t("seats")}<input type="number" min={2} max={s.variant === "PLO5" ? 9 : 10} value={s.maxSeats} onChange={num("maxSeats")} /></label>
                <label>{t("actionTime")}<input type="number" min={5} max={600} value={s.actionTime} onChange={num("actionTime")} /></label>
              </div>
            )}
            {err && <p className="error">{err}</p>}
            <button className="btn primary" disabled={busy}>{busy ? t("creating") : t("create")}</button>
          </form>
        )}
        {tab === "new" && saved.length > 0 && (
          <section className="panel">
            <h2>{t("yourGames")}</h2>
            <ul className="games">
              {saved.map(g => (
                <li key={g.gameId}>
                  <a href={g.adminPath}>{g.gameId}</a>
                  <span className="hint">{new Date(g.createdAt).toLocaleString()}</span>
                </li>
              ))}
            </ul>
          </section>
        )}
      </main>
    </div>
  );
}

interface GameRow {
  gameId: string; adminPath: string; createdAt: number; updatedAt: number;
  variant: Variant; mode: "cash" | "tournament"; smallBlind: number; bigBlind: number;
  seated: number; hands: number; paused: boolean; finished: boolean; watching: number;
}

function Manage({ password, setPassword, onClosed }: { password: string; setPassword(p: string): void; onClosed(id: string): void }) {
  const { t } = useLang();
  const [games, setGames] = useState<GameRow[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  const call = async (url: string) => {
    const r = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ password }) });
    const body = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(r.status === 401 ? t("wrongPassword") : body.error ?? "Error");
    return body;
  };
  const load = async (e?: React.FormEvent) => {
    e?.preventDefault();
    setBusy(true);
    setErr("");
    try { setGames((await call("/api/manage/games")).games); }
    catch (x) { setErr(x instanceof Error ? x.message : String(x)); }
    finally { setBusy(false); }
  };
  const close = async (id: string) => {
    if (!confirm(t("closeConfirm", { id }))) return;
    setBusy(true);
    try {
      await call(`/api/manage/games/${id}/close`);
      onClosed(id);
      setGames(g => g?.filter(x => x.gameId !== id) ?? null);
    } catch (x) { setErr(x instanceof Error ? x.message : String(x)); }
    finally { setBusy(false); }
  };
  const kind = (g: GameRow) => `${t(g.variant === "NLH" ? "nlh" : g.variant === "PLO4" ? "plo4" : "plo5")} · ${
    g.mode === "cash" ? `${t("cashGame")} ${g.smallBlind}/${g.bigBlind}` : t("sitAndGo")}`;

  return (
    <section className="panel form manage">
      <p className="hint">{t("manageLede")}</p>
      <form className="manage-login" onSubmit={load}>
        <label>{t("hostPassword")}<input type="password" value={password} onChange={e => setPassword(e.target.value)} required autoComplete="current-password" /></label>
        <button className="btn primary" disabled={busy}>{games ? t("refresh") : t("showGames")}</button>
      </form>
      {err && <p className="error">{err}</p>}
      {games && games.length === 0 && <p className="hint">{t("noGames")}</p>}
      {games && games.length > 0 && (
        <ul className="manage-list">
          {games.map(g => (
            <li key={g.gameId}>
              <div className="manage-main">
                <strong>{g.gameId}</strong> <span>{kind(g)}</span>
                <div className="hint">
                  {t("seatedN", { n: g.seated })} · {t("handsN", { n: g.hands })} · {t("watchingN", { n: g.watching })}
                  {g.paused && ` · ${t("pausedShort")}`}{g.finished && ` · ${t("tourneyOver")}`}
                  {" · "}{t("lastActive")} {new Date(g.updatedAt).toLocaleString()}
                </div>
              </div>
              <div className="manage-actions">
                <a className="btn sm" href={g.adminPath}>{t("openAdmin")}</a>
                <a className="btn sm ghost" href={`/api/games/${g.gameId}/ledger.csv?key=${g.adminPath.split("key=")[1]}`}>{t("downloadCsv")}</a>
                <button className="btn sm danger" disabled={busy} onClick={() => close(g.gameId)}>{t("closeGame")}</button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
