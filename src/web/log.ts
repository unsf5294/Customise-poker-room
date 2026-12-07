// Turns a hand's events into readable log lines.
import type { HandEvent } from "../engine/hand.ts";
import { handName, type Lang } from "../engine/names.ts";
import { cardText } from "./Card.tsx";
import type { T } from "./i18n.tsx";

export interface LoggedHand {
  number: number;
  /** Seat -> player name, captured while the hand was on screen. */
  names: Record<number, string>;
  events: HandEvent[];
}

export function logLines(h: LoggedHand, t: T, lang: Lang): string[] {
  const name = (seat: number) => h.names[seat] ?? `#${seat + 1}`;
  const cards = (cs: string[]) => cs.map(cardText).join(" ");
  const ranTwice = h.events.some(e => e.t === "rit" && e.runs === 2);
  const lines: string[] = [];
  const wins: string[] = []; // listed after the shown hands, like a dealer would announce
  for (const e of h.events) {
    switch (e.t) {
      case "post":
        lines.push(t("posts", { name: name(e.seat), kind: t(e.kind), n: e.amount }) + (e.allIn ? t("allInSuffix") : ""));
        break;
      case "act": {
        const key = { fold: "folds", check: "checks", call: "calls", bet: "bets", raise: "raises" } as const;
        lines.push(t(key[e.action], { name: name(e.seat), n: e.action === "call" ? e.amount : e.to }) + (e.allIn ? t("allInSuffix") : ""));
        break;
      }
      case "street":
        lines.push(`${t(e.street)}: ${cards(e.cards)}`);
        break;
      case "return":
        lines.push(t("returned", { n: e.amount, name: name(e.seat) }));
        break;
      case "rit":
        lines.push(t(e.runs === 2 ? "ranTwice" : "ranOnce"));
        break;
      case "runout":
        lines.push(`${ranTwice ? t("board", { n: e.run + 1 }) : t("runout")}: ${cards(e.cards)}`);
        break;
      case "show":
        lines.push(t("shows", { name: name(e.seat), cards: cards(e.cards) }));
        break;
      case "win":
        wins.push(e.value
          ? t("winsWith", { name: name(e.seat), n: e.amount, hand: handName(e.value, lang) })
          : t("wins", { name: name(e.seat), n: e.amount }));
        break;
    }
  }
  return lines.concat(wins);
}
