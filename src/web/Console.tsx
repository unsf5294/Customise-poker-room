// Host console under the table: players, settings, ledger and hand history.
import { useEffect, useState } from "react";
import type { Variant } from "../engine/evaluate.ts";
import { handName } from "../engine/names.ts";
import type { HandRecord } from "../server/room.ts";
import type { HandSummary } from "../server/store.ts";
import { type BlindLevel, type Settings, standardLevels, type TableView } from "../shared/protocol.ts";
import { Card } from "./Card.tsx";
import type { Ask } from "./Controls.tsx";
import { useLang } from "./i18n.tsx";
import { logLines } from "./log.ts";

type Tab = "players" | "settings" | "ledger" | "history";

export function Console({ view, ask, adminKey }: { view: TableView; ask: Ask; adminKey: string }) {
  const { t } = useLang();
  const [tab, setTab] = useState<Tab>(() => {
    try { return (localStorage.getItem("poker.consoleTab") as Tab) || "players"; } catch { return "players"; }
  });
  const pick = (x: Tab) => { setTab(x); try { localStorage.setItem("poker.consoleTab", x); } catch { /* ignore */ } };
  const tabs: [Tab, string][] = [["players", t("playersTab")], ["settings", t("settingsTab")], ["ledger", t("ledgerTab")], ["history", t("historyTab")]];
  return (
    <section className="panel console">
      <div className="tabs" role="tablist">
        {tabs.map(([k, label]) => (
          <button key={k} role="tab" aria-selected={tab === k} className={tab === k ? "on" : ""} onClick={() => pick(k)}>{label}</button>
        ))}
      </div>
      <div className="console-body">
        {tab === "players" && <Players view={view} ask={ask} />}
        {tab === "settings" && <SettingsForm view={view} ask={ask} />}
        {tab === "ledger" && <Ledger view={view} adminKey={adminKey} />}
        {tab === "history" && <History view={view} adminKey={adminKey} />}
      </div>
    </section>
  );
}

// ---------------- players ----------------
function Players({ view, ask }: { view: TableView; ask: Ask }) {
  const { t } = useLang();
  const seated = view.seats.filter(s => s && !s.pending);
  if (!seated.length) return <p className="hint">{t("noPlayers")}</p>;
  return (
    <div className="players">
      <table className="grid-table">
        <thead>
          <tr><th>{t("seatCol")}</th><th>{t("nameCol")}</th><th>{t("statusCol")}</th><th>{t("stackCol")}</th><th>{t("timeBankCol")}</th><th /></tr>
        </thead>
        <tbody>
          {seated.map(s => <PlayerRow key={s!.playerId} s={s!} ask={ask} />)}
        </tbody>
      </table>
      <button className="btn sm" onClick={() => ask("admin:setTimeBank", {})}>{t("refillAll")}</button>
    </div>
  );
}

function PlayerRow({ s, ask }: { s: NonNullable<TableView["seats"][number]>; ask: Ask }) {
  const { t } = useLang();
  const [stack, setStack] = useState(String(s.stack));
  // Follow the live stack unless the host is typing a new one.
  const [editing, setEditing] = useState(false);
  useEffect(() => { if (!editing) setStack(String(s.stack)); }, [s.stack, editing]);
  const status = s.leaving ? t("leaving") : !s.connected ? t("away") : s.sittingOut ? t("sittingOut") : s.bot ? t("botTag") : t("online");
  return (
    <tr>
      <td className="num">#{s.seat + 1}</td>
      <td className="name">{s.name}</td>
      <td><span className={`pill ${!s.connected ? "bad" : s.sittingOut ? "warn" : "good"}`}>{status}</span></td>
      <td>
        <form className="inline-form" onSubmit={e => {
          e.preventDefault();
          setEditing(false);
          void ask("admin:setStack", { playerId: s.playerId, stack: Number(stack) });
        }}>
          <input type="number" inputMode="numeric" min={0} value={stack} onFocus={() => setEditing(true)}
            onChange={e => setStack(e.target.value)} aria-label={t("stackCol")} />
          <button className="btn sm" type="submit">{t("set")}</button>
        </form>
        {s.pendingStack != null && <div className="hint">→ {s.pendingStack} {t("afterHand")}</div>}
      </td>
      <td className="num">
        {s.timeBank}s <button className="btn sm ghost" onClick={() => ask("admin:setTimeBank", { playerId: s.playerId })}>{t("refill")}</button>
      </td>
      <td className="actions">
        <button className="btn sm" onClick={() => ask("admin:sitOut", { playerId: s.playerId, value: !s.sittingOut })}>
          {s.sittingOut ? t("sitInBtn") : t("sitOutBtn")}
        </button>
        <button className="btn sm danger" onClick={() => { if (confirm(t("confirmRemove", { name: s.name }))) void ask("admin:kick", { playerId: s.playerId }); }}>
          {t("remove")}
        </button>
      </td>
    </tr>
  );
}

