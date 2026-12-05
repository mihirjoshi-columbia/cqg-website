"""The live tournament: entrants, tables, rebuys, scoring and the game loop.

One asyncio task (`run`) drives everything:

  * the phase clock ticks; when a play phase is running, `_play_phase`
    seats every eligible bot at tables of up to six and plays "epochs"
    (N hands or T seconds per table, all tables in parallel), then reseats
    everyone at random so each bot meets the whole field;
  * after every hand: stacks, rebuys, stats and the hand history are
    written (batched) to SQLite, and crashed or stuck bots are restarted
    with backoff;
  * a new bot version is started in the background and swapped in at the
    team's next hand boundary, with P&L carried over.
"""

from __future__ import annotations

import asyncio
import json
import logging
import random
import time
import uuid
from dataclasses import dataclass, field
from pathlib import Path

from pokerbots.cards import fmt_many
from pokerbots.engine.driver import play_hand
from pokerbots.engine.table import Hand, Player
from pokerbots.engine.variants import VARIANTS
from pokerbots.runner import BotCounters, BotProcess, SandboxConfig

from .db import DB
from .markets import contested_pot, settle_closed_rounds
from .parameters import defaults
from .phases import Clock, Phase
from .stats import TeamStats

log = logging.getLogger("pokerbots.tournament")

SERIES_EVERY = 10.0  # seconds between P&L samples for sparklines


@dataclass
class Entrant:
    team_id: str
    name: str
    stack: int
    buyins: int
    rebuys: int = 0
    eliminated: bool = False
    eliminated_order: int | None = None
    hands: int = 0
    stats: TeamStats = field(default_factory=TeamStats)
    series: list = field(default_factory=list)
    version_id: int | None = None
    version_no: int | None = None
    proc: BotProcess | None = None
    next_proc: tuple | None = None          # (BotProcess, version_id, version_no)
    restarting: bool = False
    restart_backoff: float = 1.0
    start_failed: bool = False
    table_no: int | None = None
    parameter_revision: int | None = None
    parameter_version: int | None = None
    counters: BotCounters = field(default_factory=BotCounters)

    @property
    def pnl(self) -> int:
        return self.stack - self.buyins

    @property
    def ready(self) -> bool:
        return self.proc is not None and self.proc.alive


@dataclass
class TableState:
    no: int
    entrants: list[Entrant]
    button: int = 0
    orbit_left: int = 0
    variant: str = "nlhe"
    hand: Hand | None = None
    hands_played: int = 0
    last_result: dict | None = None
    seat_order: list[str] = field(default_factory=list)  # team ids in the current/last hand


