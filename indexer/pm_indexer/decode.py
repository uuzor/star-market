from __future__ import annotations

import re
from dataclasses import dataclass
from typing import Any

from stellar_sdk.address import Address
from stellar_sdk.scval import to_native
from stellar_sdk.xdr.sc_val import SCVal


class DecodeError(ValueError):
    pass


# Field order is only used when an event arrives as a positional Vec instead
# of the default Map. Contract events use data_format = "map".
EVENT_FIELDS: dict[str, list[str]] = {
    "market_created": [
        "market_id",
        "outcome_count",
        "close_at",
        "end_time",
        "refund_after",
        "metadata_hash",
        "metadata_uri",
    ],
    "split": ["market_id", "owner", "amount"],
    "merged": ["market_id", "owner", "amount"],
    "outcome_transferred": ["market_id", "outcome", "from", "to", "amount"],
    "order_placed": [
        "order_id",
        "market_id",
        "owner",
        "outcome",
        "side",
        "price",
        "amount",
    ],
    "order_cancelled": ["order_id", "owner", "remaining"],
    "trade_matched": [
        "buy_order_id",
        "sell_order_id",
        "market_id",
        "outcome",
        "amount",
        "price",
    ],
    "complete_set_minted": ["order_ids", "market_id", "amount"],
    "complete_set_merged": ["order_ids", "market_id", "amount"],
    "market_resolved": ["market_id", "outcome"],
    "redeemed": ["market_id", "owner", "payout"],
    "refunded": ["market_id", "owner", "payout"],
    "betting_closed_early": ["market_id", "closed_at", "by"],
    "paused_set": ["paused"],
    "resolver_set": ["resolver"],
    "trusted_relay_set": ["chain", "address"],
    "result_applied": ["market_id", "outcome", "resolved_at", "source_chain"],
}

_CAMEL_BOUNDARY = re.compile(r"(?<!^)(?=[A-Z])")


@dataclass(frozen=True)
class DecodedEvent:
    name: str
    payload: dict[str, Any]
    topics: list[Any]


def _snake(name: str) -> str:
    return _CAMEL_BOUNDARY.sub("_", name).lower()


def _normalize(value: Any) -> Any:
    if isinstance(value, Address):
        return value.address
    if isinstance(value, bytes):
        return value.hex()
    if isinstance(value, dict):
        return {str(k): _normalize(v) for k, v in value.items()}
    if isinstance(value, (list, tuple)):
        return [_normalize(v) for v in value]
    if isinstance(value, SCVal):
        return value.to_json()
    return value


def _decode_scval(value: str) -> Any:
    if not value:
        raise DecodeError("empty ScVal")
    try:
        return _normalize(to_native(SCVal.from_xdr(value)))
    except Exception as exc:
        raise DecodeError(f"invalid ScVal: {exc}") from exc


def decode_event(topics: list[str], data: str) -> DecodedEvent:
    if not topics:
        raise DecodeError("event has no topics")
    native_topics = [_decode_scval(t) for t in topics if t]
    if not native_topics:
        raise DecodeError("event has no decodable topics")
    raw_name = native_topics[0]
    if not isinstance(raw_name, str):
        raise DecodeError(f"event name is not a symbol: {raw_name!r}")
    name = _snake(raw_name)
    native_data = _decode_scval(data) if data else None

    if native_data is None:
        payload: dict[str, Any] = {}
    elif isinstance(native_data, dict):
        payload = {str(k): v for k, v in native_data.items()}
    elif isinstance(native_data, list):
        fields = EVENT_FIELDS.get(name, [])
        if len(fields) != len(native_data):
            payload = {"_data": native_data}
        else:
            payload = dict(zip(fields, native_data))
    else:
        fields = EVENT_FIELDS.get(name, [])
        payload = {fields[0]: native_data} if len(fields) == 1 else {"value": native_data}

    return DecodedEvent(name=name, payload=payload, topics=native_topics)
