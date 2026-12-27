from datetime import datetime, timezone

from pm_indexer.models import RawEvent, Trade
from pm_indexer.projector import Ingestor
from tests.helpers import ALICE, BOB, MARKET_ID, P50, P60, SHARE, market_created, place, split, trade


class FakeResolver:
    def __init__(self):
        self.calls = []

    def metadata(self, tx_hash):
        self.calls.append(tx_hash)
        return 777, datetime(2024, 1, 2, 3, 4, 5, tzinfo=timezone.utc)


def test_ledger_enrichment_populates_raw_and_trade(ingestor: Ingestor) -> None:
    resolver = FakeResolver()
    ingestor.ledger_resolver = resolver
    for raw in [
        market_created(1),
        split(2, ALICE),
        place(3, 1, ALICE, 0, 0, P60),
        split(4, BOB),
        place(5, 2, BOB, 0, 1, P50),
        trade(6, 1, 2, 0, 4 * SHARE, P50),
    ]:
        ingestor.ingest(raw)

    assert len(resolver.calls) == 6
    with ingestor.sessions() as session:
        raw = session.get(RawEvent, 6)
        t = session.get(Trade, "trade:6")
        assert raw is not None and raw.ledger == 777
        assert t is not None and t.ledger == 777
        assert t.created_at.replace(tzinfo=None) == datetime(2024, 1, 2, 3, 4, 5)


def test_ledger_enrichment_is_cached_per_tx(ingestor: Ingestor) -> None:
    resolver = FakeResolver()
    ingestor.ledger_resolver = resolver
    raw = market_created(1)
    raw["tx"] = "same-tx"
    ingestor.ingest(raw)
    raw2 = split(2, ALICE)
    raw2["tx"] = "same-tx"
    ingestor.ingest(raw2)
    assert resolver.calls == ["same-tx"]


def test_ledger_backfill_updates_existing_rows(ingestor: Ingestor) -> None:
    for raw in [
        market_created(1),
        split(2, ALICE),
        place(3, 1, ALICE, 0, 0, P60),
        split(4, BOB),
        place(5, 2, BOB, 0, 1, P50),
        trade(6, 1, 2, 0, 4 * SHARE, P50),
    ]:
        ingestor.ingest(raw)

    with ingestor.sessions() as session:
        assert session.get(RawEvent, 6).ledger is None

    ingestor.ledger_resolver = FakeResolver()
    assert ingestor.enrich_pending_ledgers() == 6
    with ingestor.sessions() as session:
        raw = session.get(RawEvent, 6)
        t = session.get(Trade, "trade:6")
        assert raw is not None and raw.ledger == 777
        assert t is not None and t.ledger == 777
        assert t.created_at.replace(tzinfo=None) == datetime(2024, 1, 2, 3, 4, 5)
