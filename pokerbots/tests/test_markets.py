import random
import sqlite3
from types import SimpleNamespace

import pytest

from pokerbots.engine.table import Hand, Player
from pokerbots.engine.variants import VARIANTS
from server.db import DB
from server.markets import contested_pot, settle_closed_rounds, trade


def test_contested_pot_excludes_uncalled_shove():
    hand = Hand("test", VARIANTS["nlhe"], [Player("a", "A", 10000), Player("b", "B", 10000)],
                0, 50, 100, random.Random(1))
    request = hand.request()
    hand.act(request.idx, {"action": "all_in"})
    request = hand.request()
    hand.act(request.idx, {"action": "fold"})
    assert contested_pot(hand.result) == 200


def test_failed_settlement_rolls_back_before_retry(tmp_path):
    db = DB(tmp_path / "market.db")
    db.execute_now("INSERT INTO markets (phase_key, table_no, last_pot, threshold) VALUES ('play', 1, 2000, 2000)")
    clock = SimpleNamespace(phase=SimpleNamespace(key="play"), status="running",
                            remaining=lambda: 600, duration=lambda: 1320)
    trade(db, clock, 1, {"market_id": 1, "action": "mint"})
    trade(db, clock, 1, {"market_id": 1, "action": "sell", "side": "yes", "price": 40})
    db.execute_now("""
        CREATE TRIGGER fail_once BEFORE UPDATE OF payout_yes ON markets
        BEGIN SELECT RAISE(ABORT, 'test failure'); END
    """)
    clock.status = "finished"
    with pytest.raises(sqlite3.IntegrityError):
        settle_closed_rounds(db, clock, False)
    db.flush()
    assert db.one("SELECT credits FROM market_wallets")[0] == 900
    assert db.one("SELECT status FROM market_offers")[0] == "open"
    db.execute_now("DROP TRIGGER fail_once")
    settle_closed_rounds(db, clock, False)
    settle_closed_rounds(db, clock, False)
    assert db.one("SELECT credits FROM market_wallets")[0] == 1000
    assert db.one("SELECT payout_yes FROM markets")[0] == 100
