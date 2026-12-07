// Side-game rules that move chips between players after a hand.
import { type Card, rankOf } from "./cards.ts";

export interface Transfer { from: string; to: string; amount: number; reason: "sevenDeuce" | "standUp" }

/** True for any 7 and 2 (suited or not) as a two-card hand. */
export function isSevenDeuce(hole: Card[]): boolean {
  if (hole.length !== 2) return false;
  const r = hole.map(rankOf).sort((a, b) => a - b);
  return r[0] === 2 && r[1] === 7;
}

/** 7-2 bounty: every other player dealt in pays the winner `amount` (or whatever they have left). */
export function sevenDeuceBounty(winnerId: string, others: { id: string; stack: number }[], amount: number): Transfer[] {
  return others
    .filter(o => o.id !== winnerId)
    .map(o => ({ from: o.id, to: winnerId, amount: Math.min(amount, o.stack), reason: "sevenDeuce" as const }))
    .filter(t => t.amount > 0);
}

/**
 * Stand up game. Everyone starts standing. Winning a pot (or a share of one) sits you down.
 * When exactly one player is left standing, they pay `amount` to every other participant,
 * then everyone stands up again for the next round.
 */
export interface StandUpState {
  participants: string[];
  standing: string[];
}

export const newStandUp = (ids: string[]): StandUpState => ({ participants: [...ids], standing: [...ids] });

export function standUpAddPlayer(s: StandUpState, id: string): StandUpState {
  if (s.participants.includes(id)) return s;
  return { participants: [...s.participants, id], standing: [...s.standing, id] };
}

export function standUpRemovePlayer(s: StandUpState, id: string): StandUpState {
  return { participants: s.participants.filter(x => x !== id), standing: s.standing.filter(x => x !== id) };
}

export interface StandUpOutcome {
  state: StandUpState;
  sat: string[];
  loser: string | null;
  transfers: Transfer[];
  /** True when a round finished and everyone stood up again. */
  reset: boolean;
}

export function standUpAfterHand(
  s: StandUpState, potWinners: string[], stacks: Record<string, number>, amount: number,
): StandUpOutcome {
  const sat = s.standing.filter(id => potWinners.includes(id));
  const standing = s.standing.filter(id => !potWinners.includes(id));
  if (s.participants.length >= 2 && standing.length === 1) {
    const loser = standing[0];
    let left = stacks[loser] ?? 0;
    const transfers: Transfer[] = [];
    for (const id of s.participants) {
      if (id === loser) continue;
      const pay = Math.min(amount, left);
      if (pay <= 0) break;
      left -= pay;
      transfers.push({ from: loser, to: id, amount: pay, reason: "standUp" });
    }
    return { state: { participants: s.participants, standing: [...s.participants] }, sat, loser, transfers, reset: true };
  }
  if (standing.length === 0 && s.participants.length > 0) {
    // The last standers all won at once (a split pot): nobody pays, start a new round.
    return { state: { participants: s.participants, standing: [...s.participants] }, sat, loser: null, transfers: [], reset: true };
  }
  return { state: { participants: s.participants, standing }, sat, loser: null, transfers: [], reset: false };
}
