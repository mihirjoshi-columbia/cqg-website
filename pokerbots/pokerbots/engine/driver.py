"""Plays one hand by asking bot processes for decisions.

Shared by the event server, the upload smoke test, and local_match.py.
"""

from __future__ import annotations

import asyncio
from typing import Callable, Protocol

from .table import Hand


class Seat(Protocol):
    """Anything that can answer for a seat (BotProcess satisfies this)."""
    alive: bool

    def notify(self, msg: dict) -> None: ...
    async def request(self, msg: dict, timeout: float) -> tuple[dict | None, float, str]: ...


async def play_hand(
    hand: Hand,
    seats: list[Seat | None],
    time_limit: float = 1.0,
    action_delay: float = 0.0,
    hand_numbers: list[int] | None = None,
    on_action: Callable[[Hand, dict, str, float], None] | None = None,
) -> dict:
    """Run `hand` to completion. `seats[i]` answers for hand.players[i]
    (None = auto check/fold). Returns hand.result."""
    limit_ms = int(time_limit * 1000)

    def extra(i):
        d = {"time_limit_ms": limit_ms}
        if hand_numbers is not None:
            d["hand_number"] = hand_numbers[i]
        return d

    for i, s in enumerate(seats):
        if s is not None and s.alive:
            s.notify({"type": "hand_start", "state": {**hand.view(i), **extra(i)}})

    while (req := hand.request()) is not None:
        seat = seats[req.idx]
        status, ms, reply = "auto", 0.0, None
        if seat is not None:
            state = {**hand.view(req.idx, req), **extra(req.idx)}
            kind = "discard" if req.kind == "discard" else "act"
            reply, ms, status = await seat.request({"type": kind, "state": state}, time_limit)
        if reply is None:
            action, source = hand.default_action(req), ("timeout" if status == "timeout" else
                                                         "auto" if status == "auto" else status)
        else:
            action, source = reply, "bot"
        rec = hand.act(req.idx, action, source)
        if on_action is not None:
            on_action(hand, rec, status, ms)
        if action_delay:
            await asyncio.sleep(action_delay)

    for i, s in enumerate(seats):
        if s is not None and s.alive:
            s.notify({"type": "hand_end", "result": hand.result_for(i)})
    return hand.result