// ---------------- settings ----------------
function SettingsForm({ view, ask }: { view: TableView; ask: Ask }) {
  const { t } = useLang();
  const [s, setS] = useState<Settings>(view.settings);
  const [saved, setSaved] = useState(false);
  const edit = (patch: Partial<Settings>) => { setSaved(false); setS({ ...s, ...patch }); };
  const editT = (patch: Partial<Settings["tournament"]>) => edit({ tournament: { ...s.tournament, ...patch } });
  const num = (k: keyof Settings) => (e: React.ChangeEvent<HTMLInputElement>) => edit({ [k]: Number(e.target.value) } as Partial<Settings>);
  const maxSeats = s.variant === "PLO5" ? 9 : 10;
  const modeLocked = view.seats.some(x => x) || view.requests.length > 0 || view.started;
  const tour = s.mode === "tournament";

  return (
    <form className="form settings" onSubmit={async e => {
      e.preventDefault();
      const r = await ask("admin:settings", { settings: s });
      setSaved(r.ok);
    }}>
      <label>{t("modeLabel")}
        <select value={s.mode} disabled={modeLocked} onChange={e => edit({ mode: e.target.value as Settings["mode"] })}>
          <option value="cash">{t("cashGame")}</option>
          <option value="tournament">{t("sitAndGo")}</option>
        </select>
      </label>
      {modeLocked && <p className="hint">{t("modeLocked")}</p>}

      <div className="grid2">
        <label>{t("game")}
          <select value={s.variant} onChange={e => edit({ variant: e.target.value as Variant })}>
            <option value="NLH">{t("nlh")}</option>
            <option value="PLO4">{t("plo4")}</option>
            <option value="PLO5">{t("plo5")}</option>
          </select>
        </label>
        {!tour && <>
          <label>{t("smallBlind")}<input type="number" min={1} value={s.smallBlind} onChange={num("smallBlind")} /></label>
          <label>{t("bigBlind")}<input type="number" min={1} value={s.bigBlind} onChange={num("bigBlind")} /></label>
          <label>{t("anteLabel")}<input type="number" min={0} value={s.ante} onChange={num("ante")} /></label>
          <label>{t("buyIn")}<input type="number" min={1} value={s.defaultBuyIn} onChange={num("defaultBuyIn")} /></label>
        </>}
        <label>{t("seats")}<input type="number" min={2} max={maxSeats} value={s.maxSeats} onChange={num("maxSeats")} /></label>
        <label>{t("actionTime")}<input type="number" min={5} max={600} value={s.actionTime} onChange={num("actionTime")} /></label>
        <label>{t("timeBankLabel")}<input type="number" min={0} max={3600} value={s.timeBank} onChange={num("timeBank")} /></label>
      </div>
      <label className="check">
        <input type="checkbox" checked={s.runItTwice} onChange={e => edit({ runItTwice: e.target.checked })} />
        {t("runItTwiceLabel")}
      </label>
      <label className="check">
        <input type="checkbox" checked={s.bbAnte} onChange={e => edit({ bbAnte: e.target.checked })} />
        {t("bbAnteCheck")}
      </label>

      <h3>{t("extras")}</h3>
      <label className="check">
        <input type="checkbox" checked={s.straddle} onChange={e => edit({ straddle: e.target.checked })} />
        {t("straddleAllowed")}
      </label>
      <div className="grid2">
        <label>{t("bombEvery")}<input type="number" min={0} value={s.bombPotEvery} onChange={num("bombPotEvery")} /></label>
        <label>{t("bombBB")}<input type="number" min={1} max={100} value={s.bombPotBB} onChange={num("bombPotBB")} /></label>
        <label>{t("sevenDeuceLabel")}<input type="number" min={0} value={s.sevenDeuce} onChange={num("sevenDeuce")} /></label>
        <label>{t("standUpLabel")}<input type="number" min={0} value={s.standUp} onChange={num("standUp")} /></label>
      </div>

      {tour && <>
        <h3>{t("tourneySettings")}</h3>
        <div className="grid2">
          <label>{t("startingStack")}
            <input type="number" min={1} value={s.tournament.startingStack} disabled={view.tournament?.status !== "registering"}
              onChange={e => editT({ startingStack: Number(e.target.value) })} />
          </label>
        </div>
        <LevelsEditor levels={s.tournament.levels} current={view.tournament?.level ?? null}
          onChange={levels => editT({ levels })} />
        <p className="hint">{t("levelEdits")}</p>
      </>}

      <div className="row">
        <button className="btn primary" type="submit">{t("save")}</button>
        {saved && <span className="hint ok">{t("saved")}</span>}
      </div>
    </form>
  );
}

