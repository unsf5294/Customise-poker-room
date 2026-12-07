// Runs win-chance calculations off the main thread so the table stays smooth.
import type { Card } from "../engine/cards.ts";
import { makeEquityJob } from "../engine/equity.ts";
import type { Variant } from "../engine/evaluate.ts";

export interface EquityRequest { id: number; variant: Variant; holes: Card[][]; board: Card[] }
export interface EquityReply { id: number; equity: number[]; exact: boolean; done: boolean }

self.onmessage = (e: MessageEvent<EquityRequest>) => {
  const { id, variant, holes, board } = e.data;
  const job = makeEquityJob(variant, holes, board);
  const post = (done: boolean, exact: boolean) =>
    (self as unknown as Worker).postMessage({ id, equity: job.result(), exact, done } satisfies EquityReply);
  if (job.exactPossible) {
    job.exact();
    post(true, true);
    return;
  }
  // Preflop: simulate in rounds and send a refined answer after each one.
  const perRound = variant === "NLH" ? 4000 : 800;
  const rounds = 5;
  for (let r = 1; r <= rounds; r++) {
    job.simulate(perRound);
    post(r === rounds, false);
  }
};
