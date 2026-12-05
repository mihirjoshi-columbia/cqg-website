"""Upload smoke test: the new bot plays a few hands under each selected game format against
two simple in-process opponents, inside the same sandbox it will play in.

A bot passes if it loads within 10 s, answers at least 90% of decisions
on time with no more than two exceptions, and is still running at the end.
"""

from __future__ import annotations

import asyncio
import random

from pokerbots.engine.driver import play_hand
from pokerbots.engine.table import Hand, Player
from pokerbots.engine.variants import VARIANTS
from pokerbots.runner import BotProcess, SandboxConfig

HANDS_PER_VARIANT = 4


class InlineSeat:
    """A house opponent that answers instantly without a process."""

    alive = True

    def __init__(self, aggressive: bool, rng: random.Random):
        self.aggressive = aggressive
        self.rng = rng

    def notify(self, msg):
        pass

    async def request(self, msg, timeout):
        st = msg["state"]
        if msg["type"] == "discard":
            return {"discard": st["hole"][0]}, 0.0, "ok"
        legal = st["legal"]
        if self.aggressive and "raise" in legal and self.rng.random() < 0.35:
            return {"action": "raise", "amount": st["min_raise_to"]}, 0.0, "ok"
        if "check" in legal:
            return {"action": "check"}, 0.0, "ok"
        return {"action": "call"}, 0.0, "ok"


async def smoke_test(bot_path: str, sandbox: SandboxConfig, key: str,
                     time_limit: float = 1.0, parameters: dict | None = None,
                     variants: list[str] | None = None) -> dict:
    variants = variants or ["nlhe"]
    proc = BotProcess(f"smoke-{key}", bot_path, sandbox)
    rng = random.Random()
    report = {"passed": False, "hands": 0, "decisions": 0, "timeouts": 0, "errors": 0,
              "invalid": 0, "variants": {}, "reason": None, "log": ""}
    try:
        if not await proc.start(timeout=10):
            report["reason"] = "Your bot did not start. Check the log below for the error."
            return report
        proc.notify({"type": "round_start", "info": {
            "phase": "smoke_test", "variants": variants, "small_blind": 50,
            "big_blind": 100, "starting_stack": 10000, "max_rebuys": 10,
            "time_limit_ms": int(time_limit * 1000), "team_id": "you",
            "teams": [{"team_id": "you", "name": "You"}, {"team_id": "house_a", "name": "House A"},
                      {"team_id": "house_b", "name": "House B"}],
        }})
        for vkey in variants:
            variant = VARIANTS[vkey]
            v_issues = []
            for h in range(HANDS_PER_VARIANT):
                players = [Player("you", "You", 10000), Player("house_a", "House A", 10000),
                           Player("house_b", "House B", 10000)]
                hand = Hand(f"smoke-{vkey}-{h}", variant, players, h % 3, 50, 100,
                            random.Random(rng.getrandbits(32)))
                seats = [proc, InlineSeat(False, rng), InlineSeat(True, rng)]

                def on_action(hd, rec, status, ms, _v=v_issues):
                    if rec["seat"] != 0:
                        return
                    report["decisions"] += 1
                    if status == "timeout":
                        report["timeouts"] += 1
                        _v.append("timeout")
                    elif status in ("error", "dead"):
                        report["errors"] += 1
                        _v.append(status)
                    elif rec.get("source") in ("coerced", "invalid"):
                        report["invalid"] += 1
                        _v.append("invalid action")

                await play_hand(hand, seats, time_limit=time_limit, on_action=on_action,
                                hand_numbers=[h + 1, h + 1, h + 1],
                                parameters=[parameters or {}, {}, {}])
                report["hands"] += 1
                if not proc.alive:
                    break
            report["variants"][vkey] = sorted(set(v_issues)) or ["ok"]
            if not proc.alive:
                break
        await asyncio.sleep(0.05)
        d = max(1, report["decisions"])
        if not proc.alive:
            report["reason"] = "Your bot crashed during the test hands. See the log below."
        elif report["timeouts"] / d > 0.10:
            report["reason"] = (f"Your bot took longer than {time_limit:.0f}s on "
                                f"{report['timeouts']} of {d} decisions.")
        elif report["errors"] > 2:
            report["reason"] = f"Your bot raised an exception on {report['errors']} decisions."
        else:
            report["passed"] = True
        report["mean_ms"] = proc.counters.to_dict()["mean_ms"]
        report["p99_ms"] = proc.counters.to_dict()["p99_ms"]
        return report
    finally:
        report["log"] = proc.log_tail(16000)
        await proc.stop()
