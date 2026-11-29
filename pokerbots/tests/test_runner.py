"""Runner + driver behaviour with real bot processes (local backend).

The local backend is not a sandbox, so only bots that are safe to run on a
developer laptop are exercised here. The full hostile suite runs on the
server with `sim --adversarial` under docker.
"""
import asyncio
import random
from pathlib import Path

import pytest

from pokerbots.engine.driver import play_hand
from pokerbots.engine.table import Hand, Player
from pokerbots.engine.variants import VARIANTS
from pokerbots.runner import BotProcess, SandboxConfig

ROOT = Path(__file__).resolve().parents[1]
HOUSE = ROOT / "bots" / "house"
ADV = ROOT / "bots" / "adversarial"
CFG = SandboxConfig(backend="local")


async def _play(paths, hands=6, variant="nlhe", time_limit=0.5):
    procs = [BotProcess(f"b{i}", p, CFG) for i, p in enumerate(paths)]
    started = await asyncio.gather(*(p.start(timeout=5) for p in procs))
    stacks = [10000] * len(procs)
    rng = random.Random(0)
    for h in range(hands):
        players = [Player(f"t{i}", f"T{i}", stacks[i] or 10000) for i in range(len(procs))]
        hand = Hand(f"h{h}", VARIANTS[variant], players, h, 50, 100, rng)
        await play_hand(hand, procs, time_limit=time_limit)
        stacks = [p.stack for p in hand.players]
        assert sum(stacks) == sum(p.stack for p in hand.players)
    return procs, started


async def test_house_bots_play_all_variants():
    paths = [HOUSE / "equity_bot.py", HOUSE / "aggro_bot.py", HOUSE / "random_bot.py"]
    for key in VARIANTS:
        procs, started = await _play(paths, hands=3, variant=key)
        try:
            assert all(started)
            for p in procs:
                c = p.counters
                assert c.timeouts == 0 and c.errors == 0, (key, p.bot_path, p.log_tail())
        finally:
            await asyncio.gather(*(p.stop() for p in procs))


@pytest.mark.parametrize("bad", ["infinite_loop.py", "sleeper.py", "garbage_json.py",
                                 "raises.py", "flood_output.py"])
async def test_misbehaving_bot_is_contained(bad):
    procs, started = await _play([ADV / bad, HOUSE / "calling_station.py"], hands=3, time_limit=0.3)
    try:
        good = procs[1]
        assert started[1]
        assert good.counters.timeouts == 0 and good.counters.errors == 0
        badp = procs[0]
        c = badp.counters
        assert c.timeouts + c.errors + c.invalid + c.crashes > 0 or not badp.alive
        assert len(badp.log_tail()) <= 64 * 1024
    finally:
        await asyncio.gather(*(p.stop() for p in procs))


async def test_load_failures_reported():
    for bad in ("crash_on_load.py",):
        p = BotProcess("x", ADV / bad, CFG)
        assert await p.start(timeout=3) is False
        assert "bye" in p.log_tail()
    p = BotProcess("y", ADV / "slow_import.py", CFG)
    assert await p.start(timeout=1) is False
    assert "within" in p.log_tail()
