import { describe, expect, it } from "vitest";
import fixture from "./fixtures/hands.json";
import { bestHoldem, bestOmaha, Cat } from "../src/engine/evaluate.ts";
import { handName, preflopName } from "../src/engine/names.ts";
import { fullDeck, shuffle } from "../src/engine/cards.ts";

const h = (s: string) => s.split(" ");

describe("evaluator", () => {
  it("matches the independent Python evaluator on 5,000 random hands", () => {
    let mismatches = 0;
    for (const f of fixture as { cards: string[]; cat: number; ranks: number[] }[]) {
      const v = bestHoldem(f.cards);
      if (v.cat !== f.cat || v.ranks.join() !== f.ranks.join()) mismatches++;
    }
    expect(mismatches).toBe(0);
  });

  it("returns the five cards that make the hand", () => {
    const v = bestHoldem(h("Ah Kh Qh Jh Th 2c 3d"));
    expect(new Set(v.five)).toEqual(new Set(h("Ah Kh Qh Jh Th")));
    expect(handName(v)).toBe("Royal Flush");
  });

  it("names hands in English and Chinese", () => {
    const cases: [string, string, string][] = [
      ["8s 8h 2c 5d Kh", "Pair of 8s", "一对 8"],
      ["8s 8h Tc Td Kh", "Two pair, 10s and 8s", "两对 10 和 8"],
      ["Ts Th Tc 4d 2h", "Trips 10s", "三条 10"],
      ["Js Jh Jc Qd Qh", "Jacks full of Queens", "葫芦 J 带 Q"],
      ["Qs Jh Tc 9d 8h", "Queen high straight", "Q 高顺子"],
      ["Ks Qs Js Ts 9s", "King high straight flush", "K 高同花顺"],
      ["Ac 2d 3h 4s 5c", "5 high straight", "5 高顺子"],
      ["9s 9h 9c 9d 2h", "Quad 9s", "四条 9"],
      ["As Ts 7s 4s 2s", "Ace high flush", "A 高同花"],
      ["As Qd 9c 6h 3s", "Ace high", "高牌 A"],
    ];
    for (const [cards, en, zh] of cases) {
      const v = bestHoldem(h(cards));
      expect(handName(v, "en")).toBe(en);
      expect(handName(v, "zh")).toBe(zh);
    }
    expect(preflopName(h("8s 8h"))).toBe("Pocket 8s");
    expect(preflopName(h("Kd Ad"))).toBe("A-K suited");
    expect(preflopName(h("Kd Ad"), "zh")).toBe("AK 同花");
  });
});

describe("Omaha", () => {
  it("must use exactly two hole cards: one heart in hand plus four on board is no flush", () => {
    const v = bestOmaha(h("Ah Kc Qd Js"), h("2h 5h 8h 9h Tc"));
    expect(v.cat).not.toBe(Cat.Flush);
  });

  it("must use exactly three board cards: four aces on board is not quads for a hand without an ace", () => {
    const v = bestOmaha(h("Kc Kd 2s 3s"), h("Ac Ad Ah As 7c"));
    expect(v.cat).toBe(Cat.FullHouse); // A A A with K K
  });

  it("agrees with a brute-force check of all 60 combinations", () => {
    for (let t = 0; t < 500; t++) {
      const d = shuffle(fullDeck());
      const hole = d.slice(0, 4), board = d.slice(4, 9);
      let best = -1;
      for (let a = 0; a < 4; a++) for (let b = a + 1; b < 4; b++)
        for (let x = 0; x < 5; x++) for (let y = x + 1; y < 5; y++) for (let z = y + 1; z < 5; z++)
          best = Math.max(best, bestHoldem([hole[a], hole[b], board[x], board[y], board[z]]).score);
      expect(bestOmaha(hole, board).score).toBe(best);
    }
  });
});
