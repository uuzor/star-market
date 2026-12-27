from sqlalchemy.orm import sessionmaker

from pm_indexer.models import Market, Order, Position
from pm_indexer.reconcile import Reconciler
from pm_indexer.projector import Ingestor
from tests.helpers import ALICE, BOB, MARKET_ID, P50, P60, SHARE, market_created, place, split, trade


class FakeView:
    def market(self, market_id):
        assert market_id == MARKET_ID
        return {
            "close_at": 4_102_444_800,
            "refund_after": 4_102_444_800 + 7 * 24 * 60 * 60,
            "resolved": False,
            "winning_outcome": 255,
            "yes_supply": 10 * SHARE,
            "no_supply": 10 * SHARE,
            "collateral": 10 * SHARE,
        }

    def order(self, order_id):
        if order_id == 1:
            return {
                "market_id": MARKET_ID,
                "owner": ALICE,
                "outcome": 0,
                "side": 0,
                "price": P60,
                "remaining": 6 * SHARE,
                "escrow": 36 * SHARE,
                "active": True,
            }
        assert order_id == 2
        return {
            "market_id": MARKET_ID,
            "owner": BOB,
            "outcome": 0,
            "side": 1,
            "price": P50,
            "remaining": 6 * SHARE,
            "escrow": 6 * SHARE,
            "active": True,
        }

    def balance(self, market_id, outcome, owner):
        assert market_id == MARKET_ID
        if owner == ALICE:
            return 14 * SHARE if outcome == 0 else 10 * SHARE
        return 0


def test_reconcile_repairs_market_order_and_position(ingestor: Ingestor) -> None:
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
        market = session.get(Market, MARKET_ID)
        order = session.get(Order, 1)
        position = session.get(Position, (MARKET_ID, ALICE, 0))
        assert market is not None and order is not None and position is not None
        market.close_at = 1
        order.remaining = 0
        order.status = "filled"
        position.balance = 0
        session.commit()

    reconciler = Reconciler(ingestor.sessions, FakeView())
    report = reconciler.reconcile_market(MARKET_ID)

    assert report.markets_checked == 1
    assert report.orders_checked == 2
    assert report.positions_checked == 4
    assert report.repairs >= 4

    with ingestor.sessions() as session:
        market = session.get(Market, MARKET_ID)
        order = session.get(Order, 1)
        position = session.get(Position, (MARKET_ID, ALICE, 0))
        assert market is not None and market.close_at == 4_102_444_800
        assert order is not None and order.remaining == 6 * SHARE and order.status == "open"
        assert position is not None and position.balance == 14 * SHARE


def test_reconcile_dry_run_does_not_write(ingestor: Ingestor) -> None:
    ingestor.ingest(market_created(1))
    with ingestor.sessions() as session:
        market = session.get(Market, MARKET_ID)
        assert market is not None
        market.close_at = 1
        session.commit()

    report = Reconciler(ingestor.sessions, FakeView(), dry_run=True).reconcile_market(
        MARKET_ID
    )
    assert report.repairs >= 1
    with ingestor.sessions() as session:
        assert session.get(Market, MARKET_ID).close_at == 1
