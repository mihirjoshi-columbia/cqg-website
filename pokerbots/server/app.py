"""HTTP + WebSocket server: TV board, team page, admin console, uploads.

Run (behind Caddy on the event VM):
    uvicorn server.app:app --host 127.0.0.1 --port 8000 --proxy-headers \
        --forwarded-allow-ips 127.0.0.1

Security model
  * Teams sign in with a 128-bit access code (stored hashed); the admin
    with PB_ADMIN_PASSWORD. Both get an HttpOnly, SameSite=Strict session
    cookie.
  * Every state-changing request must carry the header `X-PB-Request: 1`.
    Browsers cannot add custom headers cross-origin without a CORS
    preflight (which this server never approves), so together with
    SameSite=Strict this blocks CSRF.
  * Pages build the DOM with textContent only; team names and bot logs are
    never interpreted as HTML. A strict CSP backs that up.
  * Bot code is never imported or executed by this process. It is parsed
    with `ast` (syntax check only) and then run in the sandbox.
"""

from __future__ import annotations

import ast
import asyncio
import contextlib
import csv
import hashlib
import hmac
import io
import json
import logging
import os
import re
import secrets
import time
import zipfile
from pathlib import Path

from fastapi import FastAPI, File, HTTPException, Request, Response, UploadFile, WebSocket
from fastapi.responses import FileResponse, JSONResponse, PlainTextResponse, RedirectResponse
from fastapi.staticfiles import StaticFiles
from starlette.websockets import WebSocketDisconnect

from pokerbots.runner import SandboxConfig

from . import auth
from .db import DB
from .exports import team_export
from .markets import balance, order_open, trade, trading_time_left
from .parameters import read_schema, validate_values
from .phases import Clock, load_schedule
from .smoke import smoke_test
from .tournament import Tournament, bot_dir

log = logging.getLogger("pokerbots.app")
logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")

ROOT = Path(__file__).resolve().parents[1]
WEB = ROOT / "web"
MAX_BOT_BYTES = 200 * 1024
TEAM_NAME_RE = re.compile(r"^[\w .,&'()!?+\-]{1,40}$", re.UNICODE)


class Settings:
    def __init__(self):
        self.data_dir = Path(os.environ.get("PB_DATA_DIR", ROOT / "data")).resolve()
        self.schedule = Path(os.environ.get("PB_SCHEDULE", ROOT / "schedules" / "two_day.yaml"))
        self.admin_password = os.environ.get("PB_ADMIN_PASSWORD", "")
        self.sandbox = SandboxConfig.from_env()
        self.allow_insecure = os.environ.get("PB_ALLOW_INSECURE_LOCAL") == "1"
        if len(self.admin_password) < 12:
            raise RuntimeError("Set PB_ADMIN_PASSWORD to at least 12 characters.")
        if self.sandbox.backend == "local" and not self.allow_insecure:
            raise RuntimeError("PB_BACKEND=local runs bots without a sandbox. Use PB_BACKEND=docker, "
                               "or set PB_ALLOW_INSECURE_LOCAL=1 for development only.")


class State:
    settings: Settings
    db: DB
    clock: Clock
    tournament: Tournament
    event_name: str
    kit: bytes
    tv_clients: set
    smoke_sem: asyncio.Semaphore
    # Teams share the venue's Wi-Fi (one public IP), so the team limit is
    # generous; 128-bit codes make guessing hopeless anyway. Admin is strict.
    login_limit = auth.RateLimiter(120, 60)
    room_limit = auth.RateLimiter(400, 60)
    admin_login_limit = auth.RateLimiter(10, 60)
    upload_limit = auth.RateLimiter(10, 60)
    admin_limit = auth.RateLimiter(120, 60)


S = State()


def build_starter_kit() -> bytes:
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as z:
        def add(path: Path, arc: str):
            z.write(path, f"pokerbots-starter/{arc}")
        for p in sorted((ROOT / "pokerbots").rglob("*.py")):
            add(p, str(p.relative_to(ROOT)))
        for p in sorted((ROOT / "bots" / "house").glob("*.py")):
            add(p, str(p.relative_to(ROOT)))
        add(ROOT / "bots" / "examples" / "my_bot.py", "my_bot.py")
        add(ROOT / "local_match.py", "local_match.py")
        add(ROOT / "RULES.md", "RULES.md")
    return buf.getvalue()


@contextlib.asynccontextmanager
async def lifespan(app: FastAPI):
    S.settings = Settings()
    S.settings.data_dir.mkdir(parents=True, exist_ok=True)
    S.db = DB(S.settings.data_dir / "pokerbots.db")
    S.event_name, phases = load_schedule(S.settings.schedule)
    S.clock = Clock(S.db, phases)
    S.tournament = Tournament(S.db, S.clock, S.settings.sandbox, S.event_name)
    S.kit = build_starter_kit()
    S.tv_clients = set()
    S.smoke_sem = asyncio.Semaphore(4)
    # versions stuck in "testing" from before a restart get re-tested
    for row in S.db.query("SELECT * FROM bot_versions WHERE status = 'testing'"):
        asyncio.create_task(run_smoke(row["id"]))
    tasks = [asyncio.create_task(S.tournament.run()), asyncio.create_task(tv_broadcaster()),
             asyncio.create_task(container_stats_loop())]
    log.info("PokerBots up: schedule=%s backend=%s phase=%s", S.settings.schedule,
             S.settings.sandbox.backend, S.clock.phase.key)
    try:
        yield
    finally:
        for t in tasks:
            t.cancel()
        await S.tournament.shutdown()
        S.db.flush()


app = FastAPI(lifespan=lifespan, docs_url=None, redoc_url=None, openapi_url=None)


