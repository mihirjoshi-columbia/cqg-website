# CQG PokerBots

Tournament server for the CQG Trading Tournament PokerBots case. Teams upload
a Python bot; the server plays every bot against the field at 6-max tables,
shows a live leaderboard on the TV, and gives organizers an admin console.

Self-contained: it runs on its own VM at `pokerbots.columbiaquantgroup.com`
and shares nothing with the Next.js site in the parent folder.

| Path | What it is |
|---|---|
| `pokerbots/` | Engine (`engine/`), bot SDK (`bot.py`, `helpers.py`), in-sandbox `harness.py`, and `runner.py` (one bot process / container) |
| `server/` | FastAPI app, tournament loop, phases, uploads + smoke test, SQLite |
| `web/` | `/tv` board, team page, `/admin` console (plain JS, no build step) |
| `schedules/` | `two_day.yaml`, `case_2h.yaml`, `rehearsal.yaml` |
| `bots/house`, `bots/examples` | Sample bots (shipped in the starter kit) |
| `bots/adversarial` | Hostile bots used to test the sandbox |
| `deploy/` | `DEPLOY_AWS.md` (AWS walkthrough), `DEPLOY.md` (DigitalOcean / other VMs), `setup.sh`, Caddy, systemd, bot image |
| `RULES.md` | Rules and bot API handed to teams |

## Try it locally

```bash
cd pokerbots
./dev.sh                        # starts the server on http://localhost:8000
.venv/bin/python demo.py        # second terminal: sample teams + start play
```

## Develop locally

```bash
cd pokerbots
python3 -m venv .venv && .venv/bin/pip install -r requirements.txt
.venv/bin/pytest                                    # engine, runner, phases
.venv/bin/python local_match.py bots/examples/my_bot.py bots/house/*.py --hands 300
.venv/bin/python sim.py --bots 30 --minutes 2       # 30-bot tournament, no web server

# Full server, bots run as plain processes (NOT sandboxed; dev only):
PB_ADMIN_PASSWORD=dev-password-123 PB_BACKEND=local PB_ALLOW_INSECURE_LOCAL=1 \
PB_SCHEDULE=schedules/rehearsal.yaml .venv/bin/uvicorn server.app:app --port 8000
# http://localhost:8000/admin, /tv, /
```

On the server, bots run under `PB_BACKEND=docker` with gVisor. See
`deploy/DEPLOY.md`.
