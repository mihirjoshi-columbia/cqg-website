"""Fill a locally running server with sample teams so the UI has something to show.

    python demo.py                 # 12 teams, starts play
    python demo.py --teams 30      # full-size field
    python demo.py --no-start      # stay in the submission phase

Each team gets one of the house/example bots. Prints one team code so you can
sign in to the team page and see it as a team would.
"""

from __future__ import annotations

import argparse
import sys
import time
from pathlib import Path

import httpx

ROOT = Path(__file__).resolve().parent
NAMES = ["Delta Hedgers", "Gamma Squeeze", "Theta Gang", "Vol Surface", "Kelly Criterion",
         "Monte Carlo", "Black Scholes", "Alpha Seekers", "Sharpe Shooters", "Fat Tails",
         "Mean Reverters", "Stat Arb", "Market Makers", "Spread Eagles", "Order Flow",
         "Basis Points", "Carry Trade", "Yield Curve", "Convexity", "Dark Pool", "Iceberg",
         "Latency Arb", "Quant Quokkas", "Tick Size", "Bid Ask", "Short Squeeze", "Duration",
         "Momentum", "Beta Neutral", "Martingale Inc"]
BOTS = ["bots/house/equity_bot.py", "bots/examples/my_bot.py", "bots/house/equity_bot.py",
        "bots/house/aggro_bot.py"]


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--url", default="http://localhost:8000")
    ap.add_argument("--password", default="dev-password-123")
    ap.add_argument("--teams", type=int, default=12)
    ap.add_argument("--no-start", action="store_true")
    args = ap.parse_args()

    h = {"X-PB-Request": "1"}
    admin = httpx.Client(base_url=args.url, headers=h, timeout=30)
    try:
        r = admin.post("/api/admin/login", json={"password": args.password})
    except httpx.ConnectError:
        print(f"No server at {args.url}. Start it first (see ./dev.sh).")
        return 1
    if r.status_code != 200:
        print("Admin login failed:", r.text)
        return 1

    first_code = None
    for i in range(min(args.teams, len(NAMES))):
        r = admin.post("/api/admin/teams", json={"name": NAMES[i]})
        if r.status_code == 409:
            continue  # already created on an earlier run
        roster = r.json()
        code = roster["code"]
        first_code = first_code or (NAMES[i], code)
        team = httpx.Client(base_url=args.url, headers=h, timeout=30)
        team.post("/api/team/login", json={"code": code, "display_name": NAMES[i]})
        team_path = f"/api/admin/teams/{roster['team_id']}"
        member = admin.get(team_path).json()["members"][0]
        admin.post(f"{team_path}/action", json={"action": "allow_member_upload",
                                                "member_id": member["id"]}).raise_for_status()
        bot = ROOT / BOTS[i % len(BOTS)]
        team.post("/api/team/upload", files={"file": (bot.name, bot.read_bytes())})
        print(f"  created {NAMES[i]}")

    print("waiting for upload tests…")
    for _ in range(60):
        if not admin.get("/api/admin/overview").json()["testing"]:
            break
        time.sleep(1)

    if not args.no_start:
        phase = admin.get("/api/admin/overview").json()["phase"]
        if phase["type"] == "setup":
            admin.post("/api/admin/phase", json={"action": "advance"})
        admin.post("/api/admin/phase", json={"action": "start"})
        print("play started")

    print(f"\nTV board:     {args.url}/tv")
    print(f"Admin:        {args.url}/admin   (password: {args.password})")
    if first_code:
        print(f"Team page:    {args.url}/        sign in as {first_code[0]} with code {first_code[1]}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
