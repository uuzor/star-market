from sqlalchemy import select

from pm_indexer.models import CompleteSet, Market, Order, Position, Trade
from pm_indexer.projector import Ingestor
from tests.helpers import (
    ALICE,
    BOB,
    CAROL,
    MARKET_ID,
    P40,
    P50,
    P60,
    SHARE,
    cancel,
    complete_set,
    market_created,
    place,
    redeem,
    refunded,
    resolve,
    split,
    trade,
)


def _book_state(ingestor: Ingestor) -> tuple[Order, Order, Trade]:
    with ingestor.sessions() as session:
        buy = session.get(Order, 1)
        sell = session.get(Order, 2)
        t = session.execute(select(Trade)).scalars().one()
    assert buy is not None and sell is not None
    return buy, sell, t


def test_idempotent_ingest(ingestor: Ingestor) -> None:
    raw = market_created(1)
    assert ingestor.ingest(raw) is True
    assert ingestor.ingest(raw) is False
    with ingestor.sessions() as session:
        assert session.get(Market, MARKET_ID) is not None
        assert len(session.execute(select(Market)).scalars().all()) == 1


def test_split_trade_cancel(ingestor: Ingestor) -> None:
    for raw in [
        market_created(1),
        split(2, ALICE),
        place(3, 1, ALICE, 0, 0, P60),
        split(4, BOB),
        place(5, 2, BOB, 0, 1, P50),
        trade(6, 1, 2, 0, 4 * SHARE, P50),
    ]:
        ingestor.ingest(raw)

    buy, sell, t = _book_state(ingestor)
    assert buy.remaining == 6 * SHARE
    assert sell.remaining == 6 * SHARE
    assert t.amount == 4 * SHARE
    assert t.price == P50
    with ingestor.sessions() as session:
        alice = session.get(Position, (MARKET_ID, ALICE, 0))
        bob = session.get(Position, (MARKET_ID, BOB, 0))
        assert alice is not None and alice.balance == 14 * SHARE
        assert bob is not None and bob.balance == 0

    ingestor.ingest(cancel(7, 2, BOB, 6 * SHARE))
    with ingestor.sessions() as session:
        bob = session.get(Position, (MARKET_ID, BOB, 0))
        sell = session.get(Order, 2)
        assert bob is not None and bob.balance == 6 * SHARE
        assert sell is not None and sell.status == "cancelled" and sell.remaining == 0


def test_complete_set_mint(ingestor: Ingestor) -> None:
    for raw in [
        market_created(1),
        split(2, ALICE),
        split(3, BOB),
        place(4, 1, ALICE, 0, 0, P60),
        place(5, 2, BOB, 1, 0, P40),
        complete_set(6, "mint", 1, 2, 4 * SHARE),
    ]:
        ingestor.ingest(raw)

    with ingestor.sessions() as session:
        market = session.get(Market, MARKET_ID)
        yes = session.get(Order, 1)
        no = session.get(Order, 2)
        alice = session.get(Position, (MARKET_ID, ALICE, 0))
        bob = session.get(Position, (MARKET_ID, BOB, 1))
        sets = session.execute(select(CompleteSet)).scalars().all()
        assert market is not None
        assert market.yes_supply == 24 * SHARE
        assert market.no_supply == 24 * SHARE
        assert market.collateral == 24 * SHARE
        assert yes is not None and yes.remaining == 6 * SHARE
        assert no is not None and no.remaining == 6 * SHARE
        assert alice is not None and alice.balance == 14 * SHARE
        assert bob is not None and bob.balance == 14 * SHARE
        assert len(sets) == 1


def test_refund_projection(ingestor: Ingestor) -> None:
    for raw in [
        market_created(1),
        split(2, ALICE),
        refunded(3, ALICE, 10 * SHARE),
    ]:
        ingestor.ingest(raw)

    with ingestor.sessions() as session:
        market = session.get(Market, MARKET_ID)
        yes = session.get(Position, (MARKET_ID, ALICE, 0))
        no = session.get(Position, (MARKET_ID, ALICE, 1))
        assert market is not None
        assert market.yes_supply == 0 and market.no_supply == 0
        assert market.collateral == 0 and not market.resolved
        assert yes is not None and yes.balance == 0
        assert no is not None and no.balance == 0


def test_resolve_and_redeem(ingestor: Ingestor) -> None:
    for raw in [
        market_created(1),
        split(2, ALICE),
        resolve(3, 0),
        redeem(4, ALICE, 10 * SHARE),
    ]:
        ingestor.ingest(raw)

    with ingestor.sessions() as session:
        market = session.get(Market, MARKET_ID)
        pos = session.get(Position, (MARKET_ID, ALICE, 0))
        assert market is not None and market.resolved
        assert market.winning_outcome == 0
        assert pos is not None and pos.balance == 0

def test_multi_outcome_complete_set(ingestor: Ingestor) -> None:
    for raw in [
        market_created(1, outcome_count=3),
        split(2, ALICE),
        split(3, BOB),
        split(4, CAROL),
        place(5, 1, ALICE, 0, 0, 3_000_000),
        place(6, 2, BOB, 1, 0, 3_000_000),
        place(7, 3, CAROL, 2, 0, 4_000_000),
        complete_set(8, "mint", 1, 2, 4 * SHARE, order_ids=[1, 2, 3]),
    ]:
        ingestor.ingest(raw)

    with ingestor.sessions() as session:
        market = session.get(Market, MARKET_ID)
        assert market is not None
        assert market.outcome_count == 3
        assert market.supplies == [34 * SHARE, 34 * SHARE, 34 * SHARE]
        assert market.collateral == 34 * SHARE
        assert session.get(Position, (MARKET_ID, CAROL, 0)).balance == 10 * SHARE
        assert session.get(Position, (MARKET_ID, CAROL, 1)).balance == 10 * SHARE
        assert session.get(Position, (MARKET_ID, CAROL, 2)).balance == 14 * SHARE


def test_market_recreation_updates_creation_provenance(ingestor) -> None:
    first = market_created(1, close_at=4_102_444_800, end_time=4_102_444_800)
    second = market_created(2, close_at=4_103_049_600, end_time=4_103_049_600)
    second["contract_id"] = "C" + "B" * 55
    assert ingestor.ingest(first)
    assert ingestor.ingest(second)

    from pm_indexer.models import Market
    with ingestor.sessions() as session:
        market = session.get(Market, MARKET_ID)
        assert market is not None
        assert market.created_event_id == 2
        assert market.close_at == 4_103_049_600
        assert market.end_time == 4_103_049_600
