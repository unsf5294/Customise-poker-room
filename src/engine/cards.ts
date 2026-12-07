// Cards are two-character strings: rank then suit, e.g. "As", "Td", "7c".
export type Card = string;

export const RANKS = "23456789TJQKA";
export const SUITS = "shdc";

export const rankOf = (c: Card): number => RANKS.indexOf(c[0]) + 2; // 2..14
export const suitOf = (c: Card): string => c[1];
/** Packed card for the fast scorer: rank * 4 + suit index. */
export const toInt = (c: Card): number => rankOf(c) * 4 + SUITS.indexOf(c[1]);

export function isCard(c: unknown): c is Card {
  return typeof c === "string" && c.length === 2 && RANKS.includes(c[0]) && SUITS.includes(c[1]);
}

export function fullDeck(): Card[] {
  const deck: Card[] = [];
  for (const s of SUITS) for (const r of RANKS) deck.push(r + s);
  return deck;
}

/** Uniform random integer in [0, n) from the platform's secure RNG (Node and browsers). */
export function secureRandomInt(n: number): number {
  const buf = new Uint32Array(1);
  const limit = Math.floor(0x100000000 / n) * n; // rejection sampling removes modulo bias
  for (;;) {
    globalThis.crypto.getRandomValues(buf);
    if (buf[0] < limit) return buf[0] % n;
  }
}

/** Fisher-Yates shuffle. Returns a new array. */
export function shuffle<T>(items: readonly T[], randomInt: (n: number) => number = secureRandomInt): T[] {
  const a = items.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

export const shuffledDeck = (randomInt?: (n: number) => number) => shuffle(fullDeck(), randomInt);