@app.middleware("http")
async def security_headers(request: Request, call_next):
    if request.method in ("POST", "PUT", "DELETE", "PATCH"):
        if request.headers.get("x-pb-request") != "1":
            return JSONResponse({"error": "missing request header"}, status_code=403)
    response = await call_next(request)
    host = request.headers.get("host", "")
    response.headers["Content-Security-Policy"] = (
        "default-src 'self'; script-src 'self'; style-src 'self' https://fonts.googleapis.com; "
        "font-src https://fonts.gstatic.com; img-src 'self' data:; "
        f"connect-src 'self' wss://{host} ws://{host}; frame-ancestors 'none'; "
        "base-uri 'none'; form-action 'self'"
    )
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["Referrer-Policy"] = "no-referrer"
    response.headers["X-Frame-Options"] = "DENY"
    if request.url.path.startswith("/api/"):
        response.headers["Cache-Control"] = "no-store"
    return response


app.mount("/static", StaticFiles(directory=WEB / "static"), name="static")


# ------------------------------------------------------------------ helpers
def client_ip(request: Request) -> str:
    return request.client.host if request.client else "?"


def set_cookie(request: Request, response: Response, token: str, hours: int) -> None:
    response.set_cookie(auth.COOKIE, token, max_age=hours * 3600, httponly=True,
                        secure=request.url.scheme == "https", samesite="strict", path="/")


def require_team(request: Request):
    row = auth.lookup_session(S.db, request.cookies.get(auth.COOKIE))
    if row is None or row["kind"] != "team":
        raise HTTPException(401, "Sign in with your team code.")
    team = S.db.one("SELECT * FROM teams WHERE id = ?", (row["team_id"],))
    if team is None:
        raise HTTPException(401, "Team not found.")
    return team


def require_admin(request: Request):
    row = auth.lookup_session(S.db, request.cookies.get(auth.COOKIE))
    if row is None or row["kind"] != "admin":
        raise HTTPException(401, "Admin sign-in required.")
    if not S.admin_limit.allow("admin"):
        raise HTTPException(429, "Slow down.")
    return row


async def json_body(request: Request) -> dict:
    if int(request.headers.get("content-length") or 0) > 16 * 1024:
        raise HTTPException(413, "Request too large.")
    try:
        body = await request.json()
    except ValueError:
        raise HTTPException(400, "Expected JSON.") from None
    if not isinstance(body, dict):
        raise HTTPException(400, "Expected a JSON object.")
    return body


def version_row(row, *, team_view: bool = False) -> dict:
    report = json.loads(row["report"]) if row["report"] else None
    if report and team_view:
        issues = report.pop("variants", {})
        # Older smoke tests exercised the full engine and bots could print those test states.
        if any(key != "nlhe" for key in issues):
            report["log"] = ""
    author = S.db.one("SELECT member_id, display_name, source_ip FROM bot_uploaders WHERE version_id = ?",
                      (row["id"],))
    uploader = None if author is None else {"member_id": author["member_id"],
                                            "display_name": author["display_name"]}
    if uploader is not None and not team_view:
        uploader["source_ip"] = author["source_ip"]
    return {
        "uploader": uploader,
        "id": row["id"], "version_no": row["version_no"], "filename": row["filename"],
        "sha256": row["sha256"][:12], "size": row["size"], "phase_key": row["phase_key"],
        "status": row["status"], "counted": bool(row["counted"]),
        "uploaded_at": row["uploaded_at"],
        "report": report,
    }


def seated_finalist(team_id):
    return S.db.one(
        "SELECT 1 FROM standings WHERE phase_key = ? AND team_id = ? AND eliminated = 0",
        (S.clock.phase.key, team_id),
    ) is not None


def upload_allowance(team_id: str) -> dict:
    phase = S.clock.phase
    active = S.tournament.active_version(team_id)
    if not phase.uploads_open or S.clock.status == "finished":
        return {"allowed": False, "remaining": 0, "unlimited": False,
                "reason": "Uploads are closed during this phase."}
    if phase.type == "final_table" and not seated_finalist(team_id):
        return {"allowed": False, "remaining": 0, "unlimited": False,
                "reason": "Only seated finalists can upload during the Final Table."}
    if phase.uploads_unlimited or active is None:
        return {"allowed": True, "remaining": None, "unlimited": True, "reason": None,
                "counts": False}
    used = S.db.one("SELECT COUNT(*) AS n FROM bot_versions WHERE team_id = ? AND phase_key = ? "
                    "AND counted = 1", (team_id, phase.key))["n"]
    g = S.db.one("SELECT extra FROM upload_grants WHERE team_id = ? AND phase_key = ?",
                 (team_id, phase.key))
    remaining = (phase.updates or 0) + (g["extra"] if g else 0) - used
    return {"allowed": remaining > 0, "remaining": max(0, remaining), "unlimited": False,
            "counts": True,
            "reason": None if remaining > 0 else "You have used this phase's bot update."}


# --------------------------------------------------------------- pages
@app.get("/")
async def index():
    return FileResponse(WEB / "team.html")


@app.get("/team")
async def team_page():
    return FileResponse(WEB / "team.html")


@app.get("/tv")
async def tv_page():
    return FileResponse(WEB / "tv.html")


@app.get("/admin")
async def admin_page():
    return FileResponse(WEB / "admin.html")


@app.get("/rules")
async def rules():
    return PlainTextResponse((ROOT / "RULES.md").read_text(), media_type="text/markdown; charset=utf-8")


@app.get("/healthz")
async def healthz():
    return {"ok": True, "phase": S.clock.phase.key, "status": S.clock.status}


# ------------------------------------------------------------------- TV
@app.get("/api/tv")
async def tv_snapshot():
    return S.tournament.snapshot()


async def tv_broadcaster():
    while True:
        await asyncio.sleep(0.5)
        if not S.tv_clients:
            continue
        try:
            payload = json.dumps(S.tournament.snapshot(), separators=(",", ":"))
        except Exception:  # noqa: BLE001
            log.exception("snapshot failed")
            continue
        dead = []
        for ws in list(S.tv_clients):
            try:
                await asyncio.wait_for(ws.send_text(payload), 2)
            except Exception:  # noqa: BLE001
                dead.append(ws)
        for ws in dead:
            S.tv_clients.discard(ws)


