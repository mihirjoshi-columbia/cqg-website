# CQG PokerBots test run

PokerBots is a coding competition where each team submits one Python file. The
bots play automatically, and you can follow the hands and chip P&L on the
leaderboard. You can start with the sample bot and change it after you've seen
a match.

## Play a match on your laptop

Get a copy of the repo and open a terminal at its root. These commands use Bash
or Zsh on macOS or Linux. Use Python 3.12 to match the event environment.

```bash
cd pokerbots
python3.12 -m venv .venv
.venv/bin/python -m pip install -r requirements.txt
.venv/bin/python local_match.py bots/examples/my_bot.py bots/house/*.py --variant nlhe --hands 100 --seed 42 --show 2
```

You'll see the cards and actions for the first two hands, then a results table
with P&L, rebuys, decision times, timeouts, and errors. To try your own strategy,
copy `bots/examples/my_bot.py` to `my_bot.py`, edit `get_action`, and swap
`bots/examples/my_bot.py` for `my_bot.py` in the command. Start by checking
whether your bot finishes with zero timeouts and errors. Change the seed or run
more hands to see how its results vary. The [rules and bot API](RULES.md)
describe what your bot can see and which actions it can return.

## Rehearse the tournament with friends

Each laptop can run its own local copy. On one laptop, the host can share their
screen to show the leaderboard and take turns testing team uploads. Run only
trusted bot files locally, since the development server and match runner execute
bots without the event sandbox.

1. From the `pokerbots` folder, run `./dev.sh` and leave that terminal open.
   The default rehearsal opens with a three-minute Hold'em round after setup.
2. In a second terminal, also in `pokerbots`, run
   `.venv/bin/python demo.py --teams 6 --no-start`. This creates six sample
   teams, uploads sample bots, and prints a team code you can use.
3. Open [the team page](http://localhost:8000/) and enter the printed code.
   Pick your own `my_bot.py` or the included `bots/examples/my_bot.py`,
   click **Upload bot**, and wait for the new version to show **active**.
4. Open [the admin page](http://localhost:8000/admin) in a separate browser
   profile or private window and sign in with `dev-password-123`. To give
   another tester their own team, use **Create** and give them the resulting
   team code. Each signed-in team needs its own browser session.
5. In admin, click **Advance to: Day 1: No-Limit Hold'em**, then **Start
   phase**. Open [the live leaderboard](http://localhost:8000/tv) and watch
   hands and P&L update. On the team page, check the bot's stats and log.
6. During the Hold'em round, upload a revised bot to try the one-update rule.
   Check that the new version becomes active and that your chips and P&L carry
   over. If an upload fails, read the report, fix the file, and retry. A failed
   test leaves the update available.

Use Ctrl+C in the server terminal to stop. The development server keeps its
teams and phase in `pokerbots/data`. If you want to erase those local results
and start a new rehearsal, stop the server first and run `./dev.sh reset`.

## Match the two-hour case

On a fresh local run, use `./dev.sh case_2h` in step 1 and choose
**Advance to: No-Limit Hold'em** in step 5. This schedule has a submission
phase followed by 105 minutes of No-Limit Hold'em with one successful update
per team during play. Tables seat up to six bots, blinds are 50/100, and each
team starts with 10,000 chips and can rebuy up to 10 times. The leaderboard
ranks teams by chips minus total buy-ins. Decisions have a one-second limit.
A late or invalid answer falls back to a check when possible or a fold.

If you're using a hosted rehearsal, get the site URL and team code from the
organizer, then sign in and upload one `.py` file of at most 200 KB. The team
page also has a **Starter kit** download. Wait for the bot to pass the upload
test before play and use the site's `/tv` page to follow along. The hosted
sandbox provides Python 3.12, the standard library, NumPy, and the PokerBots
SDK. See the [full rules](RULES.md) for the upload test and bot API, or the
[two-hour schedule](schedules/case_2h.yaml) for the exact settings.
