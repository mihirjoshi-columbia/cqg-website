"""Play-credit trading. Each YES/NO pair is backed by 100 credits."""

PAYOUT = 100


def trading_time_left(clock):
    remaining = clock.remaining()
    if remaining is None:
        return None
    return max(0, remaining - min(120, (clock.duration() or 0) / 3))


def order_open(clock, market):
    return (market["payout_yes"] is None and market["phase_key"] == clock.phase.key
            and clock.status == "running" and trading_time_left(clock) != 0)


def contested_pot(result):
    """Sum the chips in play, excluding the unmatched part of the largest wager."""
    committed = sorted((player["committed"] for player in result["players"]), reverse=True)
    return sum(committed) - (committed[0] - committed[1])


def balance(db, member_id):
    row = db.one("SELECT credits FROM market_wallets WHERE member_id = ?", (member_id,))
    return row["credits"] if row else 1000


def add_credits(db, member_id, amount):
    db.execute("INSERT OR IGNORE INTO market_wallets (member_id) VALUES (?)", (member_id,))
    db.execute("UPDATE market_wallets SET credits = credits + ? WHERE member_id = ?",
               (amount, member_id))


def add_position(db, market_id, member_id, side, amount):
    db.execute("""
        INSERT INTO market_positions (market_id, member_id, side, quantity) VALUES (?,?,?,?)
        ON CONFLICT (market_id, member_id, side) DO UPDATE SET quantity = quantity + excluded.quantity
    """, (market_id, member_id, side, amount))


def settle_closed_rounds(db, clock, hand_in_progress):
    if hand_in_progress:
        return
    settled = False
    for market in db.query("SELECT * FROM markets WHERE payout_yes IS NULL"):
        if market["phase_key"] == clock.phase.key and clock.status != "finished":
            continue
        market_id = market["id"]
        payout_yes = PAYOUT // 2 if market["last_pot"] is None else (
            PAYOUT if market["last_pot"] >= market["threshold"] else 0
        )
        with db.atomic():
            for offer in db.query("SELECT * FROM market_offers WHERE market_id = ? AND status = 'open'",
                                  (market_id,)):
                add_position(db, market_id, offer["member_id"], offer["side"], 1)
            db.execute("UPDATE market_offers SET status = 'cancelled' WHERE market_id = ? AND status = 'open'",
                       (market_id,))
            for holding in db.query("SELECT * FROM market_positions WHERE market_id = ?", (market_id,)):
                payout = payout_yes if holding["side"] == "yes" else PAYOUT - payout_yes
                add_credits(db, holding["member_id"], payout * holding["quantity"])
            db.execute("UPDATE markets SET payout_yes = ? WHERE id = ?", (payout_yes, market_id))
        settled = True
    if settled:
        db.flush()


def trade(db, clock, member_id, order):
    with db.atomic():
        apply_trade(db, clock, member_id, order)
    db.flush()


def apply_trade(db, clock, member_id, order):
    market_id = order.get("market_id")
    if type(market_id) is not int or not 0 < market_id < 2**63:
        raise ValueError("Choose a market.")
    market = db.one("SELECT * FROM markets WHERE id = ?", (market_id,))
    if market is None or market["payout_yes"] is not None:
        raise ValueError("This market has settled or is unavailable.")
    action = order.get("action")
    if action != "cancel" and not order_open(clock, market):
        raise ValueError("Trading is closed for this market.")
    if action == "mint":
        if balance(db, member_id) < PAYOUT:
            raise ValueError("A YES/NO pair costs 100 credits.")
        add_credits(db, member_id, -PAYOUT)
        for side in ("yes", "no"):
            add_position(db, market_id, member_id, side, 1)
    elif action == "redeem":
        held = db.one("SELECT COUNT(*) AS n FROM market_positions "
                      "WHERE market_id = ? AND member_id = ? AND quantity >= 1", (market_id, member_id))
        if held["n"] != 2:
            raise ValueError("You need one available share on each side.")
        for side in ("yes", "no"):
            add_position(db, market_id, member_id, side, -1)
        add_credits(db, member_id, PAYOUT)
    elif action == "sell":
        side, price = order.get("side"), order.get("price")
        if side not in ("yes", "no") or type(price) is not int or not 1 <= price < PAYOUT:
            raise ValueError("Set an offer price from 1 to 99 credits.")
        held = db.one("SELECT quantity FROM market_positions WHERE market_id = ? AND member_id = ? AND side = ?",
                      (market_id, member_id, side))
        if not held or held["quantity"] < 1:
            raise ValueError("You need an available share on that side.")
        add_position(db, market_id, member_id, side, -1)
        db.execute("INSERT INTO market_offers (market_id, member_id, side, price) VALUES (?,?,?,?)",
                   (market_id, member_id, side, price))
    elif action in ("buy", "cancel"):
        offer_id = order.get("offer_id")
        if type(offer_id) is not int or not 0 < offer_id < 2**63:
            raise ValueError("Choose an offer.")
        offer = db.one("SELECT * FROM market_offers WHERE id = ? AND market_id = ? AND status = 'open'",
                       (offer_id, market_id))
        if offer is None:
            raise ValueError("That offer is no longer available.")
        if action == "cancel":
            if offer["member_id"] != member_id:
                raise ValueError("You can only cancel your own offers.")
            add_position(db, market_id, member_id, offer["side"], 1)
            db.execute("UPDATE market_offers SET status = 'cancelled' WHERE id = ?", (offer_id,))
        else:
            if offer["member_id"] == member_id or balance(db, member_id) < offer["price"]:
                raise ValueError("Choose another participant's offer within your available credits.")
            add_credits(db, member_id, -offer["price"])
            add_credits(db, offer["member_id"], offer["price"])
            add_position(db, market_id, member_id, offer["side"], 1)
            db.execute("UPDATE market_offers SET status = 'filled', buyer_id = ? WHERE id = ?",
                       (member_id, offer_id))
    else:
        raise ValueError("Unknown trade action.")
