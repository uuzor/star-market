from __future__ import annotations

import re

from stellar_sdk.keypair import Keypair
from stellar_sdk.xdr.sc_val import SCVal

CONTRACT_ID = "CAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABSC4"
MARKET_ID = "ab" * 32
ALICE = Keypair.random().public_key
BOB = Keypair.random().public_key
CAROL = Keypair.random().public_key
SHARE = 10_000_000
FUND = 1_000_000_000
P60 = 6_000_000
P40 = 4_000_000
P50 = 5_000_000
CLOSE_AT = 4_102_444_800  # 2100-01-01
REFUND_AFTER = CLOSE_AT + 7 * 24 * 60 * 60

_INT128 = {
    "amount",
    "price",
    "payout",
    "remaining",
    "yes_supply",
    "no_supply",
    "collateral",
}
_U64 = {
    "order_id",
    "close_at",
    "end_time",
    "refund_after",
    "resolved_at",
    "closed_at",
    "buy_order_id",
    "sell_order_id",
    "yes_order_id",
    "no_order_id",
}
_U32 = {"outcome", "side", "outcome_count"}
_BOOL = {"paused"}
_BYTES32 = {"market_id", "metadata_hash"}
_ADDRESS = {"owner", "from", "to", "resolver", "by"}

_CAMEL = re.compile(r"(?<!^)(?=[A-Z])")


def snake(name: str) -> str:
    return _CAMEL.sub("_", name).lower()


def _value_scval(field: str, value):
    if field in _INT128:
        return {"i128": str(value)}
    if field in _U64:
        return {"u64": int(value)}
    if field in _U32:
        return {"u32": int(value)}
    if field in _BOOL:
        return {"bool": bool(value)}
    if field in _BYTES32:
        return {"bytes": value}
    if field in _ADDRESS:
        return {"address": value}
    if field == "order_ids":
        return {"vec": [{"u64": str(item)} for item in value]}
    if isinstance(value, bool):
        return {"bool": value}
    if isinstance(value, int):
        return {"i128": str(value)}
    return {"string": str(value)}


def event(event_id: int, name: str, payload: dict, tx: str | None = None) -> dict:
    topic = SCVal.from_json_dict({"symbol": snake(name)}).to_xdr()
    data = SCVal.from_json_dict(
        {
            "map": [
                {"key": {"symbol": k}, "val": _value_scval(k, v)}
                for k, v in payload.items()
            ]
        }
    ).to_xdr()
    return {
        "id": event_id,
        "contract_id": CONTRACT_ID,
        "topic1": topic,
        "data": data,
        "tx": tx or f"{event_id:064x}",
        "event_index": 0,
    }


def market_created(
    event_id: int,
    close_at: int = CLOSE_AT,
    refund_after: int = REFUND_AFTER,
    outcome_count: int = 2,
    end_time: int = CLOSE_AT,
    metadata_hash: str = "00" * 32,
    metadata_uri: str = "",
    tx: str | None = None,
) -> dict:
    return event(
        event_id,
        "MarketCreated",
        {
            "market_id": MARKET_ID,
            "outcome_count": outcome_count,
            "close_at": close_at,
            "end_time": end_time,
            "refund_after": refund_after,
            "metadata_hash": metadata_hash,
            "metadata_uri": metadata_uri,
        },
        tx=tx,
    )


def refunded(event_id: int, owner: str, payout: int = 10 * SHARE) -> dict:
    return event(
        event_id, "Refunded", {"market_id": MARKET_ID, "owner": owner, "payout": payout}
    )


def split(event_id: int, owner: str, amount: int = 10 * SHARE) -> dict:
    return event(
        event_id, "Split", {"market_id": MARKET_ID, "owner": owner, "amount": amount}
    )


def place(
    event_id: int,
    order_id: int,
    owner: str,
    outcome: int,
    side: int,
    price: int,
    amount: int = 10 * SHARE,
) -> dict:
    return event(
        event_id,
        "OrderPlaced",
        {
            "order_id": order_id,
            "market_id": MARKET_ID,
            "owner": owner,
            "outcome": outcome,
            "side": side,
            "price": price,
            "amount": amount,
        },
    )


def trade(
    event_id: int, buy_id: int, sell_id: int, outcome: int, amount: int, price: int
) -> dict:
    return event(
        event_id,
        "TradeMatched",
        {
            "buy_order_id": buy_id,
            "sell_order_id": sell_id,
            "market_id": MARKET_ID,
            "outcome": outcome,
            "amount": amount,
            "price": price,
        },
    )


def complete_set(
    event_id: int,
    kind: str,
    yes_id: int,
    no_id: int,
    amount: int,
    order_ids: list[int] | None = None,
) -> dict:
    name = "CompleteSetMinted" if kind == "mint" else "CompleteSetMerged"
    return event(
        event_id,
        name,
        {
            "order_ids": order_ids if order_ids is not None else [yes_id, no_id],
            "market_id": MARKET_ID,
            "amount": amount,
        },
    )


def cancel(event_id: int, order_id: int, owner: str, remaining: int) -> dict:
    return event(
        event_id,
        "OrderCancelled",
        {"order_id": order_id, "owner": owner, "remaining": remaining},
    )


def resolve(event_id: int, outcome: int = 0) -> dict:
    return event(event_id, "MarketResolved", {"market_id": MARKET_ID, "outcome": outcome})


def paused_set(event_id: int, paused: bool) -> dict:
    return event(event_id, "PausedSet", {"paused": paused})


def close_betting_early(event_id: int, closed_at: int, by: str = ALICE) -> dict:
    return event(
        event_id,
        "BettingClosedEarly",
        {"market_id": MARKET_ID, "closed_at": closed_at, "by": by},
    )


def result_applied(
    event_id: int,
    outcome: int = 0,
    resolved_at: int = 1_800_000_000,
    source_chain: str = "polygon-sepolia",
    tx: str | None = None,
) -> dict:
    return event(
        event_id,
        "ResultApplied",
        {
            "market_id": MARKET_ID,
            "outcome": outcome,
            "resolved_at": resolved_at,
            "source_chain": source_chain,
        },
        tx=tx,
    )


def redeem(event_id: int, owner: str, payout: int) -> dict:
    return event(
        event_id, "Redeemed", {"market_id": MARKET_ID, "owner": owner, "payout": payout}
    )
