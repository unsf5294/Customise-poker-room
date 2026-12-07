// Hand names in English and Simplified Chinese, e.g. "Pair of 8s" / "一对 8".
import { Cat } from "./evaluate.ts";
import { type Card, rankOf } from "./cards.ts";

export type Lang = "en" | "zh";

const FACE: Record<number, string> = { 14: "Ace", 13: "King", 12: "Queen", 11: "Jack" };
const SHORT: Record<number, string> = { 14: "A", 13: "K", 12: "Q", 11: "J" };

export const rankShort = (r: number) => SHORT[r] ?? String(r);
const single = (r: number) => FACE[r] ?? String(r);
const plural = (r: number) => (FACE[r] ? FACE[r] + "s" : r + "s");

export function handName(h: { cat: number; ranks: number[] }, lang: Lang = "en"): string {
  const [a, b] = h.ranks;
  if (lang === "zh") {
    const z = rankShort;
    switch (h.cat) {
      case Cat.StraightFlush: return a === 14 ? "皇家同花顺" : `${z(a)} 高同花顺`;
      case Cat.Quads: return `四条 ${z(a)}`;
      case Cat.FullHouse: return `葫芦 ${z(a)} 带 ${z(b)}`;
      case Cat.Flush: return `${z(a)} 高同花`;
      case Cat.Straight: return `${z(a)} 高顺子`;
      case Cat.Trips: return `三条 ${z(a)}`;
      case Cat.TwoPair: return `两对 ${z(a)} 和 ${z(b)}`;
      case Cat.Pair: return `一对 ${z(a)}`;
      default: return `高牌 ${z(a)}`;
    }
  }
  switch (h.cat) {
    case Cat.StraightFlush: return a === 14 ? "Royal Flush" : `${single(a)} high straight flush`;
    case Cat.Quads: return `Quad ${plural(a)}`;
    case Cat.FullHouse: return `${plural(a)} full of ${plural(b)}`;
    case Cat.Flush: return `${single(a)} high flush`;
    case Cat.Straight: return `${single(a)} high straight`;
    case Cat.Trips: return `Trips ${plural(a)}`;
    case Cat.TwoPair: return `Two pair, ${plural(a)} and ${plural(b)}`;
    case Cat.Pair: return `Pair of ${plural(a)}`;
    default: return `${single(a)} high`;
  }
}

/** Two-card Hold'em starting hand, e.g. "Pocket 8s", "A-K suited". */
export function preflopName(hole: Card[], lang: Lang = "en"): string {
  if (hole.length !== 2) return "";
  const [x, y] = hole;
  const rx = rankOf(x), ry = rankOf(y);
  const suited = x[1] === y[1];
  if (rx === ry) return lang === "zh" ? `口袋对 ${rankShort(rx)}` : `Pocket ${plural(rx)}`;
  const [hi, lo] = rx > ry ? [rx, ry] : [ry, rx];
  if (lang === "zh") return `${rankShort(hi)}${rankShort(lo)} ${suited ? "同花" : "杂色"}`;
  return `${rankShort(hi)}-${rankShort(lo)} ${suited ? "suited" : "offsuit"}`;
}
