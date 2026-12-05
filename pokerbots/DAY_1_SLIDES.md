# PokerBots Day 1

Facilitator deck and run of show for **9:15–10:45 a.m.** Copy the **On screen** sections into slides and use **Say** as speaker notes. Keep the organizer checklist and troubleshooting off the projector.

## Run of show

| Time | Segment | Organizer cue |
|---|---|---|
| 9:15–9:20 | Introduce the case and form teams | Project the sign-in URL and room code. Check the joined counts in admin. |
| 9:20–9:28 | Upload the starter and teach the basics | Have uploads run while you explain poker, scoring, and one strategy example. |
| 9:28–9:50 | Tournament 1 | Start manually. Demo a market trade once tables appear. |
| 9:48 | Tournament 1 market cutoff | Give a two-minute heads-up and explain that existing shares will settle. |
| 9:50–9:53 | Review and transition | Let in-progress hands finish. Announce the results and have teams pick one change. |
| 9:53–10:15 | Tournament 2 | Start manually. Ask teams what their change should do in a specific situation. |
| 10:13 | Tournament 2 market cutoff | Prompt teams to decide whether to keep or revert their change. |
| 10:15–10:18 | Review and transition | Announce the results after play finishes. Have teams choose a version for the last round. |
| 10:18–10:40 | Tournament 3 | Start manually. Call out both the round and cumulative standings. |
| 10:38 | Tournament 3 market cutoff | Remind players to stay on the dashboard through settlement. |
| 10:40–10:45 | Results and close | Announce the final round winner and cumulative leader. Show where to download results. |

## Slide 1 · The case

**On screen**

- Build one Python poker bot per team.
- Play three No-Limit Hold’em tournaments.
- Observe your bot, tune its strategy, and trade predictions while it plays.

**Say**

> “Welcome to PokerBots. Your team writes a Python bot that plays poker against everyone else’s code. You decide what information the bot uses and when it folds, checks, calls, or raises. Once the hand starts, the bot makes those decisions.
>
> “Your first goal is to get a working bot seated. Your second is to find one decision you can improve. You can tune settings between hands, submit an updated version during each tournament, and trade predictions with other participants while the bots play.”

## Slide 2 · Join the room

**On screen**

1. Open **pokerbots.columbiaquantgroup.com/team**.
2. Enter room code **[SIX-DIGIT CODE]** and choose a display name.
3. **One captain** creates the team. Everyone else selects it and joins.
4. Pick **one uploader** for your team.

**Say**

> “Captains, click **Create team** and enter your team name. Everyone else, find that name and click **Join team**. If the list loaded before your captain created it, click **Refresh teams**. Check that the team name at the top is the one you meant to join.
>
> “Everyone on your team shares a bot, strategy settings, and a poker score. Each of you has your own prediction-market credits. The dashboard also offers a private recovery code if you need to sign in again or switch devices.”

*[Watch joined counts in admin. Close room joining once everyone is in.]*

## Slide 3 · Upload first

**On screen**

1. Click **Download starter kit**.
2. Unzip it and upload **`my_bot.py`**.
3. Wait for the bot version to show **Active**.
4. If testing fails, read the report, fix the issue, and retry.

**Say**

> “Upload the starter as-is first. That gives you a baseline and a bot that can play while you keep working. The upload takes a single Python file of up to 200 KB. The server checks that it starts and answers test decisions on time. A failed test doesn’t use your update.
>
> “While the tests are running, let’s go over what your bot sees and what it’s trying to do.”

## Slide 4 · Hold’em in one minute

**On screen**

- Two private cards per player. Up to five shared board cards.
- Make the best **five-card hand** from the cards available.
- Betting rounds are **preflop → flop → turn → river**.
- Win when everyone else folds or by having the best hand at showdown. Ties split the pot.

| Action | What it does |
|---|---|
| **Fold** | Give up the hand and the chips you already committed. |
| **Check** | Pass the action when there is nothing to call. |
| **Call** | Match the bet, or go all-in for less if you are short. |
| **Raise** | Increase the amount others must match to stay in. |

**Say**

