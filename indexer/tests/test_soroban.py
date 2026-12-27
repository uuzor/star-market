from datetime import datetime, timezone
from types import SimpleNamespace

from pm_indexer.soroban import (
    SorobanLedgerResolver,
    SorobanViewClient,
)
from tests.helpers import ALICE, MARKET_ID, P60, SHARE


class FakeAssembled:
    def __init__(self, result):
        self.result = result


class FakeContractClient:
    def __init__(self):
        self.calls = []

    def invoke(self, function, params, parse_result_xdr_fn=None):
        self.calls.append((function, params))
        if function == "market":
            return FakeAssembled(
                {
                    "close_at": 4_102_444_800,
                    "refund_after": 4_102_444_800 + 7 * 24 * 60 * 60,
                    "resolved": False,
                    "winning_outcome": 255,
                    "yes_supply": 10 * SHARE,
                    "no_supply": 10 * SHARE,
                    "collateral": 10 * SHARE,
                }
            )
        if function == "order":
            return FakeAssembled(
                {
                    "market_id": MARKET_ID,
                    "owner": ALICE,
                    "outcome": 0,
                    "side": 0,
                    "price": P60,
                    "remaining": 10 * SHARE,
                    "escrow": 60 * SHARE,
                    "active": True,
                }
            )
        if function == "balance":
            return FakeAssembled(10 * SHARE)
        if function == "order_count":
            return FakeAssembled(3)
        raise AssertionError(function)


def test_view_calls_build_arguments_and_parse() -> None:
    fake = FakeContractClient()
    view = SorobanViewClient("C" * 56, "https://rpc.test", "Test", client=fake)
    assert view.market(MARKET_ID)["close_at"] == 4_102_444_800
    assert view.order(7)["remaining"] == 10 * SHARE
    assert view.balance(MARKET_ID, 0, ALICE) == 10 * SHARE
    assert view.order_count() == 3
    assert [call[0] for call in fake.calls] == [
        "market",
        "order",
        "balance",
        "order_count",
    ]


def test_ledger_resolver_reads_ledger_and_time() -> None:
    class FakeServer:
        def get_transaction(self, tx_hash):
            assert tx_hash == "abc"
            return SimpleNamespace(ledger=12345, create_at=1_700_000_000)

    resolver = SorobanLedgerResolver("https://rpc.test", server=FakeServer())
    ledger, closed_at = resolver.metadata("abc")
    assert ledger == 12345
    assert closed_at == datetime.fromtimestamp(1_700_000_000, tz=timezone.utc)
