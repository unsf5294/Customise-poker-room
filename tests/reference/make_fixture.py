"""Writes tests/fixtures/hands.json: random 5-7 card hands scored by the independent
Python evaluator (poker_hand.py). The TypeScript evaluator is checked against it."""
import json, os, random, sys
sys.path.insert(0, os.path.dirname(__file__))
from poker_hand import best_hand

RANK_CHARS = "23456789TJQKA"
deck = [(r, s) for r in range(2, 15) for s in "shdc"]
random.seed(2026)
out = []
for _ in range(5000):
    cards = random.sample(deck, random.choice([5, 6, 7, 7, 7]))
    score, _ = best_hand(cards)
    out.append({"cards": [RANK_CHARS[r - 2] + s for r, s in cards], "cat": score[0], "ranks": list(score[1])})
path = os.path.join(os.path.dirname(__file__), "..", "fixtures", "hands.json")
with open(path, "w") as f:
    json.dump(out, f)
print(len(out), "hands written")