> “Before cards are played, the small blind posts 50 and the big blind posts 100. Then comes preflop betting. The flop adds three shared cards, the turn adds one, and the river adds the last one. The dealer button moves around the table. After the flop, being on the button generally lets you act after the other players and see what they do first.
>
> “You can make your best five-card hand with both of your private cards, one of them, or just the board. If everyone folds except one player, that player takes the pot without a showdown.”

**Optional backup slide** — hand ranks from strongest to weakest

Straight flush → four of a kind → full house → flush → straight → three of a kind → two pair → one pair → high card.

## Slide 5 · How you score

**On screen**

- **10,000 chips** per opening stack, with **50/100 blinds**.
- Up to **50 automatic rebuys** per tournament. Each costs another 10,000 chips.
- **Round P&L = ending chips − all buy-ins**, including the opening stack.
- Fresh stacks each round. The cumulative board adds all three round scores.

| Example | Total buy-ins | Ending chips | Round P&L |
|---|---:|---:|---:|
| Start once and gain chips | 10,000 | 15,000 | +5,000 |
| Rebuy once and recover | 20,000 | 24,000 | +4,000 |
| Rebuy once and finish below the total cost | 20,000 | 13,000 | −7,000 |

**Say**

> “The round winner is whoever earned the most chips after accounting for all their buy-ins. If you buy in twice and end with 24,000 chips, that’s plus 4,000. A fresh stack in the next tournament gives you a new round score. Your previous results still count on the cumulative board.”

## Slide 6 · What your code does

**On screen**

- Write `get_action(state)` and return a legal move.
- Read your cards, board, pot, amount to call, and legal actions.
- **One second** to compute a decision. The board normally reveals it after **5–20 seconds**.
- Test locally before using your in-play upload.

**Say**

> “The game calls `get_action(state)` whenever it’s your bot’s turn. You can start with a few if-statements. Check `state.can_check` before checking and `state.can_raise` before raising. `Raise(to)` means the total you want to have bet on that street. The server gives you the minimum and maximum legal raise amounts.
>
> “The delay on the projector is there so humans can follow the game. Your bot gets one second to compute. If it fails to answer in time, play falls back to checking if it’s free or folding if it’s facing a bet. Keep any expensive calculations and logging under control.”

**Optional technical notes**

| Field or helper | What it is useful for |
|---|---|
| `state.hole`, `state.board` | Private cards and currently visible community cards. |
| `state.pot`, `state.to_call` | Evaluating the price of continuing. |
| `state.me`, `state.button`, `state.players` | Position, opponent stacks, and who is still in the hand. |
| `state.min_raise_to`, `state.max_raise_to` | Selecting a legal wager size. |
| `equity(...)` | Estimating your share of the pot against sampled hands. |
| `state.parameters` | Reading the settings queued from the dashboard for this hand. |
| `on_hand_end(result)` | Tracking observed moves, results, and cards shown at showdown. |

From the extracted starter folder, run a short local match with:

```bash
python local_match.py my_bot.py bots/house/equity_bot.py bots/house/aggro_bot.py --hands 30
```

## Slide 7 · Basic strategies I recommend

| Strategy | What to try first | What to watch |
|---|---|---|
| **Play tighter in early position** | Start with stronger cards when several players still have to act. Consider opening more hands on the button when everyone folds to you. | Does the bot enter pots with weak cards while it will usually act early after the flop? |
| **Price your calls** | Compare your estimated equity with the amount needed to call. A 100-chip call into a 300-chip pot requires roughly **25% equity** under a simple showdown assumption. | Does it treat a cheap call and an expensive call differently when holding the same cards? |
| **Raise for value** | Raise strong hands when worse hands are likely to call. Try one consistent bet size before varying it by situation. | When a raise gets called, what hands are likely still in the pot? |
| **Be more selective against several players** | Use the number of active opponents when estimating equity. A hand that looks strong heads-up may be weaker against multiple opponents. | Does the bot raise into three opponents using the same threshold it uses against one? |
| **Change one thing at a time** | Adjust a threshold or bet size, then review hands before changing another rule. | Did the specific decisions you expected to change actually change? |

**Say**

