"""Team-scoped analysis downloads from a consistent SQLite snapshot."""

import csv
import io
import json
import sqlite3
import zipfile
from contextlib import closing

from .db import DB
from .stats import TeamStats


def csv_file(columns):
    stream = io.StringIO(newline="")
    writer = csv.DictWriter(stream, fieldnames=columns.split())
    writer.writeheader()
    return stream, writer


def team_export(path, team_id, phases, phase=None, summary_only=False):
    metric_names = [key for key in TeamStats().summary() if key != "by_variant"]
    summary, sw = csv_file("round round_label rank stack buyins buyin_chips rebuys eliminated pnl bb_per_100 "
                           + " ".join(metric_names))
    variants, vw = csv_file("round variant hands pnl bb_per_100")
    hands, hw = csv_file("hand_id round table variant completed_at seat button seats_at_table "
                         "position_from_button big_blind starting_stack ending_stack pnl "
                         "committed won folded showdown pot hole discard board hand_name "
                         "version revision")
    actions, aw = csv_file("hand_id action_no street seat own_action action amount pot_before "
                           "to_call latency_ms decision_status source")
    showdowns, pw = csv_file("hand_id seat cards hand_name")
    configs, cw = csv_file("version revision submitted_at first_hand_id parameters_json")

    with closing(sqlite3.connect(path)) as conn:
        conn.row_factory = sqlite3.Row
        conn.execute("BEGIN")
        for row in conn.execute("""
            WITH ranked AS (
                SELECT *, RANK() OVER (PARTITION BY phase_key ORDER BY stack - buyins DESC) AS rank
                FROM standings
            )
            SELECT * FROM ranked WHERE team_id = ? AND (? IS NULL OR phase_key = ?)
            ORDER BY phase_key
        """, (team_id, phase, phase)):
            key = row["phase_key"]
            blind, label = phases.get(key, (None, key))
            stats = TeamStats.from_dict(json.loads(row["stats"])).summary()
            by_variant = stats.pop("by_variant")
            if label.lstrip().startswith(("=", "+", "-", "@")):
                label = "'" + label
            pnl = row["stack"] - row["buyins"]
            sw.writerow({**stats, "round": key, "round_label": label, "rank": row["rank"], "stack": row["stack"],
                         "buyins": row["rebuys"] + 1, "buyin_chips": row["buyins"],
                         "rebuys": row["rebuys"], "eliminated": bool(row["eliminated"]),
                         "pnl": pnl, "bb_per_100": bb_per_100(pnl, blind, stats["hands"])})
            for variant, values in by_variant.items():
                vw.writerow({**values, "round": key, "variant": variant,
                             "bb_per_100": bb_per_100(values["pnl"], blind, values["hands"])})
        if summary_only:
            return summary.getvalue().encode("utf-8-sig")

        revisions = {}
        for row in conn.execute("""
            SELECT h.* FROM hand_players hp JOIN hands h ON h.id = hp.hand_id
            WHERE hp.team_id = ? AND (? IS NULL OR h.phase_key = ?) ORDER BY h.id
        """, (team_id, phase, phase)):
            hand_id = row["id"]
            data = DB.hand_data(row)
            result = data["result"]
            mine = next(p for p in result["players"] if p["team_id"] == team_id)
            config = data.get("versions", {}).get(team_id, {})
            version, revision = config.get("version"), config.get("revision")
            if version is not None:
                revisions.setdefault((version, revision), (hand_id, config["parameters"]))
            seat, button, n = mine["seat"], data["button"], len(result["players"])
            hw.writerow({
                "hand_id": hand_id, "round": row["phase_key"], "table": row["table_no"],
                "variant": row["variant"], "completed_at": row["created_at"], "seat": seat,
                "button": button, "seats_at_table": n, "position_from_button": (seat - button) % n,
                "big_blind": data.get("big_blind", phases.get(row["phase_key"], (None, None))[0]),
                "starting_stack": data["start_stacks"].get(team_id), "ending_stack": mine["stack"],
                "pnl": mine["delta"], "committed": mine["committed"], "won": mine["won"],
                "folded": mine["folded"], "showdown": result["showdown"],
                "pot": sum(pot["amount"] for pot in result["pots"]),
                "hole": " ".join(data["holes"].get(team_id, [])),
                "discard": data.get("discards", {}).get(team_id), "board": " ".join(result["board"]),
                "hand_name": mine["hand_name"], "version": version, "revision": revision,
            })
            for player in result["players"]:
                if player["shown"]:
                    pw.writerow({"hand_id": hand_id, "seat": player["seat"],
                                 "cards": " ".join(player["shown"]), "hand_name": player["hand_name"]})
            for index, action in enumerate(result["history"]):
                own = action["team_id"] == team_id
                context = data.get("timings", {}).get(str(index), {})
                aw.writerow({"hand_id": hand_id, "action_no": index + 1, "street": action["street"],
                             "seat": action["seat"], "own_action": own, "action": action["action"],
                             "amount": action["amount"], "pot_before": context.get("pot_before"),
                             "to_call": context.get("to_call"),
                             "latency_ms": context.get("latency_ms") if own else None,
                             "decision_status": context.get("status") if own else None,
                             "source": action.get("source", "bot") if own and context else
                             action.get("source") if own else None})
        submitted = {row["id"]: row["created_at"] for row in conn.execute("""
            SELECT pr.id, pr.created_at FROM parameter_revisions pr
            JOIN bot_versions v ON v.id = pr.version_id WHERE v.team_id = ?
        """, (team_id,))}
    for (version, revision), (first_hand_id, parameters) in revisions.items():
        cw.writerow({"version": version, "revision": revision, "first_hand_id": first_hand_id,
                     "submitted_at": submitted.get(revision),
                     "parameters_json": json.dumps(parameters, ensure_ascii=False)})

    output = io.BytesIO()
    with zipfile.ZipFile(output, "w", zipfile.ZIP_DEFLATED) as archive:
        for name, stream in (("rounds", summary), ("variants", variants), ("hands", hands),
                             ("actions", actions), ("showdowns", showdowns), ("settings", configs)):
            archive.writestr(f"{name}.csv", stream.getvalue())
        archive.writestr("README.txt", DATA_DICTIONARY)
    return output.getvalue()


def bb_per_100(pnl, blind, hands):
    return round(pnl * 100 / (blind * hands), 3) if blind and hands else None


DATA_DICTIONARY = """PokerBots team export

rounds.csv: one row per round. Rank is by P&L. Buy-ins include the initial
stack, and buyin_chips is their total cost. P&L is stack less buyin_chips.
VPIP and PFR counters use all hands as denominator. Aggression is raises
divided by calls (minimum denominator 1). WTSD is showdowns per hand, and
WSD is wins per showdown. by-variant totals are in variants.csv.

hands.csv: one row per completed hand. Join to actions.csv and showdowns.csv
on hand_id. Seats are zero-based and position_from_button increases in seat
order. Ending stack is before automatic rebuys. P&L is the hand's chip
delta. Cards are space-separated. Times are Unix seconds in UTC.

actions.csv: action_no is the one-based event order including blinds.
Amount is the engine's recorded amount (a raise is the street total).
Decision status and timing are limited to your own bot. Missing telemetry
on older hands and forced blinds is blank.

showdowns.csv: publicly shown cards by hand and seat.
settings.csv: join on version and revision. Revision 0 is the default.
first_hand_id is the first matching hand in this export.
"""
