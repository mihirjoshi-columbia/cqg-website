import time
from pathlib import Path

import pytest

from server.db import DB
from server.phases import Clock, load_schedule
from server.stats import TeamStats

ROOT = Path(__file__).resolve().parents[1]


@pytest.mark.parametrize("name", ["two_day.yaml", "case_2h.yaml", "rehearsal.yaml"])
def test_schedules_load(name):
    event, phases = load_schedule(ROOT / "schedules" / name)
    assert phases[0].type == "setup" and phases[-1].type == "done"
    assert any(p.type == "play" for p in phases)


def test_two_day_shape():
    _, phases = load_schedule(ROOT / "schedules" / "two_day.yaml")
    keys = [p.key for p in phases]
    assert keys[keys.index("d1_break") + 1:] == ["d2_adjust", "d2_play", "f_table", "done"]
    adjust, play, final = phases[-4:-1]
    assert [adjust.minutes, play.minutes, final.minutes] == [15, 40, 20]
    assert adjust.uploads_unlimited and adjust.auto_next and play.auto_next
    assert play.uploads_unlimited
    assert final.uploads_open and final.uploads_unlimited
    assert final.seats == 6 and final.settings["max_rebuys"] == 0 and final.variants == play.variants


def test_clock_persists_and_pauses(tmp_path):
    db = DB(tmp_path / "x.db")
    _, phases = load_schedule(ROOT / "schedules" / "case_2h.yaml")
    c = Clock(db, phases)
    assert c.phase.key == "setup" and c.status == "pending"
    c.advance()
    c.start()
    time.sleep(0.05)
    c.pause()
    e = c.elapsed()
    time.sleep(0.05)
    assert c.elapsed() == e
    c2 = Clock(db, phases)  # restart
    assert c2.phase.key == "play" and c2.status == "paused" and abs(c2.elapsed() - e) < 1e-6
    c2.extend(-200)
    c2.resume()
    assert c2.tick() is True and c2.status == "finished"


def test_stats_record():
    s = TeamStats()
    result = {
        "variant": "nlhe", "showdown": True,
        "players": [{"team_id": "a", "delta": 300, "won": 500, "folded": False},
                    {"team_id": "b", "delta": -300, "won": 0, "folded": False}],
        "history": [
            {"street": "preflop", "team_id": "a", "action": "small_blind", "amount": 50},
            {"street": "preflop", "team_id": "a", "action": "raise", "amount": 300},
            {"street": "flop", "team_id": "a", "action": "check", "amount": 0, "source": "timeout"},
        ],
    }
    s.record("a", result)
    d = s.summary()
    assert d["hands"] == 1 and d["vpip"] == 1 and d["pfr"] == 1 and d["timeouts"] == 1
    assert d["showdown_wins"] == 1 and d["by_variant"]["nlhe"]["pnl"] == 300


def test_clock_resumes_the_correct_day_one_tournament(tmp_path):
    db = DB(tmp_path / "timer.db")
    _, phases = load_schedule(ROOT / "schedules" / "two_day.yaml")
    clock = Clock(db, phases)
    for key in ("d1_play", "d1_play2", "d1_play3"):
        clock.advance()
        assert Clock(db, phases).phase.key == key
