#!/usr/bin/env bash
# Run PokerBots on your laptop to try the UI. Bots run as ordinary processes
# (no sandbox), so only use bots you trust.
#
#   ./dev.sh                # rehearsal schedule (every phase is a few minutes)
#   ./dev.sh two_day        # real timings
#   ./dev.sh reset          # wipe local data and start fresh
#
# Then, in a second terminal:  .venv/bin/python demo.py
set -euo pipefail
cd "$(dirname "$0")"

SCHEDULE=${1:-rehearsal}
if [[ $SCHEDULE == reset ]]; then rm -rf data; echo "local data wiped"; SCHEDULE=rehearsal; fi

if [[ ! -x .venv/bin/uvicorn ]]; then
  echo "==> creating .venv (first run only)"
  python3 -m venv .venv
  .venv/bin/pip install -q -r requirements.txt
fi

echo "==> http://localhost:8000/tv   /admin (password dev-password-123)   /"
PB_ADMIN_PASSWORD=dev-password-123 PB_BACKEND=local PB_ALLOW_INSECURE_LOCAL=1 \
PB_DATA_DIR=./data PB_SCHEDULE=schedules/$SCHEDULE.yaml \
  exec .venv/bin/uvicorn server.app:app --port 8000