@app.websocket("/ws/tv")
async def tv_ws(ws: WebSocket):
    if len(S.tv_clients) >= 200:
        await ws.close(code=1013)
        return
    await ws.accept()
    S.tv_clients.add(ws)
    try:
        await ws.send_text(json.dumps(S.tournament.snapshot(), separators=(",", ":")))
        while True:
            await ws.receive_text()  # we ignore anything sent; this detects disconnects
    except WebSocketDisconnect:
        pass
    except Exception:  # noqa: BLE001
        pass
    finally:
        S.tv_clients.discard(ws)


async def container_stats_loop():
    while True:
        await asyncio.sleep(15)
        with contextlib.suppress(Exception):
            await S.tournament.refresh_container_stats()


def display_name(raw):
    name = " ".join(raw.split()) if isinstance(raw, str) else ""
    if not name or len(name) > 60 or not name.isprintable():
        raise HTTPException(400, "Choose a display name of 1 to 60 characters.")
    return name


def create_team(raw_name):
    name = " ".join(raw_name.split()) if isinstance(raw_name, str) else ""
    if not TEAM_NAME_RE.fullmatch(name):
        raise HTTPException(400, "Team names are 1-40 letters, numbers, spaces and simple punctuation.")
    if S.db.one("SELECT 1 FROM teams WHERE name = ? COLLATE NOCASE", (name,)):
        raise HTTPException(409, "That team already exists. Choose it from the team list.")
    tid = "t" + secrets.token_hex(4)
    S.db.execute("INSERT INTO teams (id, name, code_hash, created_at) VALUES (?,?,?,?)",
                 (tid, name, auth.code_hash(auth.new_team_code()), time.time()))
    return tid, name


def team_session(request, team_id, member_id, **detail):
    token = auth.create_session(S.db, "team", team_id, member_id)
    response = JSONResponse({"ok": True, **detail})
    set_cookie(request, response, token, auth.TEAM_SESSION_HOURS)
    return response


def check_room_code(request, code):
    if not S.room_limit.allow(client_ip(request)):
        raise HTTPException(429, "Too many attempts. Wait a minute and try again.")
    room_code = S.db.get_kv("room_code")
    if S.clock.phase.type != "setup" or not room_code:
        raise HTTPException(403, "Room joining is closed. Ask the organizer for help.")
    if not isinstance(code, str) or not re.fullmatch(r"[0-9]{6}", code.strip()) or not hmac.compare_digest(
        room_code, code.strip()
    ):
        raise HTTPException(401, "That room code didn't match.")


@app.post("/api/team/room")
async def room_teams(request: Request):
    body = await json_body(request)
    check_room_code(request, body.get("code"))
    return {"teams": [dict(row) for row in S.db.query(
        "SELECT id, name FROM teams WHERE disabled = 0 ORDER BY name COLLATE NOCASE"
    )]}


@app.post("/api/team/room/join")
async def join_room(request: Request):
    body = await json_body(request)
    check_room_code(request, body.get("code"))
    session = auth.lookup_session(S.db, request.cookies.get(auth.COOKIE))
    if session:
        raise HTTPException(409, "You are already signed in on this browser.")
    name = display_name(body.get("display_name"))
    tid = body.get("team_id")
    action = body.get("action")
    if action == "create":
        tid, team_name = create_team(body.get("team_name"))
    elif action == "join" and isinstance(tid, str):
        team = S.db.one("SELECT name FROM teams WHERE id = ? AND disabled = 0", (tid,))
        if team is None:
            raise HTTPException(404, "That team is unavailable. Refresh the team list.")
        team_name = team["name"]
    else:
        raise HTTPException(400, "Choose a team to join or create.")
    recovery_code = auth.new_team_code()
    member_id = S.db.execute(
        "INSERT INTO team_members (team_id, code_hash, display_name) VALUES (?,?,?)",
        (tid, auth.code_hash(recovery_code), name)
    ).lastrowid
    if action == "create":
        S.db.execute("INSERT INTO team_uploaders (member_id) VALUES (?)", (member_id,))
    response = team_session(request, tid, member_id, team=team_name, recovery_code=recovery_code)
    if action == "create":
        S.tournament.reload_teams()
    return response


# ----------------------------------------------------------------- team
@app.post("/api/team/login")
async def team_login(request: Request):
    if not S.login_limit.allow("team:" + client_ip(request)):
        raise HTTPException(429, "Too many attempts. Wait a minute and try again.")
    body = await json_body(request)
    code = str(body.get("code", ""))[:64]
    hashed = auth.code_hash(code)
    member = S.db.one("SELECT * FROM team_members WHERE code_hash = ?", (hashed,))
    if member:
        team = S.db.one("SELECT * FROM teams WHERE id = ?", (member["team_id"],))
        if member["display_name"] is None:
            S.db.execute_now("UPDATE team_members SET display_name = ? WHERE id = ?",
                             (display_name(body.get("display_name")), member["id"]))
    else:
        team = S.db.one("SELECT * FROM teams WHERE code_hash = ?", (hashed,))
    if team is None:
        raise HTTPException(401, "That code didn't match a team.")
    return team_session(request, team["id"], member["id"] if member else None, team=team["name"])


@app.post("/api/logout")
async def logout(request: Request):
    auth.drop_session(S.db, request.cookies.get(auth.COOKIE))
    resp = JSONResponse({"ok": True})
    resp.delete_cookie(auth.COOKIE, path="/")
    return resp


def signed_in_member(request: Request):
    token = request.cookies.get(auth.COOKIE)
    return S.db.one(
        "SELECT m.id, m.display_name, u.member_id IS NOT NULL AS can_upload "
        "FROM team_members m JOIN member_sessions ms ON ms.member_id = m.id "
        "LEFT JOIN team_uploaders u ON u.member_id = m.id WHERE ms.token_hash = ?", (auth.hash_secret(token),)
    ) if token else None


