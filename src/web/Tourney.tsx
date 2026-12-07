// Tournament clock bar (level, blinds, countdown, players left, prizes) and the final results.
import type { TableView } from "../shared/protocol.ts";
import { useLang } from "./i18n.tsx";
import { useTicker } from "./Table.tsx";

const clock = (ms: number) => {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};

export function TourneyBar({ view, serverNow }: { view: TableView; serverNow(): number }) {
  const { t } = useLang();
  const tv = view.tournament;
  useTicker(!!tv?.clockRunning, 500);
  if (!tv) return null;

  if (tv.status === "registering") {
    return (
      <div className="tourney-bar">
        <strong>{t("sitAndGo")}</strong>
        <span>{t("registering", { n: tv.entrants })}</span>
        <span>{t("startingStack")} {tv.startingStack.toLocaleString()}</span>
        {tv.prizePool > 0 && <span>{t("prizePool", { n: tv.prizePool.toLocaleString() })}</span>}
      </div>
    );
  }
  if (tv.status === "finished") return <TourneyResults view={view} />;

  const L = tv.levels[tv.level];
  const next = tv.levels[tv.levelByTime + 1] ?? null;
  const left = tv.levelLeftMs == null ? null
    : tv.clockRunning ? tv.levelLeftMs - (serverNow() - view.now) : tv.levelLeftMs;
  const upNext = tv.levelByTime > tv.level;
  return (
    <div className="tourney-bar">
      <strong>{t("levelN", { n: tv.level + 1 })}</strong>
      <span className="blinds-now">{L.smallBlind.toLocaleString()}/{L.bigBlind.toLocaleString()}{L.ante ? ` · ${t(view.settings.bbAnte ? "bbAnteLabel" : "anteLabel")} ${L.ante}` : ""}</span>
      {upNext
        ? <span className="up-next">{t("blindsUpNext")}</span>
        : left != null && <span className={`level-clock ${left < 60_000 ? "soon" : ""}`}>{clock(left)}{!tv.clockRunning ? ` (${t("pausedShort")})` : ""}</span>}
      {next && <span className="hint">{t("nextLevel", { sb: next.smallBlind.toLocaleString(), bb: next.bigBlind.toLocaleString() })}</span>}
      <span>{t("playersLeft", { n: tv.alive, total: tv.entrants })}</span>
      {tv.prizePool > 0 && <span>{t("prizePool", { n: tv.prizePool.toLocaleString() })}</span>}
    </div>
  );
}

export function TourneyResults({ view }: { view: TableView }) {
  const { t } = useLang();
  const tv = view.tournament!;
  return (
    <div className="tourney-bar results">
      <strong>{t("tourneyOver")}</strong>
      <ol className="places">
        {tv.results.map(r => (
          <li key={r.playerId} className={r.place === 1 ? "first" : ""}>
            <span className="place">{t("place", { n: r.place })}</span> {r.name}
            {r.prize > 0 && <span className="prize"> · {r.prize.toLocaleString()}</span>}
          </li>
        ))}
      </ol>
    </div>
  );
}
