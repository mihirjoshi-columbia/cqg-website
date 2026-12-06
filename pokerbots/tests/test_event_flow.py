import asyncio
import csv
import io
import time
import zipfile
from pathlib import Path

import httpx
import pytest

from server.app import app


ROOT = Path(__file__).resolve().parents[1]
HEADERS = {"X-PB-Request": "1"}
BOT = b"""
from pokerbots import Bot, Call, Check, Raise

LIVE_PARAMETERS = {"raise": {"type": "boolean", "default": False}}

class TestBot(Bot):
    def get_action(self, state):
        if state.parameters["raise"] and state.can_raise:
            return Raise(state.min_raise_to)
        return Check() if state.can_check else Call()
"""


async def wait_for(client, path, select):
    deadline = time.monotonic() + 10
    while time.monotonic() < deadline:
        result = select((await client.get(path)).json())
        if result:
            return result
        await asyncio.sleep(0.1)
    raise AssertionError(f"Timed out waiting for {path}")


@pytest.mark.asyncio
async def test_members_settings_exports_and_round_reset(monkeypatch, tmp_path):
    monkeypatch.setenv("PB_ADMIN_PASSWORD", "test-admin-password")
    monkeypatch.setenv("PB_DATA_DIR", str(tmp_path))
    schedule = tmp_path / "schedule.yaml"
    source = (ROOT / "schedules" / "two_day.yaml").read_text()
    assert "decision_seconds: [0.07143, 0.28571]" in source
    schedule.write_text(source.replace("decision_seconds: [0.07143, 0.28571]", "decision_seconds: null"))
    monkeypatch.setenv("PB_SCHEDULE", str(schedule))
    monkeypatch.setenv("PB_BACKEND", "local")
    monkeypatch.setenv("PB_ALLOW_INSECURE_LOCAL", "1")

    def client():
        return httpx.AsyncClient(transport=httpx.ASGITransport(app=app),
                                 base_url="http://test", headers=HEADERS)

    async with app.router.lifespan_context(app), client() as admin, client() as team, \
            client() as teammate, client() as opponent:
        assert (await admin.post("/api/admin/login", json={"password": "test-admin-password"})).is_success
        roster = (await admin.post("/api/admin/teams", json={"name": "Team A", "members": 2})).json()
        other = (await admin.post("/api/admin/teams", json={"name": "Team B"})).json()
        team_id = roster["team_id"]
        for person, code, name in zip(
            (team, teammate, opponent), (*roster["codes"], other["code"]),
            ("Ace 🃏", "Ace 🃏", "Captain"),
        ):
            assert (await person.post("/api/team/login", json={"code": code, "display_name": name})).is_success
            assert (await person.get("/api/team/me")).json()["display_name"] == name
        for person in (team, teammate):
            assert (await person.get("/api/team/me")).json()["team"]["id"] == team_id

        overview = (await admin.get("/api/admin/overview")).json()
        assert [p["minutes"] for p in overview["phases"] if p["key"].startswith("d1_play")] == [22] * 3
        assert "Dealer's Choice" in str(overview["phases"])
        public = (await team.get("/api/team/me")).json()
        assert public["phase"]["next"] is None
        assert public["export_rounds"] == []
        kit = await team.get("/api/team/starter-kit")
        with zipfile.ZipFile(io.BytesIO(kit.content)) as archive:
            rules = archive.read("pokerbots-starter/RULES.md").decode()
        assert "22-minute" in rules
        assert "Day 2" not in rules and "Dealer's Choice" not in rules

        for person, tid in ((team, team_id), (opponent, other["team_id"])):
            upload = {"file": ("test_bot.py", BOT)}
            assert (await person.post("/api/team/upload", files=upload)).status_code == 403
            detail = (await admin.get(f"/api/admin/teams/{tid}")).json()
            member_id = detail["members"][0]["id"]
            assert (await admin.post(f"/api/admin/teams/{tid}/action", json={
                "action": "allow_member_upload", "member_id": member_id,
            })).is_success
            assert (await person.post("/api/team/upload", files=upload)).is_success
            version = (await person.get("/api/team/me")).json()["versions"][0]
            assert version["uploader"]["member_id"] == member_id
            assert "source_ip" not in version["uploader"]
            assert (await admin.get(f"/api/admin/teams/{tid}")).json()["versions"][0]["uploader"]["source_ip"]
            await wait_for(person, "/api/team/me", lambda state: state["versions"][0]["status"] == "active")

        for action in ("advance", "start"):
            assert (await admin.post("/api/admin/phase", json={"action": action})).is_success
        await wait_for(team, "/api/team/hands", lambda result: result["hands"])
        market = (await team.get("/api/team/markets")).json()["markets"][0]
        order = {"market_id": market["id"]}
        assert (await team.post("/api/team/markets", json={**order, "action": "mint"})).is_success
        assert (await team.post("/api/team/markets", json={
            **order, "action": "sell", "side": "yes", "price": 40,
        })).is_success
        listing = (await teammate.get("/api/team/markets")).json()["markets"][0]["offers"][0]
        purchase = {**order, "action": "buy", "offer_id": listing["id"]}
        assert (await teammate.post("/api/team/markets", json=purchase)).is_success
        assert (await opponent.post("/api/team/markets", json=purchase)).status_code == 400
        assert (await team.get("/api/team/markets")).json()["credits"] == 940
        assert (await teammate.get("/api/team/markets")).json()["credits"] == 960

        settings = (await team.get("/api/team/me")).json()["parameters"]
        change = {"version": settings["version"], "revision": settings["revision"],
                  "values": {"raise": True}}
        assert (await team.post("/api/team/parameters", json=change)).is_success
        assert (await teammate.post("/api/team/parameters", json=change)).status_code == 409
        hand = await wait_for(team, "/api/team/hands", lambda result: next(
            (h for h in result["hands"] if h["configuration"]["parameters"].get("raise")
             and any(a["team_id"] == team_id and a["action"] == "raise" for a in h["history"])), None))

        export = await team.get("/api/team/export?phase=d1_play")
        assert export.is_success
        with zipfile.ZipFile(io.BytesIO(export.content)) as archive:
            hands = list(csv.DictReader(io.StringIO(archive.read("hands.csv").decode())))
            actions = list(csv.DictReader(io.StringIO(archive.read("actions.csv").decode())))
            configs = list(csv.DictReader(io.StringIO(archive.read("settings.csv").decode())))
        assert any(int(row["hand_id"]) == hand["id"] and row["hole"] == " ".join(hand["my_hole"])
                   for row in hands)
        assert any(row["latency_ms"] for row in actions if row["own_action"] == "True")
        assert all(not row["latency_ms"] for row in actions if row["own_action"] == "False")
        assert any('"raise": true' in row["parameters_json"] for row in configs)
        summary = await team.get("/api/team/export?summary=true")
        assert list(csv.DictReader(io.StringIO(summary.content.decode("utf-8-sig"))))[0]["round"] == "d1_play"

        assert (await team.post("/api/team/upload", files={"file": ("test_bot.py", BOT)})).is_success
        await wait_for(team, "/api/team/me", lambda state: state["uploads"]["remaining"] == 0)
        assert (await admin.post("/api/admin/phase", json={"action": "extend", "minutes": -22})).is_success
        finished = await wait_for(team, "/api/team/me", lambda state: (
            state if state["phase"]["status"] == "finished" else None))
        assert not finished["uploads"]["allowed"]
        assert (await admin.post("/api/admin/phase", json={"action": "extend", "minutes": 5})).status_code == 409
        for phase in ("d1_play2", "d1_play3"):
            for action in ("advance", "start"):
                assert (await admin.post("/api/admin/phase", json={"action": action})).is_success
            state = (await team.get("/api/team/me")).json()
            assert state["phase"]["key"] == phase
            assert state["settings"]["max_rebuys"] == 50
            assert state["uploads"]["remaining"] == 1
            await wait_for(team, "/api/team/hands", lambda result: any(
                h["phase"] == phase for h in result["hands"]))

        settled = await wait_for(team, "/api/team/markets", lambda state: next(
            (m for m in state["markets"] if m["id"] == market["id"] and m["payout_yes"] is not None), None))
        assert (await team.get("/api/team/markets")).json()["credits"] == 1040 - settled["payout_yes"]
        assert (await teammate.get("/api/team/markets")).json()["credits"] == 960 + settled["payout_yes"]

        export = await team.get("/api/team/export")
        with zipfile.ZipFile(io.BytesIO(export.content)) as archive:
            hands = list(csv.DictReader(io.StringIO(archive.read("hands.csv").decode())))
        for phase in ("d1_play", "d1_play2", "d1_play3"):
            first = next(hand for hand in hands if hand["round"] == phase)
            assert first["starting_stack"] == "10000"

        for phase in ("d1_break", "d2_adjust", "d2_play", "f_table"):
            state = (await admin.post("/api/admin/phase", json={"action": "advance"})).json()["phase"]
            assert state["key"] == phase
        assert not (await team.get("/api/team/me")).json()["uploads"]["allowed"]
        assert (await admin.post("/api/admin/phase", json={"action": "start"})).is_success
        await wait_for(team, "/api/team/me", lambda state: state["uploads"]["unlimited"])
        for version in (3, 4):
            assert (await team.post("/api/team/upload", files={"file": ("final.py", BOT)})).is_success
            await wait_for(team, "/api/team/me", lambda state: (
                state["versions"][0]["version_no"] == version and state["versions"][0]["status"] == "active"))
        assert (await team.get("/api/team/me")).json()["uploads"]["unlimited"]

        assert (await admin.post("/api/admin/phase", json={"action": "pause"})).is_success
        config = (await team.get("/api/team/me")).json()["parameters"]
        assert config["editable"]
        assert not (await teammate.get("/api/team/me")).json()["parameters"]["editable"]
        change = {"version": config["version"], "revision": config["revision"], "values": {"raise": True}}
        assert (await teammate.post("/api/team/parameters", json=change)).status_code == 403
        assert (await team.post("/api/team/parameters", json=change)).is_success
        assert (await team.get("/api/team/me")).json()["parameters"]["values"] == {"raise": True}

        detail = (await admin.get(f"/api/admin/teams/{team_id}")).json()
        assert [member["display_name"] for member in detail["members"]] == ["Ace 🃏", "Ace 🃏"]
        assert (await admin.post(f"/api/admin/teams/{team_id}/action", json={
            "action": "revoke_member", "member_id": detail["members"][1]["id"],
        })).is_success
        assert (await teammate.get("/api/team/me")).status_code == 401
        assert (await team.get("/api/team/me")).is_success


