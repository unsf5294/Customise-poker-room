// Win chances (equity) for each player. Ported from the Flip Engine page and extended to Omaha.
// Flop/turn: every possible run-out (exact). Preflop: random run-outs (simulated).
// Split pots count as a fraction of a win.
import { type Card, fullDeck, toInt } from "./cards.ts";
import { type Variant, fastScore, isOmaha } from "./evaluate.ts";

export interface EquityJob {
  /** Board cards still to come. */
  need: number;
  /** True when every run-out can be listed in reasonable time. */
  exactPossible: boolean;
  exact(): void;
  simulate(count: number): void;
  readonly runs: number;
  result(): number[];
}

const PAIRS_OF = (n: number) => {
  const out: [number, number][] = [];
  for (let a = 0; a < n; a++) for (let b = a + 1; b < n; b++) out.push([a, b]);
  return out;
};
const BOARD_TRIPLES: [number, number, number][] = [];
for (let a = 0; a < 5; a++) for (let b = a + 1; b < 5; b++) for (let c = b + 1; c < 5; c++) BOARD_TRIPLES.push([a, b, c]);

export function makeEquityJob(variant: Variant, holes: Card[][], known: Card[], random: () => number = Math.random): EquityJob {
  const n = holes.length;
  const holeInts = holes.map(h => h.map(toInt));
  const used = new Set([...holes.flat(), ...known]);
  const pool = fullDeck().filter(c => !used.has(c)).map(toInt);
  const need = 5 - known.length;
  const board = new Int32Array(5);
  known.forEach((c, i) => (board[i] = toInt(c)));
  const seven = new Int32Array(7), five = new Int32Array(5);
  const scores = new Float64Array(n), share = new Float64Array(n);
  const omaha = isOmaha(variant);
  const holePairs = omaha ? PAIRS_OF(holes[0]?.length ?? 4) : [];
  let runs = 0;

  function scorePlayer(i: number): number {
    const h = holeInts[i];
    if (!omaha) {
      seven[0] = h[0]; seven[1] = h[1];
      for (let j = 0; j < 5; j++) seven[2 + j] = board[j];
      return fastScore(seven, 7);
    }
    let best = -1;
    for (const [a, b] of holePairs) {
      five[0] = h[a]; five[1] = h[b];
      for (const [x, y, z] of BOARD_TRIPLES) {
        five[2] = board[x]; five[3] = board[y]; five[4] = board[z];
        const s = fastScore(five, 5);
        if (s > best) best = s;
      }
    }
    return best;
  }

  function scoreBoard() {
    let best = -1, k = 0;
    for (let i = 0; i < n; i++) {
      const s = scorePlayer(i);
      scores[i] = s;
      if (s > best) { best = s; k = 1; } else if (s === best) k++;
    }
    for (let i = 0; i < n; i++) if (scores[i] === best) share[i] += 1 / k;
    runs++;
  }

  return {
    need,
    exactPossible: need <= 2,
    exact() {
      const K = known.length;
      if (need === 0) scoreBoard();
      else if (need === 1) for (const a of pool) { board[K] = a; scoreBoard(); }
      else if (need === 2) {
        for (let a = 0; a < pool.length; a++) for (let b = a + 1; b < pool.length; b++) {
          board[K] = pool[a]; board[K + 1] = pool[b]; scoreBoard();
        }
      } else throw new Error("Too many run-outs to list; use simulate()");
    },
    simulate(count: number) {
      const K = known.length, L = pool.length;
      for (let t = 0; t < count; t++) {
        for (let j = 0; j < need; j++) {
          const x = j + Math.floor(random() * (L - j));
          const tmp = pool[j]; pool[j] = pool[x]; pool[x] = tmp;
          board[K + j] = pool[j];
        }
        scoreBoard();
      }
    },
    get runs() { return runs; },
    result() { return runs ? Array.from(share, v => v / runs) : holes.map(() => 0); },
  };
}
