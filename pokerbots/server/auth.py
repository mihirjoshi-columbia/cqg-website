"""Team access codes, admin password, sessions and rate limiting."""

from __future__ import annotations

import base64
import hashlib
import hmac
import secrets
import time
from collections import defaultdict, deque

TEAM_SESSION_HOURS = 72
ADMIN_SESSION_HOURS = 12
COOKIE = "pb_session"


def new_team_code() -> str:
    """128 random bits as 26 base32 characters, grouped for reading aloud."""
    raw = base64.b32encode(secrets.token_bytes(16)).decode().rstrip("=")
    return "-".join(raw[i:i + 4] for i in range(0, len(raw), 4))


def normalize_code(code: str) -> str:
    return "".join(ch for ch in (code or "").upper() if ch.isalnum())


def hash_secret(value: str) -> str:
    return hashlib.sha256(value.encode()).hexdigest()


def code_hash(code: str) -> str:
    return hash_secret("team:" + normalize_code(code))


def check_admin_password(given: str, expected: str) -> bool:
    return bool(expected) and hmac.compare_digest(
        hashlib.sha256((given or "").encode()).digest(),
        hashlib.sha256(expected.encode()).digest(),
    )


def create_session(db, kind: str, team_id: str | None, member_id: int | None = None) -> str:
    token = secrets.token_urlsafe(32)
    hours = TEAM_SESSION_HOURS if kind == "team" else ADMIN_SESSION_HOURS
    db.execute("INSERT INTO sessions (token_hash, kind, team_id, expires_at) VALUES (?,?,?,?)",
                   (hash_secret(token), kind, team_id, time.time() + hours * 3600))
    if member_id is not None:
        db.execute("INSERT INTO member_sessions (token_hash, member_id) VALUES (?,?)",
                   (hash_secret(token), member_id))
    db.flush()
    return token


def lookup_session(db, token: str | None):
    if not token or len(token) > 200:
        return None
    row = db.one("SELECT * FROM sessions WHERE token_hash = ?", (hash_secret(token),))
    if row is None or row["expires_at"] < time.time():
        return None
    return row


def drop_session(db, token: str | None) -> None:
    if token:
        db.execute_now("DELETE FROM sessions WHERE token_hash = ?", (hash_secret(token),))


class RateLimiter:
    """Sliding-window limiter: at most `limit` events per `window` seconds per key."""

    def __init__(self, limit: int, window: float):
        self.limit = limit
        self.window = window
        self.events: dict[str, deque] = defaultdict(deque)

    def allow(self, key: str) -> bool:
        now = time.monotonic()
        q = self.events[key]
        while q and now - q[0] > self.window:
            q.popleft()
        if len(q) >= self.limit:
            return False
        q.append(now)
        if len(self.events) > 10000:  # bound memory under a flood of distinct keys
            for k in list(self.events)[:5000]:
                if not self.events[k]:
                    del self.events[k]
        return True