def member_upload_allowance(team, member):
    allowance = upload_allowance(team["id"])
    if not allowance["allowed"]:
        return allowance
    if team["disabled"]:
        reason = "Your team is disabled. Talk to an organizer."
    elif not member or not member["can_upload"]:
        reason = "Ask an organizer to grant upload access to your personal account."
    else:
        return allowance
    return {"allowed": False, "remaining": 0, "unlimited": False, "reason": reason}


def parameters_editable(team, member):
    if team["disabled"] or S.clock.status == "finished":
        return False
    if S.clock.phase.type == "play":
        return True
    return (S.clock.phase.type == "final_table" and member is not None
            and bool(member["can_upload"]) and seated_finalist(team["id"]))


@app.get("/market")
async def market_page():
    return FileResponse(WEB / "market.html")


@app.get("/api/team/markets")
async def market_overview(request: Request):
    require_team(request)
    member = signed_in_member(request)
    if not member:
        raise HTTPException(403, "Sign in with a personal code to trade play credits.")
    mid = member["id"]
    phase = S.clock.phase
    markets = []
    for row in S.db.query("SELECT * FROM markets WHERE phase_key = ? OR payout_yes IS NOT NULL "
                          "ORDER BY id DESC", (phase.key,)):
        phase_info = S.clock.phase_by_key(row["phase_key"])
        market = {"id": row["id"], "table": row["table_no"], "label": phase_info.label if phase_info else row["phase_key"],
                  "current": row["phase_key"] == phase.key, "open": order_open(S.clock, row),
                  "payout_yes": row["payout_yes"], "holdings": {}, "offers": [],
                  "last_pot": row["last_pot"] if row["payout_yes"] is not None else None,
                  "threshold": row["threshold"]}
        for p in S.db.query("SELECT side, quantity FROM market_positions WHERE market_id = ? AND member_id = ?",
                            (row["id"], mid)):
            market["holdings"][p["side"]] = p["quantity"]
        if row["payout_yes"] is None:
            for offer in S.db.query("""
                SELECT o.id, o.side, o.price, o.member_id, m.display_name
                FROM market_offers o JOIN team_members m ON m.id = o.member_id
                WHERE o.market_id = ? AND o.status = 'open' ORDER BY o.price, o.id
            """, (row["id"],)):
                market["offers"].append({"id": offer["id"], "side": offer["side"], "price": offer["price"],
                                         "seller": offer["display_name"], "mine": offer["member_id"] == mid})
        markets.append(market)
    recent = [dict(row) for row in S.db.query("""
        SELECT o.side, o.price, o.member_id = ? AS sold, m.table_no
        FROM market_offers o JOIN markets m ON o.market_id = m.id
        WHERE o.status = 'filled' AND (o.member_id = ? OR o.buyer_id = ?) ORDER BY o.id DESC LIMIT 15
    """, (mid, mid, mid))]
    return {"credits": balance(S.db, mid), "markets": markets, "recent": recent,
            "trading_time_left": trading_time_left(S.clock)}


@app.post("/api/team/markets")
async def market_trade(request: Request):
    require_team(request)
    order = await json_body(request)
    member = signed_in_member(request)
    if not member:
        raise HTTPException(403, "Sign in with a personal code to trade play credits.")
    try:
        trade(S.db, S.clock, member["id"], order)
    except ValueError as e:
        raise HTTPException(400, str(e)) from None
    return {"ok": True}


@app.get("/api/team/me")
async def team_me(request: Request):
    team = require_team(request)
    tid = team["id"]
    versions = [version_row(r, team_view=True) for r in S.db.query(
        "SELECT * FROM bot_versions WHERE team_id = ? ORDER BY version_no DESC", (tid,))]
    phase = S.clock.phase
    e = S.tournament.entrants.get(tid) if S.tournament.loaded_phase == phase.key else None
    board = S.tournament.leaderboard()
    me = next((r for r in board if r["team_id"] == tid), None)
    live_log = ""
    if e and e.proc:
        live_log = e.proc.log_tail(20000)
    version = S.tournament.active_version(tid)
    version_id = version["id"] if version else None
    config = S.tournament.parameter_config(version_id)
    member = signed_in_member(request)
    config.update({
        "version": version["version_no"] if version else None,
        "applied_revision": e.parameter_revision if e and e.parameter_version == version_id else None,
        "editable": parameters_editable(team, member),
    })
    rounds = S.tournament.round_results()
    winning_rounds = {r["phase_key"]: [] for r in rounds}
    for r in rounds:
        if r["rank"] == 1:
            winning_rounds[r["phase_key"]].append(S.tournament.teams[r["team_id"]]["name"])
    results = []
    for r in rounds:
        if r["team_id"] != tid:
            continue
        rp = S.clock.phase_by_key(r["phase_key"])
        if rp and rp.type == "play":
            results.append({"key": rp.key, "label": rp.label, "pnl": r["pnl"], "rank": r["rank"],
                            "hands": r["hands"], "leaders": winning_rounds[rp.key],
                            "settled": (rp.key != S.tournament.loaded_phase or (
                                rp.key == phase.key and S.clock.status == "finished"
                                and not S.tournament.hand_in_progress()
                            ))})
    return {
        "display_name": member["display_name"] if member else None,
        "parameters": config,
        "rounds": results,
        "export_rounds": [{"key": p.key, "label": p.label} for p in S.clock.phases[:S.clock.index + 1] if p.plays],
        "team": {"id": tid, "name": team["name"], "disabled": bool(team["disabled"])},
        "phase": S.clock.public(),
        "uploads": member_upload_allowance(team, member),
        "versions": versions,
        "standing": me,
        "field_size": len(board),
        "stats": e.stats.summary() if e else None,
        "timing": e.counters.to_dict() if e else None,
        "live_log": live_log,
        "settings": {k: phase.settings[k] for k in ("small_blind", "big_blind", "starting_stack",
                                                    "max_rebuys", "time_limit")},
    }


