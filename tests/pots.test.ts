import { describe, expect, it } from "vitest";
import { buildPots, clockwiseFrom, splitPot } from "../src/engine/pots.ts";

describe("pots", () => {
  it("builds main and side pots from different all-in sizes", () => {
    const pots = buildPots([
      { seat: 1, amount: 50, folded: false },
      { seat: 2, amount: 100, folded: false },
      { seat: 3, amount: 100, folded: false },
      { seat: 4, amount: 30, folded: true },
    ]);
    expect(pots).toEqual([
      { amount: 50 * 3 + 30, eligible: [1, 2, 3] },
      { amount: 100, eligible: [2, 3] },
    ]);
  });

  it("handles four all-ins of different sizes", () => {
    const pots = buildPots([
      { seat: 0, amount: 10, folded: false },
      { seat: 1, amount: 20, folded: false },
      { seat: 2, amount: 35, folded: false },
      { seat: 3, amount: 35, folded: false },
    ]);
    expect(pots.map(p => p.amount)).toEqual([40, 30, 30]);
    expect(pots.map(p => p.eligible)).toEqual([[0, 1, 2, 3], [1, 2, 3], [2, 3]]);
    expect(pots.reduce((s, p) => s + p.amount, 0)).toBe(100);
  });

  it("gives odd chips to the first winners left of the button", () => {
    const order = clockwiseFrom([0, 2, 5, 7], 5); // button on 5: order 7, 0, 2, 5
    expect(order).toEqual([7, 0, 2, 5]);
    const split = splitPot(11, [2, 7], order);
    expect(split.get(7)).toBe(6);
    expect(split.get(2)).toBe(5);
  });
});
