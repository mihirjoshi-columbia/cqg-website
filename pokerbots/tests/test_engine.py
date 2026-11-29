import random
from itertools import combinations

import pytest

from pokerbots.cards import fmt, full_deck, parse, parse_many
from pokerbots.engine.table import Hand, Player
from pokerbots.engine.variants import VARIANTS
from pokerbots.evaluator import (
    FLUSH, FULL_HOUSE, STRAIGHT, category, evaluate, evaluate_omaha,
)


def v(cards, short=False):
    return evaluate(parse_many(cards.split()), short)


# ------------------------------------------------------------------ evaluator
def test_category_order():
    hands = [
        "2c 7d 9h Js Kc",        # high
        "2c 2d 9h Js Kc",        # pair
        "2c 2d 9h 9s Kc",        # two pair
        "2c 2d 2h Js Kc",        # trips
        "As 2d 3h 4s 5c",        # wheel
        "6s 7d 8h 9s Tc",        # straight
        "2h 7h 9h Jh Kh",        # flush
        "2c 2d 2h Ks Kc",        # full house
        "2c 2d 2h 2s Kc",        # quads
        "As 2s 3s 4s 5s",        # steel wheel
        "Ts Js Qs Ks As",        # royal
    ]
    vals = [v(h) for h in hands]
    assert vals == sorted(vals)
    assert len(set(vals)) == len(vals)


def test_kickers():
    assert v("Ac Ad Kh 7s 2c") > v("Ac Ad Qh Js Tc")
    assert v("Kc Kd 5h 5s Ac") > v("Kc Kd 5h 5s Qc")
    assert v("Ac 2d 3h 4s 5c") < v("2c 3d 4h 5s 6c")


def test_seven_card_matches_best_five():
    rng = random.Random(1)
    deck = full_deck()
    for _ in range(3000):
        cards = rng.sample(deck, rng.choice([5, 6, 7, 8]))
        best = max(evaluate(list(c)) for c in combinations(cards, 5))
        assert evaluate(cards) == best


def test_short_deck_seven_card_matches_best_five():
    rng = random.Random(2)
    deck = full_deck(short=True)
    for _ in range(2000):
        cards = rng.sample(deck, 7)
        best = max(evaluate(list(c), True) for c in combinations(cards, 5))
        assert evaluate(cards, True) == best


def test_short_deck_rules():
    flush = v("6h 8h 9h Jh Kh", True)
    boat = v("6c 6d 6h Ks Kc", True)
    assert flush > boat
    assert category(flush, True) == FLUSH and category(boat, True) == FULL_HOUSE
    low = v("As 6d 7h 8s 9c", True)
    assert category(low, True) == STRAIGHT
    assert low < v("6s 7d 8h 9s Tc", True)


def test_omaha_must_use_two():
    hole = parse_many("As Ks Qd Jd".split())
    board = parse_many("2s 7s 9s 3c 4h".split())
    # Ace-high flush using exactly As Ks + three spades on board
    assert category(evaluate_omaha(hole, board)) == FLUSH
    hole2 = parse_many("As Qd Jd Tc".split())   # only one spade: no flush
    assert category(evaluate_omaha(hole2, board)) != FLUSH


# ---------------------------------------------------------------------- table
def mk(stacks, variant="nlhe", button=0, seed=0, deck=None):
    players = [Player(f"t{i}", f"T{i}", s) for i, s in enumerate(stacks)]
    return Hand("h", VARIANTS[variant], players, button, 50, 100, random.Random(seed), deck)


def run_random(hand, rng):
    while (req := hand.request()) is not None:
        if req.kind == "discard":
            p = hand.players[req.idx]
            hand.act(req.idx, {"discard": fmt(rng.choice(p.hole))})
            continue
        choice = rng.choice(req.legal + ["junk"])
        if choice == "raise":
            amt = rng.randint(req.min_raise_to - 50, req.max_raise_to + 50)
            hand.act(req.idx, {"action": "raise", "amount": amt})
        else:
            hand.act(req.idx, {"action": choice})
    return hand.result


@pytest.mark.parametrize("variant", list(VARIANTS))
def test_chip_conservation_fuzz(variant):
    rng = random.Random(variant)
    for k in range(400):
        n = rng.randint(2, 6)
        stacks = [rng.choice([30, 100, 250, 1000, 10000]) for _ in range(n)]
        hand = mk(stacks, variant, button=rng.randrange(n), seed=k)
        res = run_random(hand, rng)
        assert sum(p.stack for p in hand.players) == sum(stacks)
        assert sum(p["delta"] for p in res["players"]) == 0
        assert all(p.stack >= 0 for p in hand.players)
        for p in hand.players:
            if p.folded:
                continue
            assert len(p.hole) == (2 if VARIANTS[variant].discard_after_flop and len(hand.board) >= 3
                                   else VARIANTS[variant].hole_cards)


def test_fold_to_big_blind():
    hand = mk([1000, 1000, 1000], button=0)
    # button acts first preflop with 3 players
    assert hand.request().idx == 0
    hand.act(0, {"action": "fold"})
    hand.act(1, {"action": "fold"})
    assert hand.over
    assert [p.stack for p in hand.players] == [1000, 950, 1050]