@app.post("/api/team/parameters")
async def team_parameters(request: Request):
    body = await json_body(request)
    team = require_team(request)
    if not parameters_editable(team, signed_in_member(request)):
        raise HTTPException(403, "Final Table controls require a seated finalist's authorized uploader."
                            if S.clock.phase.type == "final_table" else
                            "Live parameters are available during play rounds.")
    version = S.tournament.active_version(team["id"])
    if not version or version["version_no"] != body.get("version"):
        raise HTTPException(409, "The active bot changed. Review its controls and try again.")
    config = S.tournament.parameter_config(version["id"])
    if config["revision"] != body.get("revision"):
        raise HTTPException(409, "A teammate updated the controls. Review their settings and try again.")
    if not config["schema"]:
        raise HTTPException(400, "This bot has no live parameters.")
    try:
        values = validate_values(config["schema"], body.get("values"))
    except ValueError as e:
        raise HTTPException(400, str(e)) from None
    if values != config["values"]:
        S.db.execute_now("INSERT INTO parameter_revisions (version_id, created_at, settings) VALUES (?,?,?)",
                         (version["id"], time.time(), json.dumps(values)))
    return {"ok": True}


@app.post("/api/team/upload")
async def team_upload(request: Request, file: UploadFile = File(...)):
    team = require_team(request)
    tid = team["id"]
    allowance = member_upload_allowance(team, signed_in_member(request))
    if not allowance["allowed"]:
        raise HTTPException(403, allowance["reason"])
    if not S.upload_limit.allow(tid):
        raise HTTPException(429, "Too many uploads. Wait a minute.")
    name = Path(file.filename or "bot.py").name
    if not name.endswith(".py"):
        raise HTTPException(400, "Upload a single .py file.")
    data = await file.read(MAX_BOT_BYTES + 1)
    if len(data) > MAX_BOT_BYTES:
        raise HTTPException(413, "Bot files are limited to 200 KB.")
    if b"\x00" in data:
        raise HTTPException(400, "That file contains binary data.")
    try:
        source = data.decode("utf-8")
    except UnicodeDecodeError:
        raise HTTPException(400, "The file must be UTF-8 text.") from None

    def check_source():
        try:
            return read_schema(ast.parse(source, filename=name)), None
        except SyntaxError as e:
            return None, f"Syntax error on line {e.lineno}: {e.msg}"
        except (RecursionError, MemoryError, TypeError):
            return None, "Could not parse the bot's live parameter declaration."
        except ValueError as e:
            return None, str(e)

    schema, err = await asyncio.to_thread(check_source)
    if err:
        raise HTTPException(400, err)
    team = require_team(request)
    member = signed_in_member(request)
    allowance = member_upload_allowance(team, member)
    if not allowance["allowed"]:
        raise HTTPException(403, allowance["reason"])

    if S.db.one("SELECT 1 FROM bot_versions WHERE team_id = ? AND status = 'testing'", (tid,)):
        raise HTTPException(409, "Your previous upload is still being tested.")

    sha = hashlib.sha256(data).hexdigest()
    no = (S.db.one("SELECT MAX(version_no) AS n FROM bot_versions WHERE team_id = ?",
                   (tid,))["n"] or 0) + 1
    d = bot_dir(S.settings.data_dir, tid)
    os.chmod(d, 0o755)
    path = d / f"v{no}-{sha[:8]}.py"
    path.write_bytes(data)
    os.chmod(path, 0o644)
    with S.db.atomic():
        cur = S.db.execute(
            "INSERT INTO bot_versions (team_id, version_no, filename, sha256, path, size, phase_key, "
            "status, uploaded_at) VALUES (?,?,?,?,?,?,?, 'testing', ?)",
            (tid, no, name[:100], sha, str(path), len(data), S.clock.phase.key, time.time()))
        vid = cur.lastrowid
        S.db.execute("INSERT INTO bot_uploaders (version_id, member_id, display_name, source_ip) VALUES (?,?,?,?)",
                     (vid, member["id"], member["display_name"], client_ip(request)))
    if schema:
        S.db.set_kv(f"parameters:{vid}", schema)
    S.db.flush()
    asyncio.create_task(run_smoke(vid))
    return {"ok": True, "version_no": no, "status": "testing"}


async def run_smoke(version_id: int) -> None:
    row = S.db.one("SELECT * FROM bot_versions WHERE id = ?", (version_id,))
    if row is None:
        return
    async with S.smoke_sem:
        try:
            report = await smoke_test(row["path"], S.settings.sandbox, f"{row['team_id']}-{row['version_no']}",
                                      time_limit=S.clock.phase.settings["time_limit"],
                                      parameters=S.tournament.parameter_config(version_id)["values"],
                                      variants=S.clock.phase.variants)
        except Exception as e:  # noqa: BLE001
            log.exception("smoke test crashed")
            report = {"passed": False, "reason": f"Test harness error: {type(e).__name__}", "log": ""}
    tid = row["team_id"]
    if not S.db.one("SELECT 1 FROM bot_versions WHERE id = ? AND status = 'testing'", (version_id,)):
        return
    if not S.db.one("SELECT 1 FROM bot_uploaders a JOIN team_uploaders u ON u.member_id = a.member_id "
                    "JOIN teams t ON t.id = ? AND t.disabled = 0 WHERE a.version_id = ?", (tid, version_id)):
        report["reason"] = "Upload access is no longer available for this submission."
        S.db.execute_now("UPDATE bot_versions SET status = 'rejected', report = ? WHERE id = ?",
                         (json.dumps(report), version_id))
        return
    if not report["passed"]:
        S.db.execute_now("UPDATE bot_versions SET status = 'failed', report = ? WHERE id = ?",
                         (json.dumps(report), version_id))
        return
    allowance = upload_allowance(tid)
    if row["phase_key"] != S.clock.phase.key or not allowance["allowed"]:
        report["reason"] = ("The round changed while your bot was being tested. Upload again in the current round."
                            if row["phase_key"] != S.clock.phase.key else allowance["reason"])
        S.db.execute_now("UPDATE bot_versions SET status = 'rejected', report = ? WHERE id = ?",
                         (json.dumps(report), version_id))
        return
    counted = 1 if allowance.get("counts") else 0
    S.db.execute("UPDATE bot_versions SET status = 'retired' WHERE team_id = ? AND status = 'active'",
                 (tid,))
    S.db.execute_now("UPDATE bot_versions SET status = 'active', counted = ?, report = ? WHERE id = ?",
                     (counted, json.dumps(report), version_id))
    S.tournament.activate_version(tid, S.db.one("SELECT * FROM bot_versions WHERE id = ?",
                                                 (version_id,)))


