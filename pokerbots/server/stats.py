"""Per-team playing statistics, updated from each finished hand."""

from __future__ import annotations

from dataclasses import asdict, dataclass, field


@dataclass
class TeamStats:
    hands: int = 0
    vpip: int = 0            # voluntarily put chips in preflop
    pfr: int = 0             # raised preflop
    raises: int = 0
    calls: int = 0
    checks: int = 0
    folds: int = 0
    showdowns: int = 0
    showdown_wins: int = 0
    hands_won: int = 0
    timeouts: int = 0
    invalid: int = 0         # coerced / unparseable / errored decisions
    biggest_win: int = 0
    biggest_loss: int = 0
    by_variant: dict = field(default_factory=dict)  # key -> {"hands", "pnl"}

    @classmethod
    def from_dict(cls, d: dict) -> "TeamStats":
        s = cls()
        for k, v in (d or {}).items():
            if hasattr(s, k):
                setattr(s, k, v)
        return s

    def to_dict(self) -> dict:
        return asdict(self)

    def record(self, team_id: str, result: dict) -> None:
        me = next((p for p in result["players"] if p["team_id"] == team_id), None)
        if me is None:
            return
        self.hands += 1
        vpip = pfr = False
        for h in result["history"]:
            if h["team_id"] != team_id:
                continue
            a = h["action"]
            src = h.get("source")
            if src == "timeout":
                self.timeouts += 1
            elif src in ("coerced", "invalid", "error", "dead"):
                self.invalid += 1
            if a in ("small_blind", "big_blind", "discard"):
                continue
            if a == "raise":
                self.raises += 1
            elif a == "call":
                self.calls += 1
            elif a == "check":
                self.checks += 1
            elif a == "fold":
                self.folds += 1
            if h["street"] == "preflop":
                if a in ("call", "raise"):
                    vpip = True
                if a == "raise":
                    pfr = True
        self.vpip += vpip
        self.pfr += pfr
        delta = me["delta"]
        if delta > 0:
            self.hands_won += 1
        self.biggest_win = max(self.biggest_win, delta)
        self.biggest_loss = min(self.biggest_loss, delta)
        if result["showdown"] and not me["folded"]:
            self.showdowns += 1
            if me["won"] > 0:
                self.showdown_wins += 1
        bv = self.by_variant.setdefault(result["variant"], {"hands": 0, "pnl": 0})
        bv["hands"] += 1
        bv["pnl"] += delta

    def summary(self) -> dict:
        n = max(1, self.hands)
        passive = max(1, self.calls)
        return {
            **self.to_dict(),
            "vpip_pct": round(100 * self.vpip / n, 1),
            "pfr_pct": round(100 * self.pfr / n, 1),
            "aggression": round(self.raises / passive, 2),
            "wtsd_pct": round(100 * self.showdowns / n, 1),
            "wsd_pct": round(100 * self.showdown_wins / max(1, self.showdowns), 1),
        }