@pytest.mark.asyncio
async def test_room_code_team_creation_joining_and_recovery(monkeypatch, tmp_path):
    monkeypatch.setenv("PB_ADMIN_PASSWORD", "test-admin-password")
    monkeypatch.setenv("PB_DATA_DIR", str(tmp_path))
    monkeypatch.setenv("PB_SCHEDULE", str(ROOT / "schedules" / "two_day.yaml"))
    monkeypatch.setenv("PB_BACKEND", "local")
    monkeypatch.setenv("PB_ALLOW_INSECURE_LOCAL", "1")

    def client():
        return httpx.AsyncClient(transport=httpx.ASGITransport(app=app),
                                 base_url="http://test", headers=HEADERS)

    async with app.router.lifespan_context(app), client() as admin, client() as captain, client() as teammate:
        assert (await captain.post("/api/admin/room", json={"action": "open"})).status_code == 401
        assert (await admin.post("/api/admin/login", json={"password": "test-admin-password"})).is_success
        assert (await admin.post("/api/admin/room", json={"action": "open"})).is_success
        code = (await admin.get("/api/admin/overview")).json()["room_code"]
        assert len(code) == 6 and code.isascii() and code.isdigit()
        wrong = f"{(int(code) + 1) % 1_000_000:06d}"
        assert (await captain.post("/api/team/room", json={"code": wrong})).status_code == 401
        create = {"code": code, "display_name": "Captain", "action": "create", "team_name": "Aces"}
        joined = await captain.post("/api/team/room/join", json=create)
        assert joined.is_success
        assert (await captain.post("/api/team/room/join", json=create)).status_code == 409
        teams = (await teammate.post("/api/team/room", json={"code": code})).json()["teams"]
        assert [team["name"] for team in teams] == ["Aces"]
        enroll = {"code": code, "display_name": "Player two", "action": "join", "team_id": teams[0]["id"]}
        assert (await teammate.post("/api/team/room/join", json=enroll)).is_success
        assert (await teammate.get("/api/team/me")).json()["display_name"] == "Player two"
        assert not (await teammate.get("/api/team/me")).json()["uploads"]["allowed"]
        assert (await captain.get("/api/team/me")).json()["uploads"]["allowed"]
        team_id = teams[0]["id"]
        path = f"/api/admin/teams/{team_id}"
        captain_id = (await admin.get(path)).json()["members"][0]["id"]
        for action, expected in (("deny_member_upload", False), ("allow_member_upload", True)):
            assert (await admin.post(f"{path}/action", json={"action": action, "member_id": captain_id})).is_success
            assert (await captain.get("/api/team/me")).json()["uploads"]["allowed"] == expected
        assert (await teammate.get("/api/team/markets")).json()["credits"] == 1000
        assert (await admin.get("/api/admin/overview")).json()["teams"][0]["joined"] == 2
        assert (await admin.post("/api/admin/room", json={"action": "close"})).is_success
        assert (await teammate.post("/api/team/room", json={"code": code})).status_code == 403
        rotated = await admin.post(f"{path}/action", json={"action": "rotate_member_code",
                                                          "member_id": captain_id})
        assert rotated.is_success
        assert (await captain.get("/api/team/me")).status_code == 401
        assert (await captain.post("/api/team/login", json={"code": joined.json()["recovery_code"]})).status_code == 401
        assert (await captain.post("/api/team/login", json={"code": rotated.json()["code"]})).is_success
        restored = (await captain.get("/api/team/me")).json()
        assert restored["display_name"] == "Captain" and restored["uploads"]["allowed"]
        assert (await admin.post("/api/admin/room", json={"action": "open"})).is_success
        assert (await admin.post("/api/admin/phase", json={"action": "advance"})).is_success
        assert (await admin.get("/api/admin/overview")).json()["room_code"] is None
        assert (await admin.post("/api/admin/room", json={"action": "open"})).status_code == 400