@app.get("/api/team/hands")
async def team_hands(request: Request, limit: int = 30, before: int | None = None):
    team = require_team(request)
    tid = team["id"]
    limit = max(1, min(limit, 100))
    q = ("SELECT h.* FROM hand_players hp JOIN hands h ON h.id = hp.hand_id WHERE hp.team_id = ? "
         + ("AND h.id < ? " if before else "") + "ORDER BY h.id DESC LIMIT ?")
    params = (tid, before, limit) if before else (tid, limit)
    out = []
    for row in S.db.query(q, params):
        d = DB.hand_data(row)
        res = d["result"]
        out.append({
            "id": row["id"], "phase": row["phase_key"], "table": row["table_no"],
            "variant": row["variant"], "at": row["created_at"],
            "my_hole": d["holes"].get(tid), "my_discard": (d.get("discards") or {}).get(tid),
            "board": res["board"], "showdown": res["showdown"],
            "configuration": d.get("versions", {}).get(tid),
            "players": [{"team_id": p["team_id"],
                         "name": S.tournament.teams.get(p["team_id"], {}).get("name", p["team_id"]),
                         "delta": p["delta"], "shown": p["shown"], "hand_name": p["hand_name"],
                         "folded": p["folded"]} for p in res["players"]],
            "history": res["history"],
        })
    return {"hands": out}


@app.get("/api/team/export")
async def export_team(request: Request, phase: str | None = None, summary: bool = False):
    team = require_team(request)
    phases = {p.key: (p.settings["big_blind"], p.label)
              for p in S.clock.phases[:S.clock.index + 1]}
    if phase is not None and phase not in phases:
        raise HTTPException(400, "Unknown round.")
    S.db.flush()
    data = await asyncio.to_thread(team_export, S.db.path, team["id"], phases, phase, summary)
    filename = "pokerbots-rounds.csv" if summary else "pokerbots-data.zip"
    return Response(data, media_type="text/csv" if summary else "application/zip",
                    headers={"Content-Disposition": f'attachment; filename="{filename}"'})


@app.get("/api/team/starter-kit")
async def starter_kit(request: Request):
    require_team(request)
    return Response(S.kit, media_type="application/zip",
                    headers={"Content-Disposition": 'attachment; filename="pokerbots-starter.zip"'})


# ----------------------------------------------------------------- admin
@app.post("/api/admin/login")
async def admin_login(request: Request):
    if not S.admin_login_limit.allow(client_ip(request)):
        raise HTTPException(429, "Too many attempts. Wait a minute.")
    body = await json_body(request)
    if not auth.check_admin_password(str(body.get("password", "")), S.settings.admin_password):
        S.db.audit(client_ip(request), "admin_login_failed")
        raise HTTPException(401, "Wrong password.")
    token = auth.create_session(S.db, "admin", None)
    S.db.audit(client_ip(request), "admin_login")
    resp = JSONResponse({"ok": True})
    set_cookie(request, resp, token, auth.ADMIN_SESSION_HOURS)
    return resp


def team_admin_row(tid: str, team: dict, board_by_id: dict) -> dict:
    t = S.tournament
    e = t.entrants.get(tid) if t.loaded_phase else None
    active = t.active_version(tid)
    container = None
    if e and e.proc and e.proc.container_name:
        container = t.container_stats.get(e.proc.container_name)
    return {
        "team_id": tid, "name": team["name"], "disabled": team["disabled"],
        "standing": board_by_id.get(tid),
        "active_version": active["version_no"] if active else None,
        "stats": e.stats.summary() if e else None,
        "timing": e.counters.to_dict() if e else None,
        "container": container,
        "uploads": upload_allowance(tid),
    }


@app.get("/api/admin/overview")
async def admin_overview(request: Request):
    require_admin(request)
    t = S.tournament
    board = t.leaderboard()
    by_id = {r["team_id"]: r for r in board}
    joined = {row["team_id"]: row["n"] for row in S.db.query(
        "SELECT team_id, COUNT(*) AS n FROM team_members WHERE display_name IS NOT NULL GROUP BY team_id"
    )}
    return {
        "room_code": S.db.get_kv("room_code") if S.clock.phase.type == "setup" else None,
        "event": S.event_name,
        "phase": S.clock.public(organizer=True),
        "phases": [dict(p.public(), current=(i == S.clock.index)) for i, p in enumerate(S.clock.phases)],
        "backend": S.settings.sandbox.backend,
        "teams": [team_admin_row(tid, team, by_id) | {"joined": joined.get(tid, 0)}
                  for tid, team in t.teams.items()],
        "leaderboard": board,
        "tables": t.tables_view(show_hole=True),
        "final_results": t.final_results(),
        "testing": [version_row(r) | {"team_id": r["team_id"]} for r in S.db.query(
            "SELECT * FROM bot_versions WHERE status = 'testing'")],
    }


