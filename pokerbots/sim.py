"""Headless load / sandbox test: N house bots (optionally plus the hostile
suite) play a real tournament phase with no web server.

    python sim.py --bots 30 --minutes 10                    # local backend
    PB_BACKEND=docker python sim.py --bots 30 --minutes 10  # event sandbox
    PB_BACKEND=docker python sim.py --bots 24 --adversarial --minutes 3

Pass criteria printed at the end:
  * chips are conserved (sum of P&L == 0)
  * engine overhead per decision stays small
  * every house bot kept answering (hostile bots only hurt themselves)
"""

from __future__ import annotations

import argparse
import asyncio
import hashlib
import os
import random
import resource
import tempfile
import time
from pathlib import Path

from pokerbots.runner import SandboxConfig
from server.db import DB
from server.phases import Clock, Phase, DEFAULTS
from server.tournament import Tournament

ROOT = Path(__file__).resolve().parent
HOUSE = sorted((ROOT / "bots" / "house").glob("*.py"))
ADVERSARIAL = sorted((ROOT / "bots" / "adversarial").glob("*.py"))


async def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--bots", type=int, default=30)
    ap.add_argument("--minutes", type=float, default=2.0)
    ap.add_argument("--adversarial", action="store_true")
    ap.add_argument("--variants", default="nlhe,plo,red_river,short_deck,crazy_pineapple")
    ap.add_argument("--min-hand-seconds", type=float, default=0.3)
    args = ap.parse_args()

    sandbox = SandboxConfig.from_env()
    if sandbox.backend == "local" and args.adversarial:
        print("refusing to run hostile bots without the docker sandbox (set PB_BACKEND=docker)")
        return 2
    tmp = Path(tempfile.mkdtemp(prefix="pb-sim-"))
    db = DB(tmp / "sim.db")
    settings = {**DEFAULTS, "min_hand_seconds": args.min_hand_seconds}
    phase = Phase("sim", "Simulation", "play", minutes=args.minutes,
                  variants=args.variants.split(","), updates=0, settings=settings)
    done = Phase("done", "done", "done", settings=settings)
    clock = Clock(db, [phase, done])

    files = []
    for i in range(args.bots):
        files.append(("house", HOUSE[i % len(HOUSE)]))
    if args.adversarial:
        files += [("hostile", p) for p in ADVERSARIAL]
    for i, (kind, src) in enumerate(files):
        tid = f"{kind[0]}{i:02d}"
        data = src.read_bytes()
        path = tmp / f"{tid}.py"
        path.write_bytes(data)
        os.chmod(path, 0o644)
        db.execute("INSERT INTO teams (id, name, code_hash, created_at) VALUES (?,?,?,?)",
                   (tid, f"{src.stem}-{i}", tid, time.time()))
        db.execute("INSERT INTO bot_versions (team_id, version_no, filename, sha256, path, size, "
                   "phase_key, status, uploaded_at) VALUES (?,?,?,?,?,?,?,?,?)",
                   (tid, 1, src.name, hashlib.sha256(data).hexdigest(), str(path), len(data),
                    "sim", "active", time.time()))
    db.flush()
    os.chmod(tmp, 0o755)

    t = Tournament(db, clock, sandbox, "sim", random.Random(1))
    clock.start()
    runner = asyncio.create_task(t.run())
    t0 = time.monotonic()
    last = 0
    while clock.status != "finished":
        await asyncio.sleep(1)
        el = time.monotonic() - t0
        if el - last >= 15:
            last = el
            hands = db.one("SELECT COUNT(*) AS n FROM hands")["n"]
            seated = sum(1 for e in t.entrants.values() if e.table_no)
            print(f"[{el:5.0f}s] hands={hands} tables={len(t.tables)} seated={seated} "
                  f"rss={resource.getrusage(resource.RUSAGE_SELF).ru_maxrss // 1024}")
    while t._play_task and not t._play_task.done():
        await asyncio.sleep(0.2)
    runner.cancel()

    hands = db.one("SELECT COUNT(*) AS n FROM hands")["n"]
    total = sum(e.pnl for e in t.entrants.values())
    print(f"\n{hands} hands in {time.monotonic() - t0:.0f}s across up to "
          f"{-(-len(t.entrants) // 6)} tables")
    print(f"sum of P&L = {total} (must be 0)")
    print(f"\n{'team':<24}{'P&L':>9}{'hands':>7}{'rebuys':>7}{'avg ms':>8}{'p99':>6}"
          f"{'T/O':>6}{'err':>5}{'crash':>6}{'rst':>5}  status")
    bad_house = []
    for e in sorted(t.entrants.values(), key=lambda e: -e.pnl):
        c = e.counters.to_dict()
        print(f"{e.name:<24}{e.pnl:>+9}{e.hands:>7}{e.rebuys:>7}{c['mean_ms']:>8}{c['p99_ms']:>6}"
              f"{c['timeouts']:>6}{c['errors']:>5}{c['crashes']:>6}{c['restarts']:>5}  "
              f"{t.entrant_status(e)}")
        if e.team_id.startswith("h") and (c["timeouts"] or c["errors"] or c["crashes"]):
            bad_house.append(e.name)
    if args.adversarial:
        print("\nhostile bot logs (look for anything that got through):")
        for e in t.entrants.values():
            if e.team_id.startswith("h") or not e.proc:
                continue
            tail = e.proc.log_tail(600).strip().splitlines()[-6:]
            print(f"--- {e.name}\n  " + "\n  ".join(tail))
    await t.shutdown()
    ok = total == 0 and not bad_house and hands > 0
    print("\nPASS" if ok else f"\nFAIL: house bots with problems: {bad_house}")
    return 0 if ok else 1


if __name__ == "__main__":
    raise SystemExit(asyncio.run(main()))
