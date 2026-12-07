import { describe, expect, it } from "vitest";
import { isSevenDeuce, newStandUp, sevenDeuceBounty, standUpAfterHand } from "../src/engine/extras.ts";
import { makeEquityJob } from "../src/engine/equity.ts";

describe("7-2 bounty", () => {
  it("recognises 7-2 and collects from everyone else dealt in", () => {
    expect(isSevenDeuce(["7h", "2c"])).toBe(true);
    expect(isSevenDeuce(["2s", "7s"])).toBe(true);
    expect(isSevenDeuce(["7h", "3c"])).toBe(false);
    const t = sevenDeuceBounty("a", [{ id: "a", stack: 50 }, { id: "b", stack: 100 }, { id: "c", stack: 3 }], 5);
    expect(t).toEqual([
      { from: "b", to: "a", amount: 5, reason: "sevenDeuce" },
      { from: "c", to: "a", amount: 3, reason: "sevenDeuce" },
    ]);
  });
});

describe("stand up game", () => {
  it("the last player standing pays everyone, then all stand again", () => {
    let s = newStandUp(["a", "b", "c", "d"]);
    let r = standUpAfterHand(s, ["a"], {}, 10);
    expect(r.state.standing).toEqual(["b", "c", "d"]);
    r = standUpAfterHand(r.state, ["c", "b"], { d: 100 }, 10);
    expect(r.loser).toBe("d");
    expect(r.reset).toBe(true);
    expect(r.transfers).toEqual(["a", "b", "c"].map(to => ({ from: "d", to, amount: 10, reason: "standUp" })));
    expect(r.state.standing).toEqual(["a", "b", "c", "d"]);
  });

  it("caps the payment at what the loser has", () => {
    const s = { participants: ["a", "b", "c"], standing: ["b", "c"] };
    const r = standUpAfterHand(s, ["b"], { c: 15 }, 10);
    expect(r.transfers.map(t => t.amount)).toEqual([10, 5]);
  });

  it("if the last two standing split a pot, nobody pays and a new round starts", () => {
    const s = { participants: ["a", "b", "c"], standing: ["b", "c"] };
    const r = standUpAfterHand(s, ["b", "c"], {}, 10);
    expect(r.loser).toBeNull();
    expect(r.transfers).toEqual([]);
    expect(r.state.standing).toEqual(["a", "b", "c"]);
  });
});

describe("equity", () => {
  it("AsAh vs KdKc preflop is about 81.3% (exact value from all 1.7M boards)", () => {
    const job = makeEquityJob("NLH", [["As", "Ah"], ["Kd", "Kc"]], []);
    job.simulate(100000);
    const [aa, kk] = job.result();
    expect(aa).toBeGreaterThan(0.80);
    expect(aa).toBeLessThan(0.825);
    expect(aa + kk).toBeCloseTo(1, 9);
  });

  it("exact on the turn: a made flush vs a set with one card to come", () => {
    const job = makeEquityJob("NLH", [["Ah", "Kh"], ["9c", "9d"]], ["2h", "7h", "9s", "Qh"]);
    job.exact();
    expect(job.runs).toBe(44);
    // Set of 9s wins only by pairing the board: 7 + 3 + 3 + 3 = 10 river cards (minus none) -> 10/44
    const [flush, set] = job.result();
    expect(set).toBeCloseTo(10 / 44, 9);
    expect(flush).toBeCloseTo(34 / 44, 9);
  });

  it("works for Omaha", () => {
    const job = makeEquityJob("PLO4", [["As", "Ad", "Ks", "Kd"], ["7c", "8c", "9h", "Th"]], ["2s", "3d", "Jc"]);
    job.exact();
    const r = job.result();
    expect(r[0] + r[1]).toBeCloseTo(1, 9);
    expect(r[0]).toBeGreaterThan(0.3);
  });
});
