"""SQLite persistence. One file, WAL mode, written only by the server process.

Hand histories are zlib-compressed JSON; everything the TV and admin pages
show live comes from memory, so the database is for recovery, history and
the final export.
"""

from __future__ import annotations

from contextlib import contextmanager
import json
import sqlite3
import time
import zlib
from pathlib import Path

SCHEMA = """
CREATE TABLE IF NOT EXISTS teams (
    id          TEXT PRIMARY KEY,
    name        TEXT NOT NULL UNIQUE,
    code_hash   TEXT NOT NULL UNIQUE,
    disabled    INTEGER NOT NULL DEFAULT 0,
    created_at  REAL NOT NULL
);
CREATE TABLE IF NOT EXISTS bot_versions (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    team_id     TEXT NOT NULL REFERENCES teams(id),
    version_no  INTEGER NOT NULL,
    filename    TEXT NOT NULL,
    sha256      TEXT NOT NULL,
    path        TEXT NOT NULL,
    size        INTEGER NOT NULL,
    phase_key   TEXT NOT NULL,
    status      TEXT NOT NULL,      -- testing | failed | active | retired | rejected
    counted     INTEGER NOT NULL DEFAULT 0,  -- used one of the phase's updates
    report      TEXT,               -- smoke test report (JSON)
    uploaded_at REAL NOT NULL,
    UNIQUE (team_id, version_no)
);
CREATE TABLE IF NOT EXISTS upload_grants (
    team_id     TEXT NOT NULL,
    phase_key   TEXT NOT NULL,
    extra       INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (team_id, phase_key)
);
CREATE TABLE IF NOT EXISTS parameter_revisions (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    version_id  INTEGER NOT NULL REFERENCES bot_versions(id),
    created_at  REAL NOT NULL,
    settings    TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS parameter_version ON parameter_revisions (version_id, id);
CREATE TABLE IF NOT EXISTS standings (
    phase_key   TEXT NOT NULL,
    team_id     TEXT NOT NULL,
    stack       INTEGER NOT NULL,
    buyins      INTEGER NOT NULL,
    rebuys      INTEGER NOT NULL,
    eliminated  INTEGER NOT NULL DEFAULT 0,
    eliminated_order INTEGER,
    hands       INTEGER NOT NULL DEFAULT 0,
    stats       TEXT NOT NULL DEFAULT '{}',
    series      TEXT NOT NULL DEFAULT '[]',
    updated_at  REAL NOT NULL,
    PRIMARY KEY (phase_key, team_id)
);
CREATE TABLE IF NOT EXISTS hands (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    hand_key    TEXT NOT NULL,
    phase_key   TEXT NOT NULL,
    table_no    INTEGER NOT NULL,
    variant     TEXT NOT NULL,
    created_at  REAL NOT NULL,
    data        BLOB NOT NULL
);
CREATE TABLE IF NOT EXISTS hand_players (
    hand_id     INTEGER NOT NULL,
    team_id     TEXT NOT NULL,
    delta       INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS hand_players_team ON hand_players (team_id, hand_id);
CREATE TABLE IF NOT EXISTS sessions (
    token_hash  TEXT PRIMARY KEY,
    kind        TEXT NOT NULL,       -- team | admin
    team_id     TEXT,
    expires_at  REAL NOT NULL
);
CREATE TABLE IF NOT EXISTS team_members (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    team_id     TEXT NOT NULL REFERENCES teams(id),
    code_hash   TEXT NOT NULL UNIQUE,
    display_name TEXT
);
CREATE TABLE IF NOT EXISTS member_sessions (
    token_hash  TEXT PRIMARY KEY REFERENCES sessions(token_hash) ON DELETE CASCADE,
    member_id   INTEGER NOT NULL REFERENCES team_members(id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS team_uploaders (
    member_id INTEGER PRIMARY KEY REFERENCES team_members(id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS bot_uploaders (
    version_id   INTEGER PRIMARY KEY REFERENCES bot_versions(id) ON DELETE CASCADE,
    member_id    INTEGER NOT NULL,
    display_name TEXT NOT NULL,
    source_ip    TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS market_wallets (
    member_id INTEGER PRIMARY KEY,
    credits INTEGER NOT NULL DEFAULT 1000
);
CREATE TABLE IF NOT EXISTS markets (
    id INTEGER PRIMARY KEY,
    phase_key TEXT NOT NULL,
    table_no INTEGER NOT NULL,
    last_pot INTEGER,
    threshold INTEGER NOT NULL,
    payout_yes INTEGER,
    UNIQUE (phase_key, table_no)
);
CREATE TABLE IF NOT EXISTS market_positions (
    market_id INTEGER NOT NULL REFERENCES markets(id),
    member_id INTEGER NOT NULL REFERENCES market_wallets(member_id),
    side TEXT NOT NULL,
    quantity INTEGER NOT NULL,
    PRIMARY KEY (market_id, member_id, side)
);
CREATE TABLE IF NOT EXISTS market_offers (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    market_id INTEGER NOT NULL REFERENCES markets(id),
    member_id INTEGER NOT NULL REFERENCES market_wallets(member_id),
    side TEXT NOT NULL,
    price INTEGER NOT NULL,
    status TEXT NOT NULL DEFAULT 'open',
    buyer_id INTEGER REFERENCES market_wallets(member_id)
);
CREATE INDEX IF NOT EXISTS market_offer_status ON market_offers (market_id, status);
CREATE TABLE IF NOT EXISTS kv (
    key         TEXT PRIMARY KEY,
    value       TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS audit (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    at          REAL NOT NULL,
    actor       TEXT NOT NULL,
    action      TEXT NOT NULL,
    detail      TEXT
);
"""


