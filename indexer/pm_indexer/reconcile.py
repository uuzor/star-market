from __future__ import annotations

from dataclasses import asdict, dataclass, field
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import sessionmaker

from .models import Market, Order, Position, utcnow
from .soroban import SorobanViewClient


@dataclass
class ReconcileReport:
    markets_checked: int = 0
    orders_checked: int = 0
    positions_checked: int = 0
    repairs: int = 0
    changes: list[str] = field(default_factory=list)
    errors: list[str] = field(default_factory=list)

    def as_dict(self) -> dict:
        return asdict(self)


class Reconciler:
    """Repair event projections from the contract's read-only views."""

    def __init__(
        self,
        sessions: sessionmaker,
        view: SorobanViewClient,
        dry_run: bool = False,
    ) -> None:
        self.sessions = sessions
        self.view = view
        self.dry_run = dry_run

    def reconcile_all(self) -> ReconcileReport:
        with self.sessions() as session:
            market_ids = session.execute(select(Market.market_id)).scalars().all()
        report = ReconcileReport()
        for market_id in market_ids:
            try:
                child = self.reconcile_market(market_id)
            except Exception as exc:
                report.errors.append(f"{market_id}: {exc}")
                continue
            report.markets_checked += child.markets_checked
            report.orders_checked += child.orders_checked
            report.positions_checked += child.positions_checked
            report.repairs += child.repairs
            report.changes.extend(child.changes)
            report.errors.extend(child.errors)
        return report

    def reconcile_market(self, market_id: str) -> ReconcileReport:
        chain_market = self.view.market(market_id)
        if chain_market is None:
            raise ValueError(f"market {market_id} not found on chain")

        report = ReconcileReport(markets_checked=1)
        with self.sessions() as session:
            market = session.get(Market, market_id)
            if market is None:
                market = Market(market_id=market_id, close_at=0, refund_after=0)
                session.add(market)
                report.repairs += 1
                report.changes.append(f"market {market_id}: created from chain")

            resolved = bool(chain_market["resolved"])
            expected = {
                "close_at": int(chain_market["close_at"]),
                "refund_after": int(chain_market.get("refund_after", 0)),
                "resolved": resolved,
                "winning_outcome": (
                    int(chain_market["winning_outcome"]) if resolved else None
                ),
                "yes_supply": int(chain_market["yes_supply"]),
                "no_supply": int(chain_market["no_supply"]),
                "collateral": int(chain_market["collateral"]),
            }
            self._repair(session, market, expected, report)

            for order in session.execute(
                select(Order).where(Order.market_id == market_id)
            ).scalars().all():
                report.orders_checked += 1
                chain_order = self.view.order(order.order_id)
                if chain_order is None:
                    report.changes.append(
                        f"order {order.order_id}: missing on chain (kept projection)"
                    )
                    continue
                self._repair_order(session, order, chain_order, report)

            for position in session.execute(
                select(Position).where(Position.market_id == market_id)
            ).scalars().all():
                report.positions_checked += 1
                chain_balance = self.view.balance(
                    market_id, position.outcome, position.owner
                )
                if position.balance != chain_balance:
                    report.repairs += 1
                    report.changes.append(
                        f"balance {position.owner}/{position.outcome}: "
                        f"{position.balance} -> {chain_balance}"
                    )
                    position.balance = chain_balance
                    position.updated_event_id = None

            if self.dry_run:
                session.rollback()
            else:
                session.commit()
        return report

    def _repair(
        self,
        session,
        market: Market,
        expected: dict[str, Any],
        report: ReconcileReport,
    ) -> None:
        for attr, wanted in expected.items():
            if getattr(market, attr) != wanted:
                report.repairs += 1
                report.changes.append(
                    f"market {market.market_id}.{attr}: "
                    f"{getattr(market, attr)!r} -> {wanted!r}"
                )
                setattr(market, attr, wanted)
        if not self.dry_run:
            market.updated_event_id = None
            market.updated_at = utcnow()

    def _repair_order(
        self,
        session,
        order: Order,
        chain_order: dict[str, Any],
        report: ReconcileReport,
    ) -> None:
        remaining = int(chain_order["remaining"])
        active = bool(chain_order["active"])
        if active and remaining > 0:
            status = "open"
        elif order.status == "cancelled" and not active and remaining == 0:
            status = "cancelled"
        elif remaining == 0:
            status = "filled"
        else:
            status = "cancelled"
        expected = {
            "market_id": str(chain_order["market_id"]),
            "owner": str(chain_order["owner"]),
            "outcome": int(chain_order["outcome"]),
            "side": int(chain_order["side"]),
            "price": int(chain_order["price"]),
            "remaining": remaining,
            "status": status,
        }
        for attr, wanted in expected.items():
            if getattr(order, attr) != wanted:
                report.repairs += 1
                report.changes.append(
                    f"order {order.order_id}.{attr}: "
                    f"{getattr(order, attr)!r} -> {wanted!r}"
                )
                setattr(order, attr, wanted)
        if not self.dry_run:
            order.updated_at = utcnow()