@app.get("/api/admin/teams/{tid}")
async def admin_team(request: Request, tid: str):
    require_admin(request)
    t = S.tournament
    team = S.db.one("SELECT * FROM teams WHERE id = ?", (tid,))
    if team is None:
        raise HTTPException(404, "No such team.")
    e = t.entrants.get(tid) if t.loaded_phase else None
    standings = []
    for r in S.db.query("SELECT * FROM standings WHERE team_id = ?", (tid,)):
        standings.append({"phase": r["phase_key"], "pnl": r["stack"] - r["buyins"],
                          "stack": r["stack"], "rebuys": r["rebuys"], "hands": r["hands"],
                          "eliminated": bool(r["eliminated"]),
                          "stats": json.loads(r["stats"])})
    grants = {r["phase_key"]: r["extra"] for r in S.db.query(
        "SELECT * FROM upload_grants WHERE team_id = ?", (tid,))}
    return {
        "team": {"id": tid, "name": team["name"], "disabled": bool(team["disabled"])},
        "versions": [version_row(r) for r in S.db.query(
            "SELECT * FROM bot_versions WHERE team_id = ? ORDER BY version_no DESC", (tid,))],
        "live": None if e is None else {
            "status": t.entrant_status(e), "stack": e.stack, "pnl": e.pnl, "rebuys": e.rebuys,
            "table": e.table_no, "version": e.version_no, "series": e.series[-400:],
            "stats": e.stats.summary(), "timing": e.counters.to_dict(),
            "log": e.proc.log_tail() if e.proc else "",
            "pending_version": e.next_proc[2] if e.next_proc else None,
            "container": t.container_stats.get(e.proc.container_name) if e.proc and e.proc.container_name else None,
        },
        "members": [dict(row) for row in S.db.query(
            "SELECT m.id, m.display_name, u.member_id IS NOT NULL AS can_upload "
            "FROM team_members m LEFT JOIN team_uploaders u ON m.id = u.member_id "
            "WHERE m.team_id = ? ORDER BY m.id", (tid,))],
        "standings": standings,
        "grants": grants,
        "uploads": upload_allowance(tid),
    }


@app.post("/api/admin/room")
async def admin_room(request: Request):
    require_admin(request)
    body = await json_body(request)
    action = body.get("action")
    if action == "close":
        S.db.set_kv("room_code", None)
    elif action == "open" and S.clock.phase.type == "setup":
        if not S.db.get_kv("room_code"):
            S.db.set_kv("room_code", f"{secrets.randbelow(1_000_000):06d}")
    else:
        raise HTTPException(400, "Room joining can only open during setup.")
    return {"ok": True}


@app.post("/api/admin/teams")
async def admin_create_team(request: Request):
    require_admin(request)
    body = await json_body(request)
    count = body.get("members", 1)
    if type(count) is not int or not 1 <= count <= 30:
        raise HTTPException(400, "Generate between 1 and 30 member codes.")
    tid, name = create_team(body.get("name"))
    codes = [auth.new_team_code() for _ in range(count)]
    for code in codes:
        S.db.execute("INSERT INTO team_members (team_id, code_hash) VALUES (?,?)",
                     (tid, auth.code_hash(code)))
    S.db.audit("admin", "create_team", {"team_id": tid, "name": name})
    S.tournament.reload_teams()
    return {"team_id": tid, "name": name, "code": codes[0], "codes": codes}


@app.post("/api/admin/teams/{tid}/action")
async def admin_team_action(request: Request, tid: str):
    require_admin(request)
    body = await json_body(request)
    action = body.get("action")
    team = S.db.one("SELECT * FROM teams WHERE id = ?", (tid,))
    if team is None:
        raise HTTPException(404, "No such team.")
    t = S.tournament
    result: dict = {"ok": True}
    if action == "disable":
        S.db.execute_now("UPDATE teams SET disabled = 1 WHERE id = ?", (tid,))
    elif action == "enable":
        S.db.execute_now("UPDATE teams SET disabled = 0 WHERE id = ?", (tid,))
    elif action == "grant_upload":
        S.db.execute_now(
            "INSERT INTO upload_grants (team_id, phase_key, extra) VALUES (?, ?, 1) "
            "ON CONFLICT(team_id, phase_key) DO UPDATE SET extra = extra + 1",
            (tid, S.clock.phase.key))
    elif action == "member_code":
        code = auth.new_team_code()
        S.db.execute_now("INSERT INTO team_members (team_id, code_hash) VALUES (?,?)",
                         (tid, auth.code_hash(code)))
        result["code"] = code
    elif action in ("allow_member_upload", "deny_member_upload", "rotate_member_code", "revoke_member"):
        member_id = body.get("member_id")
        if type(member_id) is not int or not 0 < member_id < 2**63:
            raise HTTPException(400, "Choose a team member.")
        member = S.db.one("SELECT id, display_name FROM team_members WHERE team_id = ? AND id = ?", (tid, member_id))
        if member is None:
            raise HTTPException(404, "That member is unavailable.")
        if action == "allow_member_upload":
            if not member["display_name"]:
                raise HTTPException(400, "The member must sign in before you grant upload access.")
            S.db.execute("INSERT OR IGNORE INTO team_uploaders (member_id) VALUES (?)", (member_id,))
        else:
            S.db.execute("UPDATE bot_versions SET status = 'rejected', report = ? WHERE status = 'testing' "
                         "AND id IN (SELECT version_id FROM bot_uploaders WHERE member_id = ?)",
                         (json.dumps({"passed": False, "reason": "The uploader's access changed."}), member_id))
        if action == "deny_member_upload":
            S.db.execute("DELETE FROM team_uploaders WHERE member_id = ?", (member_id,))
        elif action in ("rotate_member_code", "revoke_member"):
            S.db.execute("DELETE FROM sessions WHERE token_hash IN "
                         "(SELECT token_hash FROM member_sessions WHERE member_id = ?)", (member_id,))
            if action == "rotate_member_code":
                code = auth.new_team_code()
                S.db.execute("UPDATE team_members SET code_hash = ? WHERE id = ?", (auth.code_hash(code), member_id))
                result["code"] = code
            else:
                S.db.execute("DELETE FROM team_members WHERE id = ?", (member_id,))
        S.db.audit("admin", action, {"team_id": tid, "member_id": member_id})
        return result
    elif action == "new_code":
        code = auth.new_team_code()
        S.db.execute_now("UPDATE teams SET code_hash = ? WHERE id = ?", (auth.code_hash(code), tid))
        S.db.execute_now("DELETE FROM sessions WHERE team_id = ? AND token_hash NOT IN "
                         "(SELECT token_hash FROM member_sessions)", (tid,))
        result["code"] = code
    elif action == "rollback":
        prev = S.db.one("SELECT * FROM bot_versions WHERE team_id = ? AND status = 'retired' "
                        "ORDER BY version_no DESC LIMIT 1", (tid,))
        if prev is None:
            raise HTTPException(400, "No earlier working version to roll back to.")
        S.db.execute("UPDATE bot_versions SET status = 'retired' WHERE team_id = ? AND status = 'active'",
                     (tid,))
        S.db.execute_now("UPDATE bot_versions SET status = 'active' WHERE id = ?", (prev["id"],))
        t.activate_version(tid, S.db.one("SELECT * FROM bot_versions WHERE id = ?", (prev["id"],)))
        result["version_no"] = prev["version_no"]
    elif action == "restart_bot":
        e = t.entrants.get(tid)
        if e and e.proc and t.loaded_phase:
            phase = S.clock.phase
            t._schedule_restart(e, phase)
    else:
        raise HTTPException(400, "Unknown action.")
    S.db.audit("admin", action, {"team_id": tid})
    t.reload_teams()
    return result