def test_heads_up_blinds_and_order():
    hand = mk([1000, 1000], button=0)
    assert hand.players[0].bet == 50 and hand.players[1].bet == 100
    req = hand.request()
    assert req.idx == 0 and req.to_call == 50
    hand.act(0, {"action": "call"})
    req = hand.request()
    assert req.idx == 1 and "check" in req.legal  # big blind option
    hand.act(1, {"action": "check"})
    assert hand.street == "flop"
    assert hand.request().idx == 1  # non-button acts first postflop


def test_side_pots():
    # seat 0 all-in 100 short, seats 1 and 2 deep; rigged deck so seat 0 wins
    deck_top = parse_many("As Ad Kc Kd 2c 7d   2h 3s 9c   Td   Jh".split())
    # deal order: hole cards dealt from the end, starting left of button.
    # Build the deck so pops produce: seat1, seat2, seat0, seat1, seat2, seat0, flop..., turn, river
    hole = {0: ["As", "Ad"], 1: ["Kc", "Kd"], 2: ["2c", "7d"]}
    order = []
    for _ in range(2):
        for s in (1, 2, 0):
            order.append(hole[s].pop(0))
    order += ["2h", "3s", "9c", "Td", "Jh"]
    rest = [c for c in full_deck() if c not in parse_many(order)]
    deck = rest + list(reversed(parse_many(order)))
    del deck_top
    hand = mk([100, 1000, 1000], button=0, deck=deck)
    # seat 0 (button) shoves 100, seat1 (SB) raises to 400, seat2 calls 400
    hand.act(0, {"action": "raise", "amount": 100})   # coerced: 100 isn't a raise -> clamp
    while (req := hand.request()) is not None:
        if req.idx == 1 and "raise" in req.legal and hand.street == "preflop":
            hand.act(1, {"action": "raise", "amount": 400})
        elif "call" in req.legal:
            hand.act(req.idx, {"action": "call"})
        else:
            hand.act(req.idx, {"action": "check"})
    res = hand.result
    assert sum(p.stack for p in hand.players) == 2100
    main = res["pots"][0]
    assert main["amount"] == 300 and main["winners"] == [0]
    side = res["pots"][1]
    assert side["winners"] == [1]
    assert hand.players[0].stack == 300


def test_pot_limit_max():
    hand = mk([10000] * 3, "plo", button=0)
    req = hand.request()  # button/UTG preflop: pot 150, call 100 -> raise to 350
    assert req.max_raise_to == 350
    hand.act(0, {"action": "raise", "amount": 99999})
    assert hand.players[0].bet == 350


def test_min_raise_and_clamp():
    hand = mk([10000] * 3, button=0)
    req = hand.request()
    assert req.min_raise_to == 200
    hand.act(0, {"action": "raise", "amount": 500})
    req = hand.request()
    assert req.min_raise_to == 900  # 500 + last increment 400


def test_incomplete_all_in_does_not_reopen():
    hand = mk([10000, 10000, 10000, 650], button=0)
    # seats: 0 button, 1 SB, 2 BB, 3 UTG
    hand.act(3, {"action": "call"})           # UTG calls 100
    hand.act(0, {"action": "raise", "amount": 500})
    hand.act(1, {"action": "fold"})
    hand.act(2, {"action": "fold"})
    req = hand.request()
    assert req.idx == 3
    hand.act(3, {"action": "raise", "amount": 650})   # all-in, +150 < 400 min inc
    req = hand.request()
    assert req.idx == 0 and "raise" not in req.legal


def test_red_river_extra_street():
    order = ["As", "Kd", "Qc", "Jc", "2h", "3h", "9c", "Td", "4h", "8s"]  # river 4h is red
    rest = [c for c in full_deck() if c not in parse_many(order)]
    hand = mk([1000, 1000], "red_river", button=0, deck=rest + list(reversed(parse_many(order))))
    while (req := hand.request()) is not None:
        hand.act(req.idx, {"action": "check" if "check" in req.legal else "call"})
    assert len(hand.board) == 6
    assert "river2" in {h["street"] for h in hand.history}


def test_crazy_pineapple_discard():
    hand = mk([1000, 1000, 1000], "crazy_pineapple", button=0)
    assert all(len(p.hole) == 3 for p in hand.players)
    seen_discard = False
    while (req := hand.request()) is not None:
        if req.kind == "discard":
            seen_discard = True
            card = hand.players[req.idx].hole[0]
            hand.act(req.idx, {"discard": fmt(card)})
            assert len(hand.players[req.idx].hole) == 2
        else:
            hand.act(req.idx, {"action": "check" if "check" in req.legal else "call"})
    assert seen_discard
    assert all(len(p.hole) == 2 for p in hand.players)


def test_invalid_actions_never_crash():
    hand = mk([1000, 1000, 1000], button=1)
    junk = [None, {}, {"action": 5}, {"action": "raise", "amount": "lots"},
            {"action": "raise", "amount": 10**12}, "fold", {"discard": "Zz"}]
    i = 0
    while (req := hand.request()) is not None:
        hand.act(req.idx, junk[i % len(junk)])
        i += 1
    assert sum(p.stack for p in hand.players) == 3000


def test_view_hides_other_hole_cards():
    hand = mk([1000, 1000, 1000])
    view = hand.view(1)
    assert view["hole"] == [fmt(c) for c in hand.players[1].hole]
    assert all("hole" not in p for p in view["players"])
    assert parse(view["hole"][0]) in hand.players[1].hole
