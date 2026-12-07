// Host only: live win chances for every player still in the hand.
import { useEffect, useRef, useState } from "react";
import type { TableView } from "../shared/protocol.ts";
import type { EquityReply, EquityRequest } from "./equityWorker.ts";

export interface Equity {
  /** Seat -> chance of winning (0..1), split pots counted as part wins. */
  bySeat: Record<number, number>;
  exact: boolean;
  done: boolean;
}

export function useEquity(view: TableView | null): Equity | null {
  const [eq, setEq] = useState<Equity | null>(null);
  const worker = useRef<Worker | null>(null);
  const busy = useRef(false);
  const lastKey = useRef("");
  const reqId = useRef(0);

  const h = view?.hand;
  const live = view?.isAdmin && h && h.phase !== "complete"
    ? view.seats.filter(s => s && s.inHand && !s.folded && s.cards?.every(c => c)) : [];
  const key = h && live.length >= 2 ? `${h.number}|${h.board.join("")}|${live.map(s => s!.seat).join(",")}` : "";

  useEffect(() => {
    if (key === lastKey.current) return;
    lastKey.current = key;
    if (!key || !view || !h) { setEq(null); return; }
    // A calculation for an older street is still running: start over with a fresh worker.
    if (busy.current) { worker.current?.terminate(); worker.current = null; }
    if (!worker.current) {
      worker.current = new Worker(new URL("./equityWorker.ts", import.meta.url), { type: "module" });
    }
    const id = ++reqId.current;
    const seats = live.map(s => s!.seat);
    busy.current = true;
    setEq(null);
    worker.current.onmessage = (e: MessageEvent<EquityReply>) => {
      if (e.data.id !== reqId.current) return;
      if (e.data.done) busy.current = false;
      setEq({ bySeat: Object.fromEntries(seats.map((s, i) => [s, e.data.equity[i]])), exact: e.data.exact, done: e.data.done });
    };
    const msg: EquityRequest = { id, variant: h.stakes.variant, holes: live.map(s => s!.cards as string[]), board: h.board };
    worker.current.postMessage(msg);
  });

  useEffect(() => () => worker.current?.terminate(), []);
  return key ? eq : null;
}
