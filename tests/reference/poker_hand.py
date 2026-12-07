"""Find the best 5-card poker hand from ANY number of cards (5 or more).

Usage:  python poker_hand.py As Kd Qh Jc 10s 2d 2c 9h ...
Card format: rank (2-9, T or 10, J, Q, K, A) + suit (s h d c)
"""
import sys
from collections import defaultdict

RANKS = "23456789TJQKA"
RANK_VALUE = {r: i + 2 for i, r in enumerate(RANKS)}
RANK_CHAR = {v: r for r, v in RANK_VALUE.items()}
SUIT_SYMBOL = {"s": "♠", "h": "♥", "d": "♦", "c": "♣"}
CATEGORY = ["High Card", "One Pair", "Two Pair", "Three of a Kind", "Straight",
            "Flush", "Full House", "Four of a Kind", "Straight Flush"]


def parse_card(text):
    text = text.strip()
    rank, suit = text[:-1].upper(), text[-1].lower()
    if rank == "10":
        rank = "T"
    if rank not in RANK_VALUE or suit not in SUIT_SYMBOL:
        raise ValueError(f"Bad card: {text!r}")
    return (RANK_VALUE[rank], suit)


def show(card):
    rank, suit = card
    return ("10" if rank == 10 else RANK_CHAR[rank]) + SUIT_SYMBOL[suit]


def _straight_high(ranks):
    """Highest straight top-card in a set of ranks (Ace can be low), or None."""
    ranks = set(ranks)
    if 14 in ranks:
        ranks.add(1)
    for hi in range(14, 4, -1):
        if all(hi - i in ranks for i in range(5)):
            return hi
    return None


def _straight_ranks(hi):
    return [14 if r == 1 else r for r in range(hi, hi - 5, -1)]


def best_hand(cards):
    """Return (score, five_cards). Higher score = better hand; scores compare directly."""
    if len(cards) < 5:
        raise ValueError("Need at least 5 cards")
    if len(set(cards)) != len(cards):
        raise ValueError("Duplicate card")

    by_rank, by_suit = defaultdict(list), defaultdict(list)
    for c in cards:
        by_rank[c[0]].append(c)
        by_suit[c[1]].append(c)
    ranks_desc = sorted(by_rank, reverse=True)
    sorted_cards = sorted(cards, key=lambda c: -c[0])

    def kickers(exclude, n):
        out = [c for c in sorted_cards if c[0] not in exclude]
        return out[:n]

    def vals(cs):
        return tuple(c[0] for c in cs)

    # Straight flush
    best_sf = None
    for suit, cs in by_suit.items():
        if len(cs) >= 5:
            hi = _straight_high(c[0] for c in cs)
            if hi and (best_sf is None or hi > best_sf[0]):
                best_sf = (hi, suit)
    if best_sf:
        hi, suit = best_sf
        return (8, (hi,)), [(r, suit) for r in _straight_ranks(hi)]

    quads = [r for r in ranks_desc if len(by_rank[r]) >= 4]
    trips = [r for r in ranks_desc if len(by_rank[r]) >= 3]
    pairs = [r for r in ranks_desc if len(by_rank[r]) >= 2]  # includes trips/quads

    # Four of a kind
    if quads:
        q = quads[0]
        k = kickers({q}, 1)
        return (7, (q, k[0][0])), by_rank[q][:4] + k

    # Full house (pair part may come from a second set of trips)
    if trips:
        t = trips[0]
        others = [p for p in pairs if p != t]
        if others:
            p = others[0]
            return (6, (t, p)), by_rank[t][:3] + by_rank[p][:2]

    # Flush (with lots of cards there can be several flushes: take the best)
    flushes = []
    for cs in by_suit.values():
        if len(cs) >= 5:
            top = sorted(cs, key=lambda c: -c[0])[:5]
            flushes.append((vals(top), top))
    if flushes:
        key, top = max(flushes)
        return (5, key), top

    # Straight
    hi = _straight_high(by_rank)
    if hi:
        return (4, (hi,)), [by_rank[r][0] for r in _straight_ranks(hi)]

    if trips:
        t = trips[0]
        k = kickers({t}, 2)
        return (3, (t,) + vals(k)), by_rank[t][:3] + k

    if len(pairs) >= 2:
        p1, p2 = pairs[:2]
        k = kickers({p1, p2}, 1)
        return (2, (p1, p2) + vals(k)), by_rank[p1][:2] + by_rank[p2][:2] + k

    if pairs:
        p = pairs[0]
        k = kickers({p}, 3)
        return (1, (p,) + vals(k)), by_rank[p][:2] + k

    top = sorted_cards[:5]
    return (0, vals(top)), top


def describe(score):
    return CATEGORY[score[0]]


if __name__ == "__main__":
    args = sys.argv[1:] or "As Kd Qh Jc 10s 2d 2c 9h 9s 9d 4c 7h".split()
    cards = [parse_card(a) for a in args]
    score, five = best_hand(cards)
    print(f"{len(cards)} cards: {' '.join(show(c) for c in cards)}")
    print(f"Best hand: {describe(score)}  ->  {' '.join(show(c) for c in five)}")
