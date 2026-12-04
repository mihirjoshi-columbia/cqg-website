"""Validate opt-in live controls without importing uploaded bot code."""

import ast
import math
import re


def validate_values(schema, values):
    if not isinstance(values, dict) or values.keys() != schema.keys():
        raise ValueError("Submit a value for every live parameter.")
    for key, field in schema.items():
        value = values[key]
        kind = field["type"]
        if kind == "boolean":
            valid = type(value) is bool
        elif kind == "choice":
            valid = isinstance(value, str) and value in field["options"]
        else:
            valid = (type(value) in (int, float)
                     and field["min"] <= value <= field["max"]
                     and (kind != "integer" or type(value) is int))
        if not valid:
            raise ValueError(f"Invalid value for {key}.")
    return values


def read_schema(tree):
    schema = {}
    found = False
    for node in tree.body:
        if isinstance(node, ast.Assign) and any(
            isinstance(target, ast.Name) and target.id == "LIVE_PARAMETERS"
            for target in node.targets
        ):
            if found:
                raise ValueError("Declare LIVE_PARAMETERS once.")
            found = True
            schema = ast.literal_eval(node.value)
    if not isinstance(schema, dict) or len(schema) > 20:
        raise ValueError("LIVE_PARAMETERS must be a dictionary of at most 20 controls.")
    for key, field in schema.items():
        if not isinstance(key, str) or not re.fullmatch(r"[a-z][a-z0-9_]{0,39}", key):
            raise ValueError("Parameter names must use lowercase letters, numbers and underscores.")
        if not isinstance(field, dict) or "default" not in field:
            raise ValueError(f"{key} needs a control type and default.")
        kind = field.get("type")
        if kind in ("number", "integer"):
            lo, hi = field.get("min"), field.get("max")
            types = (int,) if kind == "integer" else (int, float)
            if (type(lo) not in types or type(hi) not in types
                    or not -1e9 <= lo < hi <= 1e9 or not math.isfinite(lo + hi)):
                raise ValueError(f"{key} needs finite min and max bounds.")
        elif kind == "choice":
            opts = field.get("options")
            if not isinstance(opts, list) or not 1 <= len(opts) <= 20 or any(
                not isinstance(opt, str) or not 1 <= len(opt) <= 60 for opt in opts
            ):
                raise ValueError(f"{key} needs a list of 1 to 20 text choices.")
        elif kind != "boolean":
            raise ValueError(f"Unknown control type for {key}.")
        label = field.get("label", key.replace("_", " ").capitalize())
        if not isinstance(label, str) or not 1 <= len(label) <= 80:
            raise ValueError(f"{key} needs a short text label.")
        allowed = ("type", "default", "options") if kind == "choice" else (
            ("type", "default", "min", "max") if kind in ("number", "integer") else
            ("type", "default")
        )
        schema[key] = {"label": label, **{item: field[item] for item in allowed}}
    validate_values(schema, defaults(schema))
    return schema


def defaults(schema):
    return {key: field["default"] for key, field in schema.items()}