class DB:
    def __init__(self, path: str | Path):
        self.path = str(path)
        Path(self.path).parent.mkdir(parents=True, exist_ok=True)
        self.conn = sqlite3.connect(self.path, isolation_level=None, check_same_thread=False)
        self.conn.row_factory = sqlite3.Row
        self.conn.execute("PRAGMA journal_mode=WAL")
        self.conn.execute("PRAGMA synchronous=NORMAL")
        self.conn.execute("PRAGMA foreign_keys=ON")
        self.conn.executescript(SCHEMA)
        self._in_tx = False
        self._last_commit = time.monotonic()

    # Writes from the game loop are batched into one transaction and
    # committed by `flush()` (called on a timer) to keep per-hand cost low.
    def _begin(self):
        if not self._in_tx:
            self.conn.execute("BEGIN")
            self._in_tx = True

    def flush(self):
        if self._in_tx:
            self.conn.execute("COMMIT")
            self._in_tx = False
            self._last_commit = time.monotonic()

    @contextmanager
    def atomic(self):
        """Roll back one operation without discarding previously batched writes."""
        self._begin()
        self.conn.execute("SAVEPOINT operation")
        try:
            yield
        except BaseException:
            self.conn.execute("ROLLBACK TO operation")
            raise
        finally:
            self.conn.execute("RELEASE operation")

    def execute(self, sql, params=()):
        self._begin()
        return self.conn.execute(sql, params)

    def execute_now(self, sql, params=()):
        """Write and commit immediately (admin actions, uploads)."""
        cur = self.execute(sql, params)
        self.flush()
        return cur

    def query(self, sql, params=()) -> list[sqlite3.Row]:
        return self.conn.execute(sql, params).fetchall()

    def one(self, sql, params=()):
        return self.conn.execute(sql, params).fetchone()

    # ------------------------------------------------------------------ kv
    def get_kv(self, key: str, default=None):
        row = self.one("SELECT value FROM kv WHERE key = ?", (key,))
        return json.loads(row["value"]) if row else default

    def set_kv(self, key: str, value) -> None:
        self.execute_now(
            "INSERT INTO kv (key, value) VALUES (?, ?) "
            "ON CONFLICT(key) DO UPDATE SET value = excluded.value",
            (key, json.dumps(value)),
        )

    def audit(self, actor: str, action: str, detail=None) -> None:
        self.execute_now("INSERT INTO audit (at, actor, action, detail) VALUES (?, ?, ?, ?)",
                         (time.time(), actor, action, json.dumps(detail) if detail else None))

    # --------------------------------------------------------------- hands
    def insert_hand(self, hand_key: str, phase_key: str, table_no: int, variant: str,
                    data: dict, deltas: list[tuple[str, int]]) -> int:
        blob = zlib.compress(json.dumps(data, separators=(",", ":")).encode(), 6)
        cur = self.execute(
            "INSERT INTO hands (hand_key, phase_key, table_no, variant, created_at, data) "
            "VALUES (?, ?, ?, ?, ?, ?)",
            (hand_key, phase_key, table_no, variant, time.time(), blob),
        )
        hid = cur.lastrowid
        self.conn.executemany("INSERT INTO hand_players (hand_id, team_id, delta) VALUES (?, ?, ?)",
                              [(hid, t, d) for t, d in deltas])
        return hid

    @staticmethod
    def hand_data(row) -> dict:
        return json.loads(zlib.decompress(row["data"]))

    def save_standing(self, phase_key: str, e) -> None:
        self.execute(
            "INSERT INTO standings (phase_key, team_id, stack, buyins, rebuys, eliminated, "
            "eliminated_order, hands, stats, series, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?) "
            "ON CONFLICT(phase_key, team_id) DO UPDATE SET stack=excluded.stack, "
            "buyins=excluded.buyins, rebuys=excluded.rebuys, eliminated=excluded.eliminated, "
            "eliminated_order=excluded.eliminated_order, hands=excluded.hands, "
            "stats=excluded.stats, series=excluded.series, updated_at=excluded.updated_at",
            (phase_key, e.team_id, e.stack, e.buyins, e.rebuys, int(e.eliminated),
             e.eliminated_order, e.hands, json.dumps(e.stats.to_dict()),
             json.dumps(e.series[-200:]), time.time()),
        )