> “Here’s the first experiment I’d recommend. Pick one common spot where the starter makes a decision you don’t like. Suppose it calls too often against a large bet. Check the price using the call amount divided by the pot after your call. In our example, that’s 100 divided by 400, or 25%. Future betting and the range of hands your opponent might hold can change the decision. Use the calculation as a starting point.
>
> “Then ask what evidence would make you keep your change. A better signal than a single big win is seeing the bot actually fold the weak hands you wanted it to fold. At the current pace, we estimate roughly 8–12 hands per table per round with starter bots. A single pot can swing the standings.”

## Slide 8 · Tune while the bots play

**On screen**

- Open **Live strategy** and change a setting your bot supports.
- Click **Apply for next hand**. It takes effect when the bot begins its next hand.
- Each tournament allows **one successful in-play code upload**.
- Check **Your recent hands** and compare bot versions and settings revisions.

**Say**

> “The starter bot exposes the minimum estimated equity it needs to raise. Lowering the threshold puts more hands in consideration for a raise. Try a small change and watch when it actually takes effect. Applying a setting doesn’t spend your code upload.
>
> “Code uploads can change the bot’s logic. A new version takes over at the next hand after it passes testing and is ready. A new version starts with its own defaults. If you keep the same version across rounds, its tuned settings carry forward.”

**Optional technical notes** — expose a setting with a top-level declaration and read it when choosing an action.

```python
LIVE_PARAMETERS = {
    "raise_equity": {
        "label": "Minimum equity to raise",
        "type": "number",
        "min": 0.50,
        "max": 0.95,
        "default": 0.65,
    },
}

# Inside get_action:
threshold = state.parameters.get("raise_equity", 0.65)
```

## Slide 9 · Trade predictions

**On screen**

- Start with **1,000 play credits**. Poker chips and poker scores are separate.
- Choose a table. Will its **last completed hand of the round** have a contested pot of at least **2,000 chips**?
- Buy a listed share, or create one **YES** and one **NO** for **100 credits** and offer either side.
- A winning share pays **100 credits**. Trading closes about **two minutes** before time.

**Say**

> “Open **Prediction market** and choose your table. The question is about the last completed hand at that table number, even if the bots reseat during the round. Twenty big blinds is 2,000 chips. Uncalled wagers are excluded, so a giant shove that everyone folds to doesn’t make the pot big by itself.
>
> “One volunteer, create a YES and a NO for 100 credits and list YES for 40. A second volunteer can buy it. If YES wins, the buyer collects 100, for a 60-credit profit. If NO wins, the YES share pays zero and the buyer loses the 40 they paid. You can list a share you bought for resale while trading is open.
>
> “The market settles automatically after the round. If that table completes no hands, both sides pay 50 per share.”

**Demo checklist**

1. Wait for Tournament 1 to start and a table to appear.
2. Have two volunteers open the same market.
3. Have one create a pair and post the YES offer.
4. Have the other buy it and verify that their trade appears.
5. Show the cutoff timer. Point out that the offer list needs participants to post the first offers.

## Slide 10 · Start and transition between tournaments

**On screen**

| Tournament | Time | Team prompt |
|---|---|---|
| **1 · Observe** | **9:28–9:50** | What is one decision your starter makes that surprises you? |
| **2 · Experiment** | **9:53–10:15** | What will you change, and in what situation should it matter? |
| **3 · Compete** | **10:18–10:40** | Which version and settings do you trust most? |

**Say at the first start**

> “Round one is live. Watch your bot for a few hands. If you spot a decision you’d change, open **Your recent hands** and see what the bot was facing. We’ll demo the first market trade now that tables are up.”

**Say when Tournament 1 ends**

> “Time. We’re letting the last hands finish. Open your recent hands and find one call, fold, or raise you’d change. Once the standings settle, I’ll announce the winner. In round two, you’ll start fresh. Pick one thing to change and tell your teammate what you expect the bot to do differently.”

**Say when Tournament 2 ends**

> “The round-two winner is **[team]** with **[P&L]**. Did your bot make the decisions you wanted after your change? Keep it, dial it back, or revert it. Round three starts at 10:18 with fresh stacks and another upload allowance.”

**Say at the final start**

> “Final tournament of the morning. Run the version you trust most. There’s a round winner and a cumulative leader. Watch both columns.”

