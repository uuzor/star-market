from datetime import datetime, timezone
from types import SimpleNamespace

import pytest

from pm_indexer.config import Settings
from pm_indexer.db import session_factory
from pm_indexer.models import Market
from pm_indexer.soroban_events import SorobanEventClient, SorobanIngestor
from tests.helpers import CONTRACT_ID, MARKET_ID, market_created


def _event(ledger: int, suffix: int, name: str = "MarketCreated"):
    return SimpleNamespace(
        event_type="contract",
        ledger=ledger,
        ledger_close_at=datetime(2026, 12, 25, 23, 25, tzinfo=timezone.utc),
        contract_id=CONTRACT_ID,
        id=f"{ledger:019d}-{suffix:010d}",
        topic=[
            "AAAADwAAAA5tYXJrZXRfY3JlYXRlZAAA",
        ],
        value="AAAAEQAAAAEAAAADAAAADwAAAAhjbG9zZV9hdAAAAAUAAAAAazBbAQAAAA8AAAAJbWFya2V0X2lkAAAAAAAADQAAACDNzc3Nzc3Nzc3Nzc3Nzc3Nzc3Nzc3Nzc3Nzc3Nzc3NzQAAAA8AAAAMcmVmdW5kX2FmdGVyAAAABQAAAABrOZWB",
        transaction_hash=f"tx-{ledger}-{suffix}",
        transaction_index=7,
        operation_index=0,
    )


class FakeServer:
    def __init__(self, pages):
        self.pages = pages
        self.calls = []

    def get_latest_ledger(self):
        return SimpleNamespace(sequence=500)

    def get_events(self, **kwargs):
        self.calls.append(kwargs)
        if "cursor" in kwargs:
            return self.pages["cursor"]
        return self.pages["first"]


def test_fetch_range_maps_events_and_sequence():
    server = FakeServer(
        {
            "first": SimpleNamespace(
                events=[_event(100, 0), _event(100, 1), _event(101, 0)],
                cursor="ignored",
            )
        }
    )
    client = SorobanEventClient("https://rpc.test", CONTRACT_ID, 10, server=server)
    raw, next_ledger = client.fetch_range(100)

    assert [item["id"] for item in raw] == [100_000_000, 100_000_001, 101_000_000]
    assert raw[0]["tx"] == "tx-100-0"
    assert raw[0]["topic1"].startswith("AAAADw")
    assert raw[0]["ledger_closed_at"].startswith("2026-12-25T23:25")
    assert raw[0]["event_index"] == 0
    assert next_ledger == 102
    assert server.calls[0]["start_ledger"] == 100


def test_fetch_range_uses_cursor_for_pagination():
    server = FakeServer(
        {
            "first": SimpleNamespace(events=[_event(100, 0), _event(100, 1)], cursor="c1"),
            "cursor": SimpleNamespace(events=[_event(101, 0)], cursor="c2"),
        }
    )
    client = SorobanEventClient("https://rpc.test", CONTRACT_ID, 2, server=server)
    raw, next_ledger = client.fetch_range(100)

    assert len(raw) == 3
    assert server.calls[1]["cursor"] == "c1"
    assert next_ledger == 102


def test_fetch_range_empty_advances_to_head():
    server = FakeServer(
        {
            "first": SimpleNamespace(events=[], cursor="unused"),
        }
    )
    client = SorobanEventClient("https://rpc.test", CONTRACT_ID, 10, server=server)
    raw, next_ledger = client.fetch_range(100)

    assert raw == []
    assert next_ledger == 501


def test_soroban_ingestor_uses_ledger_cursor(settings, engine):
    class Source:
        def latest_ledger(self):
            return 500

        def fetch_range(self, start):
            assert start == 400
            return [market_created(400)], 501

    configured = Settings(**{**settings.__dict__, "soroban_start_ledger": 400})
    ingestor = SorobanIngestor(
        configured, Source(), session_factory(engine), engine
    )

    assert ingestor.sync_once() == 1
    assert ingestor.cursor() == 501
    with session_factory(engine)() as session:
        assert session.get(Market, MARKET_ID) is not None


def test_soroban_source_does_not_require_mercury_auth():
    configured = Settings(
        clob_contract_id=CONTRACT_ID,
        event_source="soroban",
        mercury_auth="",
    )
    configured.require_sync_config()


def test_mercury_source_still_requires_auth():
    configured = Settings(
        clob_contract_id=CONTRACT_ID,
        event_source="mercury",
        mercury_auth="",
    )
    with pytest.raises(RuntimeError, match="MERCURY_AUTH"):
        configured.require_sync_config()


def test_fetch_range_clamps_cursor_at_head():
    class HeadServer:
        def get_latest_ledger(self):
            return SimpleNamespace(sequence=500)

        def get_events(self, **kwargs):
            raise RuntimeError("startLedger must be within the ledger range: 1 - 500")

    client = SorobanEventClient("https://rpc.test", CONTRACT_ID, 10, server=HeadServer())
    raw, next_ledger = client.fetch_range(500)

    assert raw == []
    assert next_ledger == 500