class Tournament:
    def __init__(self, db: DB, clock: Clock, sandbox: SandboxConfig, event_name: str,
                 rng: random.Random | None = None):
        self.db = db
        self.clock = clock
        self.sandbox = sandbox
        self.event_name = event_name
        self.rng = rng or random.Random()
        self.entrants: dict[str, Entrant] = {}
        self.loaded_phase: str | None = None
        self.tables: list[TableState] = []
        self.elim_seq = 0
        self._play_task: asyncio.Task | None = None
        self._stop_epoch = False
        self._last_series = 0.0
        self._bg: set[asyncio.Task] = set()
        self.container_stats: dict[str, dict] = {}
        self.teams: dict[str, dict] = {}
        self.reload_teams()

    # ---------------------------------------------------------------- helpers
    def _spawn(self, coro) -> asyncio.Task:
        t = asyncio.create_task(coro)
        self._bg.add(t)
        t.add_done_callback(self._bg.discard)
        return t

    def reload_teams(self) -> None:
        self.teams = {r["id"]: {"name": r["name"], "disabled": bool(r["disabled"])}
                      for r in self.db.query("SELECT id, name, disabled FROM teams")}

    def active_version(self, team_id: str):
        return self.db.one("SELECT * FROM bot_versions WHERE team_id = ? AND status = 'active' "
                           "ORDER BY version_no DESC LIMIT 1", (team_id,))

    def parameter_config(self, version_id: int | None) -> dict:
        schema = self.db.get_kv(f"parameters:{version_id}", {}) if version_id else {}
        row = self.db.one("SELECT * FROM parameter_revisions WHERE version_id = ? ORDER BY id DESC LIMIT 1",
                          (version_id,)) if schema else None
        return {"schema": schema, "revision": row["id"] if row else 0,
                "values": json.loads(row["settings"]) if row else defaults(schema)}

    def round_results(self) -> list[dict]:
        return [dict(row) for row in self.db.query("""
            SELECT phase_key, team_id, hands,
                   stack - buyins AS pnl,
                   RANK() OVER (PARTITION BY phase_key ORDER BY stack - buyins DESC) AS rank
            FROM standings
            ORDER BY phase_key, rank, team_id
        """)]

    def prior_cumulative(self, exclude: str | None = None) -> dict[str, int]:
        """Sum of P&L over play phases other than `exclude` (the live one)."""
        keys = [p.key for p in self.clock.phases if p.type == "play" and p.key != exclude]
        if not keys:
            return {}
        q = ",".join("?" * len(keys))
        rows = self.db.query(f"SELECT team_id, SUM(stack - buyins) AS pnl FROM standings "
                             f"WHERE phase_key IN ({q}) GROUP BY team_id", keys)
        return {r["team_id"]: int(r["pnl"]) for r in rows}

    def cumulative(self) -> dict[str, int]:
        phase = self.clock.phase
        live_key = phase.key if phase.type == "play" and self.loaded_phase == phase.key else None
        out = self.prior_cumulative(exclude=live_key)
        if live_key:
            for tid, e in self.entrants.items():
                out[tid] = out.get(tid, 0) + e.pnl
        return out

    def _round_info(self, phase: Phase, team_id: str) -> dict:
        s = phase.settings
        return {
            "phase": phase.key, "phase_label": phase.label, "phase_type": phase.type,
            "variants": phase.variants, "small_blind": s["small_blind"],
            "big_blind": s["big_blind"], "starting_stack": s["starting_stack"],
            "max_rebuys": s["max_rebuys"], "time_limit_ms": int(s["time_limit"] * 1000),
            "team_id": team_id,
            "teams": [{"team_id": t, "name": v["name"]} for t, v in self.teams.items()],
        }

    # ----------------------------------------------------------- processes
    def _make_proc(self, team_id: str, version) -> BotProcess:
        return BotProcess(f"{team_id}-v{version['version_no']}", version["path"], self.sandbox,
                          label=f"{self.teams.get(team_id, {}).get('name', team_id)} v{version['version_no']}")

    async def _start_entrant(self, e: Entrant, phase: Phase) -> None:
        version = self.active_version(e.team_id)
        if version is None:
            return
        proc = self._make_proc(e.team_id, version)
        proc.counters = e.counters
        ok = await proc.start()
        if ok:
            proc.notify({"type": "round_start", "info": self._round_info(phase, e.team_id)})
            e.start_failed = False
        else:
            e.start_failed = True
            self._schedule_restart(e, phase, proc)
        e.proc = proc
        e.version_id, e.version_no = version["id"], version["version_no"]

    def _schedule_restart(self, e: Entrant, phase: Phase, proc: BotProcess | None = None) -> None:
        if e.restarting:
            return
        e.restarting = True

        async def go():
            try:
                await asyncio.sleep(e.restart_backoff)
                p = proc or e.proc
                if p is None or self.loaded_phase != phase.key:
                    return
                p.counters.restarts += 1
                ok = await p.start()
                if ok:
                    p.notify({"type": "round_start", "info": self._round_info(phase, e.team_id)})
                    e.restart_backoff = 1.0
                    e.start_failed = False
                else:
                    e.restart_backoff = min(30.0, e.restart_backoff * 2)
                    e.start_failed = True
            finally:
                e.restarting = False
            if not ok and self.loaded_phase == phase.key:
                self._schedule_restart(e, phase, proc)

        self._spawn(go())

    def _check_health(self, e: Entrant, phase: Phase) -> None:
        p = e.proc
        if p is None or e.restarting:
            return
        if not p.alive or p.consecutive_failures >= 3:
            if p.alive:
                p._append_log("[engine] 3 failed decisions in a row; restarting bot\n")
            self._schedule_restart(e, phase)

    def activate_version(self, team_id: str, version) -> None:
        """A new version passed its smoke test and is now the active one."""
        phase = self.clock.phase
        if not phase.plays or self.loaded_phase != phase.key:
            return  # will be started when the next play phase loads
        e = self.entrants.get(team_id)
        if e is None:
            if phase.type == "final_table":
                return
            s = phase.settings
            e = Entrant(team_id, self.teams[team_id]["name"], s["starting_stack"], s["starting_stack"])
            self.entrants[team_id] = e
            self._spawn(self._start_entrant(e, phase))
            return

        async def warm():
            proc = self._make_proc(team_id, version)
            proc.counters = e.counters
            if await proc.start():
                proc.notify({"type": "round_start", "info": self._round_info(phase, team_id)})
                old = e.next_proc
                e.next_proc = (proc, version["id"], version["version_no"])
                if old:
                    await old[0].stop()
                if e.table_no is None:  # not seated right now: swap immediately
                    await self._swap(e)
            else:
                log.warning("new version for %s failed to start in the event sandbox", team_id)

        self._spawn(warm())

    async def _swap(self, e: Entrant) -> None:
        if not e.next_proc:
            return
        proc, vid, vno = e.next_proc
        e.next_proc = None
        old = e.proc
        e.proc, e.version_id, e.version_no = proc, vid, vno
        e.start_failed = False
        e.restart_backoff = 1.0
        if old is not None:
            self._spawn(old.stop())

    async def _stop_all(self) -> None:
        procs = []
        for e in self.entrants.values():
            if e.proc:
                procs.append(e.proc)
            if e.next_proc:
                procs.append(e.next_proc[0])
            e.next_proc = None
        await asyncio.gather(*(p.stop() for p in procs), return_exceptions=True)

    # -------------------------------------------------------------- phases
    async def _load_phase(self, phase: Phase) -> None:
        await self._stop_all()
        self.entrants = {}
        self.tables = []
        self.loaded_phase = phase.key
        self.reload_teams()
        s = phase.settings
        saved = {r["team_id"]: r for r in self.db.query(
            "SELECT * FROM standings WHERE phase_key = ?", (phase.key,))}

        if phase.type == "final_table":
            if saved:
                ids = list(saved)
            else:
                cum = self.prior_cumulative()
                ranked = sorted((t for t in self.teams if not self.teams[t]["disabled"]
                                 and self.active_version(t) is not None),
                                key=lambda t: cum.get(t, 0), reverse=True)
                ids = ranked[: phase.seats]
        else:
            ids = [t for t, v in self.teams.items() if not v["disabled"]
                   and self.active_version(t) is not None]

        for tid in ids:
            if tid not in self.teams:
                continue
            r = saved.get(tid)
            if r is not None:
                e = Entrant(tid, self.teams[tid]["name"], r["stack"], r["buyins"], r["rebuys"],
                            bool(r["eliminated"]), r["eliminated_order"], r["hands"],
                            TeamStats.from_dict(json.loads(r["stats"])),
                            json.loads(r["series"]))
            else:
                e = Entrant(tid, self.teams[tid]["name"], s["starting_stack"], s["starting_stack"])
                self.db.save_standing(phase.key, e)
            self.entrants[tid] = e
        self.elim_seq = max([e.eliminated_order or 0 for e in self.entrants.values()] + [0])
        self.db.flush()

        sem = asyncio.Semaphore(8)

        async def start(e):
            async with sem:
                await self._start_entrant(e, phase)

        await asyncio.gather(*(start(e) for e in self.entrants.values() if not e.eliminated))
        log.info("phase %s loaded with %d entrants", phase.key, len(self.entrants))

    def _eligible(self, e: Entrant) -> bool:
        return (not e.eliminated and not self.teams.get(e.team_id, {}).get("disabled", False)
                and (e.ready or e.next_proc is not None))

    def _seat(self, phase: Phase) -> list[TableState]:
        if phase.type == "final_table":
            # Finalists always keep their seat; a bot that is down auto-folds
            # until it restarts, it doesn't vanish from the table.
            # Busted finalists stay listed (shown as OUT); the hand loop skips them.
            pool = [e for e in self.entrants.values()
                    if not self.teams.get(e.team_id, {}).get("disabled", False)]
            if sum(1 for e in pool if not e.eliminated) < 2:
                return []
        else:
            pool = [e for e in self.entrants.values() if self._eligible(e)]
        for e in self.entrants.values():
            e.table_no = None
        if len(pool) < 2:
            return []
        self.rng.shuffle(pool)
        if phase.type == "final_table":
            n_tables = 1
        else:
            n_tables = -(-len(pool) // 6)
        tables = [TableState(no=i + 1, entrants=[]) for i in range(n_tables)]
        for i, e in enumerate(pool):
            tables[i % n_tables].entrants.append(e)
            e.table_no = i % n_tables + 1
        for t in tables:
            t.button = self.rng.randrange(len(t.entrants))
        # keep the final table's button moving across epochs
        if phase.type == "final_table" and self.tables:
            tables[0].button = self.tables[0].button
            tables[0].entrants.sort(key=lambda e: self.tables[0].seat_order.index(e.team_id)
                                    if e.team_id in self.tables[0].seat_order else 99)
        return tables

    async def _play_phase(self, phase: Phase) -> None:
        if self.loaded_phase != phase.key:
            await self._load_phase(phase)
        s = phase.settings
        while self.clock.phase is phase and self.clock.status in ("running", "paused"):
            if self.clock.status != "running":
                await asyncio.sleep(0.2)
                continue
            if phase.type == "final_table" and \
                    sum(1 for e in self.entrants.values() if not e.eliminated) <= 1:
                self.clock.finish()
                break
            for e in self.entrants.values():
                if e.next_proc:
                    await self._swap(e)
            tables = self._seat(phase)
            self.tables = tables
            if not tables:
                await asyncio.sleep(1.0)
                continue
            self._stop_epoch = False
            deadline = time.monotonic() + s["reseat_seconds"]
            await asyncio.gather(*(self._run_table(t, phase, deadline) for t in tables),
                                 return_exceptions=False)
        for t in self.tables:
            t.hand = None
        for e in self.entrants.values():
            e.table_no = None
            self.db.save_standing(phase.key, e)
        self.db.flush()

    def _keep_playing(self, phase: Phase) -> bool:
        return (not self._stop_epoch and self.clock.phase is phase
                and self.clock.status == "running" and self.clock.remaining() != 0)

    async def _run_table(self, t: TableState, phase: Phase, deadline: float) -> None:
        s = phase.settings
        if s["prediction_market"] and phase.type == "play":
            self.db.execute("INSERT OR IGNORE INTO markets (phase_key, table_no, threshold) VALUES (?,?,?)",
                            (phase.key, t.no, 20 * s["big_blind"]))
        hand_cap = s["reseat_hands"] if phase.type != "final_table" else 10**9
        played = 0
        try:
            while played < hand_cap and self._keep_playing(phase):
                if phase.type != "final_table" and time.monotonic() > deadline:
                    break
                for e in t.entrants:
                    if e.next_proc:
                        await self._swap(e)
                seated = [e for e in t.entrants if not e.eliminated
                          and not self.teams.get(e.team_id, {}).get("disabled", False)]
                if len(seated) < 2 or not self._keep_playing(phase):
                    break
                if t.orbit_left <= 0:
                    t.variant = self.rng.choice(phase.variants)
                    t.orbit_left = len(seated)
                t0 = time.monotonic()
                await self._play_one(t, seated, phase)
                t.orbit_left -= 1
                played += 1
                wait = max(s["min_hand_seconds"] - (time.monotonic() - t0), s["hand_delay"])
                if wait > 0:
                    await asyncio.sleep(wait)
        except Exception:  # noqa: BLE001 - one table's bug must not stop the event
            log.exception("table %s crashed; it will be reseated", t.no)
            await asyncio.sleep(1.0)

    async def _play_one(self, t: TableState, seated: list[Entrant], phase: Phase) -> None:
        s = phase.settings
        variant = VARIANTS[t.variant]
        t.button %= len(seated)
        hand_key = f"{phase.key}-{t.no}-{uuid.uuid4().hex}"
        players = [Player(e.team_id, e.name, e.stack) for e in seated]
        start_stacks = [e.stack for e in seated]
        hand = Hand(hand_key, variant, players, t.button, s["small_blind"], s["big_blind"],
                    random.Random(self.rng.getrandbits(64)))
        t.hand = hand
        t.seat_order = [e.team_id for e in seated]
        holes = {e.team_id: fmt_many(p.hole) for e, p in zip(seated, players)}
        seats = [e.proc if e.ready else None for e in seated]
        configs = [self.parameter_config(e.version_id if seat else None)
                   for e, seat in zip(seated, seats)]
        versions = {}
        timings = {}

        for e, seat, config in zip(seated, seats, configs):
            if seat:
                e.parameter_revision = config["revision"]
                e.parameter_version = e.version_id
            versions[e.team_id] = {"version": e.version_no if seat else None,
                                   "revision": config["revision"] if seat else None,
                                   "parameters": config["values"]}
        result = await play_hand(hand, seats, time_limit=s["time_limit"],
                                 action_delay=s["action_delay"],
                                 hand_numbers=[e.hands + 1 for e in seated],
                                 parameters=[config["values"] for config in configs],
                                 decision_context=timings,
                                 decision_seconds=s["decision_seconds"],
                                 pacing_budget=lambda: self.clock.remaining()
                                 if self.clock.phase is phase and self.clock.status != "finished" else 0)
        t.hands_played += 1
        t.last_result = result
        t.button = (t.button + 1) % len(seated)

        deltas = []
        for e, p, start in zip(seated, hand.players, start_stacks):
            e.hands += 1
            e.stack = p.stack
            e.stats.record(e.team_id, result)
            deltas.append((e.team_id, p.stack - start))
            if e.stack <= 0:
                if e.rebuys < s["max_rebuys"]:
                    e.rebuys += 1
                    e.buyins += s["starting_stack"]
                    e.stack = s["starting_stack"]
                else:
                    e.stack = 0
                    e.eliminated = True
                    self.elim_seq += 1
                    e.eliminated_order = self.elim_seq
            self._check_health(e, phase)
        self.db.insert_hand(hand_key, phase.key, t.no, variant.key, {
            "result": result, "holes": holes,
            "versions": versions, "timings": timings, "big_blind": s["big_blind"],
            "discards": {e.team_id: (p.discarded is not None and fmt_many([p.discarded])[0]) or None
                         for e, p in zip(seated, hand.players)},
            "start_stacks": dict(zip(t.seat_order, start_stacks)),
            "button": hand.button, "table": t.no,
        }, deltas)
        if s["prediction_market"] and phase.type == "play":
            self.db.execute("UPDATE markets SET last_pot = ? "
                            "WHERE phase_key = ? AND table_no = ? AND payout_yes IS NULL",
                            (contested_pot(result), phase.key, t.no))
        for e in seated:
            self.db.save_standing(phase.key, e)

    # --------------------------------------------------------------- loop
    async def run(self) -> None:
        last_flush = time.monotonic()
        while True:
            try:
                await self._tick()
            except Exception:  # noqa: BLE001
                log.exception("tournament tick failed")
            if time.monotonic() - last_flush > 0.5:
                self.db.flush()
                last_flush = time.monotonic()
            await asyncio.sleep(0.25)

    async def _tick(self) -> None:
        clock = self.clock
        ran_out = clock.tick()
        settle_closed_rounds(self.db, clock, self._play_task is not None and not self._play_task.done())
        phase = clock.phase
        if ran_out:
            self._stop_epoch = True
            log.info("phase %s time is up", phase.key)
        if (clock.status == "finished" and phase.auto_next
                and (self._play_task is None or self._play_task.done())):
            clock.advance()
            clock.start()
            phase = clock.phase
        if phase.plays and clock.status in ("running", "paused"):
            if self._play_task is None or self._play_task.done():
                self._play_task = asyncio.create_task(self._play_phase(phase))
        elif (self._play_task is None or self._play_task.done()) and self.loaded_phase \
                and not phase.plays:
            await self._stop_all()
            self.loaded_phase = None
            self.tables = []

        now = time.time()
        if now - self._last_series >= SERIES_EVERY and self.loaded_phase:
            self._last_series = now
            cum = self.cumulative()
            for tid, e in self.entrants.items():
                e.series.append([int(now), cum.get(tid, e.pnl)])
                if len(e.series) > 400:
                    del e.series[: len(e.series) - 400]

    def request_reseat(self) -> None:
        self._stop_epoch = True

    async def shutdown(self) -> None:
        if self._play_task:
            self._play_task.cancel()
        await self._stop_all()
        for e in self.entrants.values():
            if self.loaded_phase:
                self.db.save_standing(self.loaded_phase, e)
        self.db.flush()

    # ---------------------------------------------------------- snapshots
    def entrant_status(self, e: Entrant | None) -> str:
        if e is None:
            return "no_bot"
        if e.eliminated:
            return "eliminated"
        if self.teams.get(e.team_id, {}).get("disabled"):
            return "disabled"
        if e.restarting or (e.proc is not None and not e.proc.alive):
            return "restarting"
        if e.start_failed:
            return "failed"
        if e.table_no is None:
            return "waiting"
        return "playing"

    def leaderboard(self) -> list[dict]:
        phase = self.clock.phase
        cum = self.cumulative()
        rows = []
        for tid, team in self.teams.items():
            e = self.entrants.get(tid) if self.loaded_phase == phase.key else None
            if team["disabled"] and e is None:
                continue
            spark = [v for _, v in (e.series[-60:] if e else [])]
            rows.append({
                "team_id": tid, "name": team["name"],
                "pnl": e.pnl if e else None,
                "cumulative": cum.get(tid, 0),
                "stack": e.stack if e else None,
                "rebuys": e.rebuys if e else None,
                "eliminated_order": e.eliminated_order if e else None,
                "hands": e.hands if e else 0,
                "status": self.entrant_status(e),
                "table": e.table_no if e else None,
                "version": e.version_no if e else None,
                "spark": spark,
            })
        if phase.type == "final_table" and self.loaded_phase == phase.key:
            in_final = [r for r in rows if r["team_id"] in self.entrants]
            in_final.sort(key=lambda r: (r["stack"] or 0, r["eliminated_order"] or 10**9),
                          reverse=True)
            rest = sorted((r for r in rows if r["team_id"] not in self.entrants),
                          key=lambda r: r["cumulative"], reverse=True)
            rows = in_final + rest
        else:
            rows.sort(key=lambda r: (r["cumulative"], r["pnl"] or 0), reverse=True)
        round_rows = sorted((r for r in rows if r["pnl"] is not None),
                            key=lambda r: r["pnl"], reverse=True)
        round_rank = {}
        for i, r in enumerate(round_rows):
            if i == 0 or r["pnl"] != round_rows[i - 1]["pnl"]:
                rank = i + 1
            round_rank[r["team_id"]] = rank
        for i, r in enumerate(rows):
            r["rank"] = i + 1
            r["round_rank"] = round_rank.get(r["team_id"])
        return rows

    def final_results(self) -> list[dict] | None:
        fin = next((p for p in self.clock.phases if p.type == "final_table"), None)
        if fin is None:
            return None
        rows = self.db.query("SELECT team_id, stack, eliminated_order FROM standings "
                             "WHERE phase_key = ?", (fin.key,))
        if not rows:
            return None
        if self.loaded_phase == fin.key:
            rows = [{"team_id": e.team_id, "stack": e.stack, "eliminated_order": e.eliminated_order}
                    for e in self.entrants.values()]
        out = sorted(({"team_id": r["team_id"], "stack": r["stack"],
                       "eliminated_order": r["eliminated_order"],
                       "name": self.teams.get(r["team_id"], {}).get("name", r["team_id"])}
                      for r in rows),
                     key=lambda r: (r["stack"], r["eliminated_order"] or 10**9), reverse=True)
        for i, r in enumerate(out):
            r["place"] = i + 1
        return out

    def tables_view(self, show_hole: bool) -> list[dict]:
        out = []
        for t in self.tables:
            hand = t.hand
            pv = hand.public_view(show_hole) if hand else None
            if hand and hand.over and t.last_result and not show_hole:
                # after the hand, show the showdown cards only
                for p, r in zip(pv["players"], t.last_result["players"]):
                    p["hole"] = r["shown"]
            # Seats follow the table's assigned entrants (busted bots stay
            # visible as OUT); live hand data is matched by team id.
            live_by_id = {}
            button_tid = to_act_tid = None
            if pv:
                live_by_id = {p["team_id"]: p for p in pv["players"]}
                button_tid = pv["players"][pv["button"]]["team_id"]
                if pv["to_act"] is not None:
                    to_act_tid = pv["players"][pv["to_act"]]["team_id"]
            order = {tid: i for i, tid in enumerate(t.seat_order)}
            seats = []
            final = self.clock.phase.type == "final_table"
            for e in sorted(t.entrants, key=lambda e: order.get(e.team_id, 99)):
                live = live_by_id.get(e.team_id)
                if e.eliminated and not final and live is None:
                    continue  # out of rebuys: leaves the table view
                seats.append({
                    "team_id": e.team_id,
                    "name": e.name,
                    "version": e.version_no,
                    "chips": live["stack"] if live else e.stack,
                    "bet": live["bet"] if live else 0,
                    "folded": live["folded"] if live else False,
                    "all_in": live["all_in"] if live else False,
                    "hole": live["hole"] if live else None,
                    "status": self.entrant_status(e),
                    "button": e.team_id == button_tid,
                    "to_act": e.team_id == to_act_tid,
                })
            out.append({
                "no": t.no,
                "variant": t.variant,
                "variant_name": VARIANTS[t.variant].name,
                "hands_played": t.hands_played,
                "board": pv["board"] if pv else [],
                "pot": pv["pot"] if pv else 0,
                "street": pv["street"] if pv else None,
                "last_action": pv["last_action"] if pv else None,
                "seats": seats,
            })
        return out

    def hand_in_progress(self) -> bool:
        return any(table.hand and not table.hand.over for table in self.tables)

    def snapshot(self) -> dict:
        phase = self.clock.phase
        show = bool(phase.settings.get("show_hole_cards")) and self.loaded_phase == phase.key
        return {
            "event": self.event_name,
            "phase": self.clock.public(),
            "leaderboard": self.leaderboard(),
            "tables": self.tables_view(show),
            "final_results": self.final_results() if phase.type in ("final_table", "done") else None,
            "at": time.time(),
        }

    async def refresh_container_stats(self) -> None:
        if self.sandbox.backend != "docker":
            return
        try:
            p = await asyncio.create_subprocess_exec(
                "docker", "stats", "--no-stream", "--format",
                "{{.Name}}\t{{.CPUPerc}}\t{{.MemUsage}}\t{{.PIDs}}",
                stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.DEVNULL)
            out, _ = await asyncio.wait_for(p.communicate(), 20)
        except (OSError, asyncio.TimeoutError):
            return
        stats = {}
        for line in out.decode().splitlines():
            parts = line.split("\t")
            if len(parts) == 4:
                stats[parts[0]] = {"cpu": parts[1], "mem": parts[2], "pids": parts[3]}
        self.container_stats = stats


def bot_dir(data_dir: str | Path, team_id: str) -> Path:
    p = Path(data_dir) / "bots" / team_id
    p.mkdir(parents=True, exist_ok=True)
    return p
