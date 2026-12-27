from pm_indexer.decode import decode_event
from tests.helpers import ALICE, MARKET_ID, P60, SHARE, place


def test_decode_order_placed_map() -> None:
    raw = place(1, 7, ALICE, outcome=0, side=0, price=P60, amount=10 * SHARE)
    decoded = decode_event([raw["topic1"]], raw["data"])
    assert decoded.name == "order_placed"
    assert decoded.payload == {
        "order_id": 7,
        "market_id": MARKET_ID,
        "owner": ALICE,
        "outcome": 0,
        "side": 0,
        "price": P60,
        "amount": 10 * SHARE,
    }


def test_decode_bad_xdr() -> None:
    import pytest

    from pm_indexer.decode import DecodeError

    with pytest.raises(DecodeError):
        decode_event(["not-base64"], "also-not-base64")


def test_snake_case_event_name() -> None:
    from tests.helpers import event

    raw = event(1, "MarketResolved", {"market_id": MARKET_ID, "outcome": 1})
    decoded = decode_event([raw["topic1"]], raw["data"])
    assert decoded.name == "market_resolved"
    assert decoded.payload["outcome"] == 1