@app.post("/api/admin/phase")
async def admin_phase(request: Request):
    require_admin(request)
    body = await json_body(request)
    action = body.get("action")
    c = S.clock
    if action == "start":
        c.start()
    elif action == "pause":
        c.pause()
    elif action == "resume":
        c.resume()
    elif action == "advance":
        if c.phase.type == "setup":
            S.db.set_kv("room_code", None)
        c.finish()
        c.advance()
    elif action == "extend":
        try:
            minutes = float(body.get("minutes", 5))
        except (TypeError, ValueError):
            raise HTTPException(400, "minutes must be a number") from None
        if not -60 <= minutes <= 120:
            raise HTTPException(400, "Extend by -60 to 120 minutes.")
        if minutes > 0 and c.phase.settings["prediction_market"] and c.phase.type == "play" \
                and (c.status == "finished" or trading_time_left(c) == 0):
            raise HTTPException(409, "This round cannot be extended after prediction trading closes.")
        if c.status == "finished" and c.phase.settings["prediction_market"] and c.phase.type == "play":
            raise HTTPException(409, "This prediction-market round has finished.")
        c.extend(minutes)
    elif action == "reseat":
        S.tournament.request_reseat()
    else:
        raise HTTPException(400, "Unknown action.")
    S.db.audit("admin", "phase_" + action, {"phase": c.phase.key})
    return {"ok": True, "phase": c.public(organizer=True)}


@app.get("/api/admin/hands")
async def admin_hands(request: Request, team_id: str | None = None, phase: str | None = None,
                      limit: int = 50, before: int | None = None):
    require_admin(request)
    limit = max(1, min(limit, 200))
    where, params = [], []
    if team_id:
        where.append("h.id IN (SELECT hand_id FROM hand_players WHERE team_id = ?)")
        params.append(team_id)
    if phase:
        where.append("h.phase_key = ?")
        params.append(phase)
    if before:
        where.append("h.id < ?")
        params.append(before)
    sql = ("SELECT h.* FROM hands h " + ("WHERE " + " AND ".join(where) if where else "")
           + " ORDER BY h.id DESC LIMIT ?")
    out = []
    for row in S.db.query(sql, params + [limit]):
        d = DB.hand_data(row)
        out.append({"id": row["id"], "hand_key": row["hand_key"], "phase": row["phase_key"],
                    "table": row["table_no"], "variant": row["variant"], "at": row["created_at"],
                    "holes": d["holes"], "discards": d.get("discards"), "result": d["result"],
                    "start_stacks": d.get("start_stacks")})
    return {"hands": out}


@app.get("/api/admin/export.csv")
async def admin_export(request: Request):
    require_admin(request)
    t = S.tournament
    phases = [p for p in S.clock.phases if p.plays]
    rows = {r["team_id"] + "|" + r["phase_key"]: r for r in S.db.query("SELECT * FROM standings")}
    cum = t.cumulative()
    final = {r["team_id"]: r for r in (t.final_results() or [])}
    buf = io.StringIO()
    w = csv.writer(buf)
    w.writerow(["team_id", "team", "cumulative_pnl"] + [f"{p.key}_pnl" for p in phases]
               + ["final_place", "final_chips"])
    for tid, team in sorted(t.teams.items(), key=lambda kv: cum.get(kv[0], 0), reverse=True):
        line = [tid, team["name"], cum.get(tid, 0)]
        for p in phases:
            r = rows.get(tid + "|" + p.key)
            line.append("" if r is None else r["stack"] - r["buyins"])
        f = final.get(tid)
        line += [f["place"] if f else "", f["stack"] if f else ""]
        w.writerow(line)
    return Response(buf.getvalue(), media_type="text/csv",
                    headers={"Content-Disposition": 'attachment; filename="pokerbots-results.csv"'})


@app.exception_handler(HTTPException)
async def http_error(request: Request, exc: HTTPException):
    return JSONResponse({"error": exc.detail}, status_code=exc.status_code)


@app.get("/favicon.ico")
async def favicon():
    return RedirectResponse("/static/favicon.svg")
