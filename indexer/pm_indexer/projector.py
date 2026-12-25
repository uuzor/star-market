from __future__ import annotations

import logging
import threading
from datetime import datetime, timezone
from typing import Any

from sqlalchemy.orm import Session, sessionmaker

from .config import Settings
from .decode import DecodeError, decode_event
from .models import (
    CompleteSet,
    Market,
    Order,
    Position,
    RawEvent,
    SyncState,
    Trade,
    utcnow,
)
from .mercury import MercuryClient

log = logging.getLogger(__name__)

CURSOR_KEY = "mercury_cursor"
SIDE_BUY = 0
SIDE_SELL = 1


class Ingestor:
    def __init__(
        self,
        settings: Settings,
        client: MercuryClient,
        sessions: sessionmaker,
    ) -> None:
        self.settings = settings
        self.client = client
        self.sessions = sessions
        self._lock = threading.Lock()

    def cursor(self) -> int:
        with self.sessions() as session:
            state = session.get(SyncState, CURSOR_KEY)
            return int(state.value) if state else self.settings.start_cursor

    def _set_cursor(self, cursor: int) -> None:
        with self.sessions() as session:
            state = session.get(SyncState, CURSOR_KEY)
            if state is None:
                session.add(SyncState(key=CURSOR_KEY, value=str(cursor)))
            else:
                state.value = str(cursor)
            session.commit()

    def sync_once(self) -> int:
        self.settings.require_sync_config()
        with self._lock:
            cursor = self.cursor()
            total = 0
            while True:
                events = self.client.fetch_events(cursor)
                events = [e for e in events if int(e["id"]) > cursor]
                if not events:
                    break
                events.sort(key=lambda e: int(e["id"]))
                for raw in events:
                    self.ingest(raw)
                    total += 1
                cursor = max(int(e["id"]) for e in events)
                self._set_cursor(cursor)
                if len(events) < self.settings.page_limit:
                    break
            with self.sessions() as session:
                state = session.get(SyncState, "last_sync_at")
                stamp = utcnow().isoformat()
                if state is None:
                    session.add(SyncState(key="last_sync_at", value=stamp))
                else:
                    state.value = stamp
                session.commit()
            return total

    def ingest(self, raw: dict[str, Any]) -> bool:
        event_id = int(raw["id"])
        contract_id = str(raw.get("contract_id") or self.settings.clob_contract_id)
        topics = [
            raw[f"topic{i}"]
            for i in range(1, 11)
            if raw.get(f"topic{i}") is not None
        ]
        data = str(raw.get("data") or "")
        tx_hash = str(raw.get("tx") or raw.get("tx_hash") or "")
        event_index = raw.get("event_index")
        ledger = raw.get("ledger") or raw.get("ledger_sequence")
        closed_at = _parse_time(raw.get("ledger_closed_at") or raw.get("closed_at"))

        with self.sessions() as session:
            if session.get(RawEvent, event_id) is not None:
                return False
            row = RawEvent(
                id=event_id,
                contract_id=contract_id,
                tx_hash=tx_hash,
                event_index=event_index,
                ledger=ledger,
                ledger_closed_at=closed_at,
                topics=topics,
                data=data,
            )
            session.add(row)
            session.flush()
            try:
                decoded = decode_event(topics, data)
            except DecodeError as exc:
                row.processed_at = utcnow()
                session.commit()
                log.warning("undecodable event %s: %s", event_id, exc)
                return True
            row.event_name = decoded.name
            row.payload = decoded.payload
            self._apply(session, event_id, decoded.name, decoded.payload)
            row.processed_at = utcnow()
            session.commit()
            return True

    def _apply(
        self, session: Session, event_id: int, name: str, p: dict[str, Any]
    ) -> None:
        if name == "market_created":
            self._market(
                session, p["market_id"], close_at=int(p["close_at"]), event_id=event_id
            )
        elif name == "split":
            self._split(session, p, event_id, 1)
        elif name == "merged":
            self._split(session, p, event_id, -1)
        elif name == "outcome_transferred":
            self._transfer(session, p, event_id)
        elif name == "order_placed":
            self._place(session, p, event_id)
        elif name == "order_cancelled":
            self._cancel(session, p, event_id)
        elif name == "trade_matched":
            self._trade(session, p, event_id)
        elif name == "complete_set_minted":
            self._complete_set(session, p, event_id, "mint")
        elif name == "complete_set_merged":
            self._complete_set(session, p, event_id, "merge")
        elif name in {"market_resolved", "result_applied"}:
            self._resolve(session, p, event_id)
        elif name == "redeemed":
            self._redeem(session, p, event_id)
        # paused_set, resolver_set, trusted_relay_set are operational metadata.

    def _market(
        self,
        session: Session,
        market_id: str,
        close_at: int | None = None,
        event_id: int | None = None,
    ) -> Market:
        market = session.get(Market, market_id)
        if market is None:
            market = Market(
                market_id=market_id,
                close_at=close_at or 0,
                resolved=False,
                yes_supply=0,
                no_supply=0,
                collateral=0,
                created_event_id=event_id,
            )
            session.add(market)
        elif close_at and not market.close_at:
            market.close_at = close_at
        if event_id is not None:
            market.updated_event_id = event_id
        return market

    def _position(
        self,
        session: Session,
        market_id: str,
        owner: str,
        outcome: int,
        delta: int,
        event_id: int,
    ) -> None:
        pos = session.get(Position, (market_id, owner, outcome))
        if pos is None:
            pos = Position(
                market_id=market_id, owner=owner, outcome=outcome, balance=0
            )
            session.add(pos)
        pos.balance += delta
        pos.updated_event_id = event_id
        if pos.balance < 0:
            log.warning(
                "negative position market=%s owner=%s outcome=%s balance=%s",
                market_id,
                owner,
                outcome,
                pos.balance,
            )

    def _split(
        self, session: Session, p: dict[str, Any], event_id: int, sign: int
    ) -> None:
        mid, owner, amount = p["market_id"], p["owner"], int(p["amount"])
        market = self._market(session, mid, event_id=event_id)
        for outcome in (0, 1):
            self._position(session, mid, owner, outcome, sign * amount, event_id)
        if sign > 0:
            market.yes_supply += amount
            market.no_supply += amount
            market.collateral += amount
        else:
            market.yes_supply = max(0, market.yes_supply - amount)
            market.no_supply = max(0, market.no_supply - amount)
            market.collateral = max(0, market.collateral - amount)

    def _transfer(self, session: Session, p: dict[str, Any], event_id: int) -> None:
        mid, outcome, amount = p["market_id"], int(p["outcome"]), int(p["amount"])
        self._market(session, mid, event_id=event_id)
        self._position(session, mid, p["from"], outcome, -amount, event_id)
        self._position(session, mid, p["to"], outcome, amount, event_id)

    def _place(self, session: Session, p: dict[str, Any], event_id: int) -> None:
        order_id = int(p["order_id"])
        mid, owner = p["market_id"], p["owner"]
        amount = int(p["amount"])
        self._market(session, mid, event_id=event_id)
        if session.get(Order, order_id) is not None:
            log.warning("duplicate order_placed order_id=%s", order_id)
            return
        session.add(
            Order(
                order_id=order_id,
                market_id=mid,
                owner=owner,
                outcome=int(p["outcome"]),
                side=int(p["side"]),
                price=int(p["price"]),
                original_amount=amount,
                remaining=amount,
                status="open",
                created_event_id=event_id,
                updated_event_id=event_id,
            )
        )
        if int(p["side"]) == SIDE_SELL:
            self._position(
                session, mid, owner, int(p["outcome"]), -amount, event_id
            )

    def _cancel(self, session: Session, p: dict[str, Any], event_id: int) -> None:
        order = session.get(Order, int(p["order_id"]))
        if order is None:
            log.warning("cancel for unknown order_id=%s", p["order_id"])
            return
        cancelled = int(p.get("remaining", order.remaining))
        if order.side == SIDE_SELL:
            self._position(
                session,
                order.market_id,
                order.owner,
                order.outcome,
                cancelled,
                event_id,
            )
        order.remaining = 0
        order.status = "cancelled"
        order.updated_event_id = event_id

    def _trade(self, session: Session, p: dict[str, Any], event_id: int) -> None:
        mid, amount = p["market_id"], int(p["amount"])
        buy = session.get(Order, int(p["buy_order_id"]))
        sell = session.get(Order, int(p["sell_order_id"]))
        if buy is not None:
            buy.remaining = max(0, buy.remaining - amount)
            buy.status = "filled" if buy.remaining == 0 else "open"
            buy.updated_event_id = event_id
        if sell is not None:
            sell.remaining = max(0, sell.remaining - amount)
            sell.status = "filled" if sell.remaining == 0 else "open"
            sell.updated_event_id = event_id
        if buy is not None:
            self._position(session, mid, buy.owner, buy.outcome, amount, event_id)
        trade_id = f"trade:{event_id}"
        if session.get(Trade, trade_id) is None:
            session.add(
                Trade(
                    id=trade_id,
                    market_id=mid,
                    outcome=int(p["outcome"]),
                    buy_order_id=int(p["buy_order_id"]),
                    sell_order_id=int(p["sell_order_id"]),
                    price=int(p["price"]),
                    amount=amount,
                    tx_hash=_tx(session, event_id),
                    ledger=_ledger(session, event_id),
                    event_id=event_id,
                )
            )
        self._market(session, mid, event_id=event_id)

    def _complete_set(
        self, session: Session, p: dict[str, Any], event_id: int, kind: str
    ) -> None:
        mid, amount = p["market_id"], int(p["amount"])
        yes = session.get(Order, int(p["yes_order_id"]))
        no = session.get(Order, int(p["no_order_id"]))
        for order in (yes, no):
            if order is not None:
                order.remaining = max(0, order.remaining - amount)
                order.status = "filled" if order.remaining == 0 else "open"
                order.updated_event_id = event_id
        market = self._market(session, mid, event_id=event_id)
        if kind == "mint":
            market.yes_supply += amount
            market.no_supply += amount
            market.collateral += amount
            if yes is not None:
                self._position(session, mid, yes.owner, 0, amount, event_id)
            if no is not None:
                self._position(session, mid, no.owner, 1, amount, event_id)
        else:
            market.yes_supply = max(0, market.yes_supply - amount)
            market.no_supply = max(0, market.no_supply - amount)
            market.collateral = max(0, market.collateral - amount)
        set_id = f"{kind}:{event_id}"
        if session.get(CompleteSet, set_id) is None:
            session.add(
                CompleteSet(
                    id=set_id,
                    kind=kind,
                    market_id=mid,
                    yes_order_id=int(p["yes_order_id"]),
                    no_order_id=int(p["no_order_id"]),
                    amount=amount,
                    tx_hash=_tx(session, event_id),
                    ledger=_ledger(session, event_id),
                    event_id=event_id,
                )
            )

    def _resolve(self, session: Session, p: dict[str, Any], event_id: int) -> None:
        market = self._market(session, p["market_id"], event_id=event_id)
        market.resolved = True
        market.winning_outcome = int(p["outcome"])

    def _redeem(self, session: Session, p: dict[str, Any], event_id: int) -> None:
        mid, owner = p["market_id"], p["owner"]
        payout = int(p.get("payout", 0))
        market = self._market(session, mid, event_id=event_id)
        for outcome in (0, 1):
            pos = session.get(Position, (mid, owner, outcome))
            if pos is not None:
                if outcome == 0:
                    market.yes_supply = max(0, market.yes_supply - pos.balance)
                else:
                    market.no_supply = max(0, market.no_supply - pos.balance)
                pos.balance = 0
                pos.updated_event_id = event_id
        market.collateral = max(0, market.collateral - payout)


def _parse_time(value: Any) -> datetime | None:
    if value is None:
        return None
    if isinstance(value, (int, float)):
        return datetime.fromtimestamp(value, tz=timezone.utc)
    if isinstance(value, str):
        try:
            return datetime.fromisoformat(value.replace("Z", "+00:00"))
        except ValueError:
            try:
                return datetime.fromtimestamp(float(value), tz=timezone.utc)
            except ValueError:
                return None
    return None


def _tx(session: Session, event_id: int) -> str:
    row = session.get(RawEvent, event_id)
    return row.tx_hash if row else ""


def _ledger(session: Session, event_id: int) -> int | None:
    row = session.get(RawEvent, event_id)
    return row.ledger if row else None
