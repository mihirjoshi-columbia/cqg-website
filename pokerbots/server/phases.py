"""Event schedule and phase clock.

The schedule is a YAML list of phases (see schedules/two_day.yaml). The
clock state lives in the kv table so a server restart resumes where it was.
"""

from __future__ import annotations

import time
from dataclasses import dataclass, field
from pathlib import Path

import yaml

from pokerbots.engine.variants import VARIANTS

PHASE_TYPES = {"setup", "adjust", "play", "final_table", "break", "done"}
DEFAULTS = {
    "small_blind": 50, "big_blind": 100, "starting_stack": 10000, "max_rebuys": 10,
    "time_limit": 1.0, "min_hand_seconds": 0.3, "reseat_hands": 50, "reseat_seconds": 180,
    "action_delay": 0.0, "decision_seconds": None, "prediction_market": False, "hand_delay": 0.0, "show_hole_cards": False,
}


@dataclass
class Phase:
    key: str
    label: str
    type: str
    minutes: float | None = None
    variants: list[str] = field(default_factory=lambda: ["nlhe"])
    updates: int | None = None     # uploads allowed during play and finals; None = unlimited
    auto_next: bool = False
    seats: int = 6
    settings: dict = field(default_factory=dict)

    @property
    def plays(self) -> bool:
        return self.type in ("play", "final_table")

    @property
    def uploads_unlimited(self) -> bool:
        return self.type in ("setup", "adjust") or (self.plays and self.updates is None)

    @property
    def uploads_open(self) -> bool:
        return self.type in ("setup", "adjust", "play") or (self.type == "final_table" and self.updates != 0)

    def s(self, name):
        return self.settings[name]

    def public(self) -> dict:
        return {
            "key": self.key, "label": self.label, "type": self.type,
            "minutes": self.minutes, "variants": self.variants,
            "updates": self.updates, "auto_next": self.auto_next,
        }


def load_schedule(path: str | Path) -> tuple[str, list[Phase]]:
    data = yaml.safe_load(Path(path).read_text())
    defaults = {**DEFAULTS, **(data.get("defaults") or {})}
    phases = []
    seen = set()
    for raw in data["phases"]:
        t = raw["type"]
        if t not in PHASE_TYPES:
            raise ValueError(f"phase {raw.get('key')}: unknown type {t}")
        key = raw["key"]
        if key in seen:
            raise ValueError(f"duplicate phase key {key}")
        seen.add(key)
        variants = raw.get("variants", ["nlhe"])
        for v in variants:
            if v not in VARIANTS:
                raise ValueError(f"phase {key}: unknown variant {v}")
        settings = {k: raw.get(k, defaults[k]) for k in DEFAULTS}
        pace = settings["decision_seconds"]
        if pace is not None and (not isinstance(pace, list) or len(pace) != 2
                                 or any(type(value) not in (int, float) for value in pace)
                                 or not 0 <= pace[0] <= pace[1]):
            raise ValueError(f"phase {key}: decision_seconds needs ordered, nonnegative bounds")
        if t == "final_table":
            settings["max_rebuys"] = 0
        phases.append(Phase(
            key=key, label=raw.get("label", key), type=t, minutes=raw.get("minutes"),
            variants=variants, updates=raw.get("updates", 0) if t in ("play", "final_table") else None,
            auto_next=bool(raw.get("auto_next", False)), seats=int(raw.get("seats", 6)),
            settings=settings,
        ))
    if phases[-1].type != "done":
        phases.append(Phase("done", "Event complete", "done", settings=dict(defaults)))
    return data.get("name", "CQG PokerBots"), phases


class Clock:
    """Which phase we are in and how much time is left.

    status: "pending" (waiting for the admin to start), "running", "paused",
    "finished" (timer ran out; waiting to advance).
    """

    def __init__(self, db, phases: list[Phase]):
        self.db = db
        self.phases = phases
        st = db.get_kv("clock") or {}
        keys = [phase.key for phase in phases]
        saved_key = st.get("phase_key")
        saved_index = int(st.get("index", 0))
        if saved_key is None and "d1_play2" in keys and "d1_play3" in keys:
            legacy_keys = [key for key in keys if key not in ("d1_play2", "d1_play3")]
            saved_key = legacy_keys[min(saved_index, len(legacy_keys) - 1)]
        self.index = keys.index(saved_key) if saved_key in keys else min(saved_index, len(phases) - 1)
        self.status = st.get("status", "pending")
        self.started_at = st.get("started_at")         # wall time of last (re)start
        self.elapsed_before = float(st.get("elapsed_before", 0.0))
        self.extra_seconds = float(st.get("extra_seconds", 0.0))

    def _save(self):
        self.db.set_kv("clock", {
            "index": self.index, "phase_key": self.phase.key,
            "status": self.status, "started_at": self.started_at,
            "elapsed_before": self.elapsed_before, "extra_seconds": self.extra_seconds,
        })

    @property
    def phase(self) -> Phase:
        return self.phases[self.index]

    def phase_by_key(self, key: str) -> Phase | None:
        return next((p for p in self.phases if p.key == key), None)

    def elapsed(self) -> float:
        e = self.elapsed_before
        if self.status == "running" and self.started_at:
            e += time.time() - self.started_at
        return e

    def duration(self) -> float | None:
        m = self.phase.minutes
        return None if m is None else m * 60 + self.extra_seconds

    def remaining(self) -> float | None:
        d = self.duration()
        return None if d is None else max(0.0, d - self.elapsed())

    def start(self):
        if self.status == "pending":
            self.status = "running"
            self.started_at = time.time()
            self.elapsed_before = 0.0
            self._save()

    def pause(self):
        if self.status == "running":
            self.elapsed_before = self.elapsed()
            self.status = "paused"
            self.started_at = None
            self._save()

    def resume(self):
        if self.status == "paused":
            self.status = "running"
            self.started_at = time.time()
            self._save()

    def extend(self, minutes: float):
        self.extra_seconds += minutes * 60
        if self.status == "finished":
            self.status = "paused"
        self._save()

    def finish(self):
        if self.status in ("running", "paused"):
            self.elapsed_before = self.elapsed()
            self.started_at = None
            self.status = "finished"
            self._save()

    def advance(self):
        if self.index < len(self.phases) - 1:
            self.index += 1
            self.status = "pending"
            self.started_at = None
            self.elapsed_before = 0.0
            self.extra_seconds = 0.0
            self._save()

    def tick(self) -> bool:
        """Called every second. Returns True when the phase just ran out."""
        if self.status == "running":
            r = self.remaining()
            if r is not None and r <= 0:
                self.finish()
                return True
        return False

    def public(self, *, organizer: bool = False) -> dict:
        p = self.phase
        nxt = self.phases[self.index + 1] if self.index + 1 < len(self.phases) else None
        return {
            **p.public(),
            "index": self.index,
            "phase_key": self.phase.key,
            "status": self.status,
            "remaining": self.remaining(),
            "duration": self.duration(),
            "next": nxt.public() if nxt and organizer else None,
        }