function LevelsEditor({ levels, current, onChange }: { levels: BlindLevel[]; current: number | null; onChange(l: BlindLevel[]): void }) {
  const { t } = useLang();
  const [minutes, setMinutes] = useState(String(levels[0]?.minutes ?? 10));
  const set = (i: number, k: keyof BlindLevel, v: number) => onChange(levels.map((l, j) => (j === i ? { ...l, [k]: v } : l)));
  const add = () => {
    const last = levels[levels.length - 1] ?? { smallBlind: 10, bigBlind: 20, ante: 0, minutes: 10 };
    onChange([...levels, { ...last, smallBlind: last.smallBlind * 2, bigBlind: last.bigBlind * 2, ante: last.ante * 2 }]);
  };
  return (
    <div className="levels">
      <div className="row">
        <strong>{t("levelsLabel")}</strong>
        <span className="spacer" />
        <button type="button" className="btn sm ghost" onClick={() => onChange(standardLevels(Number(minutes) || 10))}>{t("standardBlinds")}</button>
        <span className="hint">{t("allMinutes")}</span>
        <input className="tiny" type="number" min={1} max={240} value={minutes} onChange={e => setMinutes(e.target.value)} aria-label={t("minutesCol")} />
        <button type="button" className="btn sm" onClick={() => onChange(levels.map(l => ({ ...l, minutes: Number(minutes) || l.minutes })))}>
          {t("set")}
        </button>
      </div>
      <table className="grid-table levels-table">
        <thead>
          <tr><th>{t("levelCol")}</th><th>{t("smallBlind")}</th><th>{t("bigBlind")}</th><th>{t("anteLabel")}</th><th>{t("minutesCol")}</th><th /></tr>
        </thead>
        <tbody>
          {levels.map((l, i) => (
            <tr key={i} className={current === i ? "current" : ""}>
              <td className="num">{i + 1}</td>
              {(["smallBlind", "bigBlind", "ante", "minutes"] as const).map(k => (
                <td key={k}>
                  <input type="number" min={k === "ante" ? 0 : 1} value={l[k]} onChange={e => set(i, k, Number(e.target.value))} aria-label={`${t("levelCol")} ${i + 1} ${t(k === "minutes" ? "minutesCol" : k === "ante" ? "anteLabel" : k)}`} />
                </td>
              ))}
              <td>
                <button type="button" className="btn sm ghost" disabled={levels.length <= 1} aria-label="remove"
                  onClick={() => onChange(levels.filter((_, j) => j !== i))}>✕</button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <button type="button" className="btn sm" onClick={add}>{t("addLevel")}</button>
    </div>
  );
}

// ---------------- ledger ----------------
function Ledger({ view, adminKey }: { view: TableView; adminKey: string }) {
  const { t } = useLang();
  const rows = view.ledger ?? [];
  if (!rows.length) return <p className="hint">{t("noLedger")}</p>;
  const sum = (k: "buyIn" | "cashOut" | "stack" | "net") => rows.reduce((a, r) => a + r[k], 0);
  const download = async () => {
    // Fetch with the key in a header (not the address), then save the file.
    const r = await fetch(`/api/games/${view.gameId}/ledger.csv`, { headers: { "x-admin-key": adminKey } });
    const url = URL.createObjectURL(await r.blob());
    const a = document.createElement("a");
    a.href = url;
    a.download = `ledger-${view.gameId}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  const net = (n: number) => <span className={n > 0 ? "plus" : n < 0 ? "minus" : ""}>{n > 0 ? "+" : ""}{n.toLocaleString()}</span>;
  return (
    <div className="ledger">
      <table className="grid-table">
        <thead>
          <tr><th>{t("nameCol")}</th><th className="num">{t("buyInCol")}</th><th className="num">{t("cashOutCol")}</th><th className="num">{t("stackCol")}</th><th className="num">{t("netCol")}</th></tr>
        </thead>
        <tbody>
          {[...rows].sort((a, b) => b.net - a.net).map(r => (
            <tr key={r.playerId}>
              <td className="name">{r.name}</td>
              <td className="num">{r.buyIn.toLocaleString()}</td>
              <td className="num">{r.cashOut.toLocaleString()}</td>
              <td className="num">{r.stack.toLocaleString()}</td>
              <td className="num">{net(r.net)}</td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr>
            <td>{t("total")}</td><td className="num">{sum("buyIn").toLocaleString()}</td><td className="num">{sum("cashOut").toLocaleString()}</td>
            <td className="num">{sum("stack").toLocaleString()}</td><td className="num">{net(sum("net"))}</td>
          </tr>
        </tfoot>
      </table>
      <button className="btn sm" onClick={download}>{t("downloadCsv")}</button>
    </div>
  );
}

// ---------------- history ----------------
function History({ view, adminKey }: { view: TableView; adminKey: string }) {
  const { t } = useLang();
  const [list, setList] = useState<HandSummary[] | null>(null);
  const [more, setMore] = useState(true);
  const [open, setOpen] = useState<HandRecord | null>(null);
  const get = (path: string) => fetch(`/api/games/${view.gameId}${path}`, { headers: { "x-admin-key": adminKey } }).then(r => r.json());

  const load = async (before?: number) => {
    const page: HandSummary[] = await get(`/hands?limit=25${before ? `&before=${before}` : ""}`);
    setList(l => (before ? [...(l ?? []), ...page] : page));
    setMore(page.length === 25);
  };
  // Refresh the newest hands whenever a hand finishes.
  const finished = view.hand?.phase === "complete" ? view.handNumber : view.handNumber - 1;
  useEffect(() => { void load(); }, [finished]); // eslint-disable-line react-hooks/exhaustive-deps

  if (open) return <HandDetail rec={open} onBack={() => setOpen(null)} />;
  if (!list) return null;
  if (!list.length) return <p className="hint">{t("noHands")}</p>;
  return (
    <div className="history">
      <ul className="hand-list">
        {list.map(h => (
          <li key={h.number}>
            <button className="hand-row" onClick={async () => setOpen(await get(`/hands/${h.number}`))}>
              <span className="num">#{h.number}</span>
              <span className="hint">{new Date(h.endedAt).toLocaleTimeString()}</span>
              <span className="changes">
                {h.results.filter(r => r.change !== 0).map(r => (
                  <span key={r.name} className={r.change > 0 ? "plus" : "minus"}>{r.name} {r.change > 0 ? "+" : ""}{r.change}</span>
                ))}
              </span>
            </button>
          </li>
        ))}
      </ul>
      {more && <button className="btn sm" onClick={() => load(list[list.length - 1].number)}>{t("loadMore")}</button>}
    </div>
  );
}

function HandDetail({ rec, onBack }: { rec: HandRecord; onBack(): void }) {
  const { t, lang } = useLang();
  const names = Object.fromEntries(rec.players.map(p => [p.seat, p.name]));
  const values = rec.result.values;
  return (
    <div className="hand-detail">
      <div className="row">
        <button className="btn sm" onClick={onBack}>← {t("back")}</button>
        <strong>{t("hand", { n: rec.number })}</strong>
        <span className="hint">{rec.settings.variant} {rec.settings.smallBlind}/{rec.settings.bigBlind} · {new Date(rec.startedAt).toLocaleString()}</span>
      </div>
      <div className="detail-boards">
        {rec.boards.map((b, i) => (
          <div key={i} className="board">{b.map(c => <Card key={c} card={c} size="sm" />)}</div>
        ))}
      </div>
      <table className="grid-table">
        <tbody>
          {rec.players.map(p => {
            const change = p.endStack - p.startStack;
            const v = values[p.seat]?.[0];
            return (
              <tr key={p.seat}>
                <td className="num">#{p.seat + 1}{p.seat === rec.button ? " D" : ""}</td>
                <td className="name">{p.name}</td>
                <td><div className="mini-hole">{p.hole.map(c => <Card key={c} card={c} size="sm" />)}</div></td>
                <td className="hint">{v ? handName(v, lang) : ""}</td>
                <td className="num"><span className={change > 0 ? "plus" : change < 0 ? "minus" : ""}>{change > 0 ? "+" : ""}{change}</span></td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <div className="detail-log">
        {logLines({ number: rec.number, names, events: rec.events }, t, lang).map((l, i) => <p key={i} className="log-line">{l}</p>)}
      </div>
    </div>
  );
}