**Say at each market cutoff**

> “Two minutes left. Prediction trading is closing. Shares you already hold will settle when the round finishes.”

## Slide 11 · Read your results

**On screen**

- **Summary CSV** for round standings and headline metrics.
- **Full data ZIP** for hand and action records, showdowns, and settings revisions.
- Compare decisions first. Treat a small sample of P&L as noisy.

**Say**

> “The round-three winner is **[team]** with **[P&L]**. Our cumulative leader is **[team]** with **[total P&L]**. Before you leave, save your bot and open **Round results and data** to download your results.
>
> “If you’re doing analysis later, look at what happened after a settings change. Did the bot raise more often? Did it stop paying big bets with weak cards? Was it getting into trouble from particular seats? Those are good questions to ask before you make another change.”

**Optional metrics slide**

| Metric | How to read it |
|---|---|
| **P&L** | Ending stack minus all buy-ins. Look at round and cumulative P&L separately. |
| **BB/100** | P&L normalized to big blinds per 100 hands. A short run can produce large swings. |
| **VPIP** | How often the bot voluntarily put chips in preflop. |
| **PFR** | How often the bot raised preflop. Compare it with VPIP to see how often the bot enters by raising. |
| **Showdown stats** | How often it reached showdown and how often it won when it got there. |
| **Timeouts or invalid decisions** | Signs to inspect the upload report, bot log, and action history. |

## Organizer checklist

### Before participants arrive

- Open the [admin console](https://pokerbots.columbiaquantgroup.com/admin) and confirm the event is in **Bot submission**.
- Click **Open room joining**. Copy the six-digit code onto the participant slide. Keep the admin console and credentials private.
- Open the [player sign-in page](https://pokerbots.columbiaquantgroup.com/team), [live board](https://pokerbots.columbiaquantgroup.com/tv), and [participant rules](https://pokerbots.columbiaquantgroup.com/rules) in separate tabs.
- Have the starter ZIP accessible. Decide who will volunteer for the first market trade.
- Write down the three start times and market cutoffs. Keep an independent clock visible to you.

### Start and finish each tournament

1. In admin, advance to the correct tournament. Leave it pending until its scheduled start, then click **Start phase**.
2. Project the live board and confirm the correct tournament label. Start the market demo only once tables are visible.
3. At time, let the last hands settle before announcing a winner. Remaining actions may reveal faster after the clock expires.
4. Use the live board for the round ranking before advancing. Record the winner and P&L for the wrap-up.
5. Advance to the next tournament and leave it pending for the scheduled start. Give teams the spoken review prompt while they inspect the previous round. Remind them that a new upload uses that tournament’s allowance.
6. After the third tournament, stay on the result board long enough to announce both the round winner and cumulative leader.

### If something goes wrong

| Situation | What to do |
|---|---|
| A player can’t see their team | Have them click **Refresh teams**. Confirm their captain used **Create team** and check the name in admin. |
| A player enters the wrong team | Have them sort it out with you before the round. Revoke the mistaken membership if needed. While setup is open, they can sign out and join the correct team. |
| Someone needs to sign back in | Have them choose **Use personal code** and use the recovery code they saved. If they have lost it, you can issue a personal code for the correct team. |
| A team has no active bot at 9:26 | Ask them to upload the unchanged starter immediately. Move optional strategy explanation into Tournament 1. |
| An upload is stuck or fails | Confirm they uploaded a single `.py` file. Read the first error in the bot log or report. Fall back to the starter if the team has no active version. |
| A market has no offers | Ask one volunteer to create a pair and post a share. Confirm the second volunteer picked the same table and trading is open. |
| A team says its settings changed nothing | Check that the bot actually reads the declared setting, that the revision is active, and that a relevant decision occurred. |
| Finishing the last hand cuts into a transition | Give the review prompt while play settles. Keep the next round pending until you’ve confirmed the previous result. Trim the recap to protect the next start. |
| The morning is running behind | Cut the optional hand-ranking, code, and market explanations before cutting the tournaments. If you must shorten the final round, do it early, tell the room the new end time, and allow time for settlement. A market round cannot be extended once trading closes. |
