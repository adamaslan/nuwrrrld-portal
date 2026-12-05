"""Versioned request contract. Unknown fields are rejected."""
import re
from dataclasses import dataclass

VERSION = 1
_FIELDS = {"version", "seat", "prompt"}
# Seats become part of state keys and idempotency keys, so they must be a safe
# token: no ":" (key forging), no spaces or path characters, bounded length.
_SEAT_RE = re.compile(r"[a-z0-9_-]{1,64}")


class ContractError(ValueError):
    pass


@dataclass(frozen=True)
class SeatRequest:
    seat: str
    prompt: str


def parse_request(raw):
    if not isinstance(raw, dict):
        raise ContractError("request must be an object")
    extra = set(raw) - _FIELDS
    if extra:
        raise ContractError(f"unknown fields: {sorted(extra)}")
    missing = _FIELDS - set(raw)
    if missing:
        raise ContractError(f"missing fields: {sorted(missing)}")
    if type(raw["version"]) is not int or raw["version"] != VERSION:
        raise ContractError(f"unsupported version: {raw['version']!r}")
    for k in ("seat", "prompt"):
        if not isinstance(raw[k], str) or not raw[k]:
            raise ContractError(f"{k} must be a non-empty string")
    if not _SEAT_RE.fullmatch(raw["seat"]):
        raise ContractError("seat must match [a-z0-9_-]{1,64}")
    return SeatRequest(seat=raw["seat"], prompt=raw["prompt"])

