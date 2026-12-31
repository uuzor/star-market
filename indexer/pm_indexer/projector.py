from __future__ import annotations

import logging
import threading
from contextlib import contextmanager
from datetime import datetime, timezone
from typing import Any

from sqlalchemy import delete, select, text
from sqlalchemy.engine import Engine
from sqlalchemy.orm import Session, sessionmaker

from .config import Settings
from .decode import DecodeError, decode_event
from .models import (
    CompleteSet,
    Market,
    MarketMetadata,
    Order,
    Position,
    RawEvent,
    SyncState,
    Trade,
    utcnow,
)
from .mercury import MercuryClient
from .soroban import SorobanError, SorobanLedgerResolver

log = logging.getLogger(__name__)

CURSOR_KEY = "mercury_cursor"
SIDE_BUY = 0
SIDE_SELL = 1


class Ingestor:
    cursor_key = CURSOR_KEY

    def __init__(
        self,
        settings: Settings,
        client: MercuryClient,
        sessions: sessionmaker,
        engine: Engine | None = None,
        ledger_resolver: SorobanLedgerResolver | None = None,
    ) -> None:
        self.settings = settings
        self.client = client
        self.sessions = sessions
        self.engine = engine
        self.ledger_resolver = ledger_resolver
        self._lock = threading.Lock()
        self._ledger_cache: dict[str, tuple[int | None, datetime | None]] = {}

    def cursor(self) -> int:
        with self.sessions() as session:
            state = session.get(SyncState, self.cursor_key)
            return int(state.value) if state else self.settings.start_cursor

    def _set_cursor(self, cursor: int) -> None:
        with self.sessions() as session:
            state = session.get(SyncState, self.cursor_key)
            if state is None:
                session.add(SyncState(key=self.cursor_key, value=str(cursor)))
            else:
                state.value = str(cursor)
            session.commit()

    def _mark_synced(self) -> None:
        with self.sessions() as session:
            state = session.get(SyncState, "last_sync_at")
            stamp = utcnow().isoformat()
            if state is None:
                session.add(SyncState(key="last_sync_at", value=stamp))
            else:
                state.value = stamp
            session.commit()

    @contextmanager
    def _sync_guard(self):
        # Process-local lock plus a Postgres session advisory lock. The latter is
        # what stops two API/worker replicas from advancing the same cursor.
        with self._lock:
            if self.engine is None or self.engine.dialect.name != "postgresql":
                yield True
                return
            conn = self.engine.connect()
            try:
                acquired = bool(
                    conn.execute(
                        text("SELECT pg_try_advisory_lock(:key)"),
                        {"key": self.settings.sync_lock_key},
                    ).scalar()
                )
                if not acquired:
                    yield False
                    return
                try:
                    yield True
                finally:
                    conn.execute(
                        text("SELECT pg_advisory_unlock(:key)"),
                        {"key": self.settings.sync_lock_key},
                    )
                    conn.commit()
            finally:
                conn.close()

    def sync_once(self) -> int:
        self.settings.require_sync_config()
        with self._sync_guard() as acquired:
            if not acquired:
                log.warning("sync skipped: another writer holds the advisory lock")
                return 0
            return self._sync_pages()

    def _sync_pages(self) -> int:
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
        self._mark_synced()
        return total

    def enrich_pending_ledgers(self, limit: int = 100) -> int:
        if self.ledger_resolver is None:
            return 0
        enriched = 0
        with self.sessions() as session:
            rows = session.execute(
                select(RawEvent)
                .where(
                    RawEvent.tx_hash != "",
                    (RawEvent.ledger.is_(None))
                    | (RawEvent.ledger_closed_at.is_(None)),
                )
                .order_by(RawEvent.id)
                .limit(limit)
            ).scalars().all()
            for row in rows:
                ledger, closed_at = self._ledger_metadata(row.tx_hash)
                if ledger is None and closed_at is None:
                    continue
                row.ledger = ledger or row.ledger
                row.ledger_closed_at = closed_at or row.ledger_closed_at
                for trade in session.execute(
                    select(Trade).where(Trade.event_id == row.id)
                ).scalars():
                    trade.ledger = row.ledger
                    trade.created_at = row.ledger_closed_at or trade.created_at
                for complete in session.execute(
                    select(CompleteSet).where(CompleteSet.event_id == row.id)
                ).scalars():
                    complete.ledger = row.ledger
                    complete.created_at = (
                        row.ledger_closed_at or complete.created_at
                    )
                enriched += 1
            session.commit()
        return enriched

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
        if (
            (ledger is None or closed_at is None)
            and tx_hash
            and self.settings.enable_ledger_enrichment
            and self.ledger_resolver is not None
        ):
            resolved_ledger, enriched_at = self._ledger_metadata(tx_hash)
            ledger = ledger or resolved_ledger
            closed_at = closed_at or enriched_at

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

    def _ledger_metadata(
        self, tx_hash: str
    ) -> tuple[int | None, datetime | None]:
        if tx_hash in self._ledger_cache:
            return self._ledger_cache[tx_hash]
        try:
            metadata = self.ledger_resolver.metadata(tx_hash)  # type: ignore[union-attr]
        except SorobanError as exc:
            log.warning("ledger enrichment failed for %s: %s", tx_hash, exc)
            metadata = (None, None)
        self._ledger_cache[tx_hash] = metadata
        return metadata

    def _apply(
        self, session: Session, event_id: int, name: str, p: dict[str, Any]
    ) -> None:
        if name == "market_created":
            self._market(
                session,
                p["market_id"],
                outcome_count=int(p.get("outcome_count", 2)),
                close_at=int(p["close_at"]),
                end_time=int(p.get("end_time", 0)),
                refund_after=int(p.get("refund_after", 0)),
                metadata_hash=p.get("metadata_hash"),
                metadata_uri=p.get("metadata_uri"),
                event_id=event_id,
                creation=True,
            )
            self._metadata(session, p["market_id"], p, event_id)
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
        elif name in {"redeemed", "refunded"}:
            self._redeem(session, p, event_id)
        elif name == "betting_closed_early":
            self._close_betting_early(session, p, event_id)
        elif name == "paused_set":
            self._paused(session, p)
        # resolver_set, trusted_relay_set are operational metadata.

    def _market(
        self,
        session: Session,
        market_id: str,
        close_at: int | None = None,
        refund_after: int | None = None,
        outcome_count: int | None = None,
        end_time: int = 0,
        metadata_hash: Any = None,
        metadata_uri: str | None = None,
        event_id: int | None = None,
        creation: bool = False,
    ) -> Market:
        market = session.get(Market, market_id)
        count = max(2, int(outcome_count or (market.outcome_count if market else 2) or 2))
        if market is None:
            market = Market(
                market_id=market_id,
                outcome_count=count,
                close_at=close_at or 0,
                end_time=end_time or 0,
                refund_after=refund_after or 0,
                resolved=False,
                paused=_paused_value(session),
                supplies=[0] * count,
                yes_supply=0,
                no_supply=0,
                collateral=0,
                metadata_hash=_hash_value(metadata_hash),
                metadata_uri=metadata_uri,
                created_event_id=event_id if creation else None,
            )
            session.add(market)
        else:
            # A CLOB redeploy can re-create the same condition id. The latest
            # creation event is the authoritative schedule/provenance; replaying
            # an older event must not move it backwards.
            is_latest_creation = creation and event_id is not None and (
                market.created_event_id is None or event_id > market.created_event_id
            )
            if is_latest_creation:
                # A redeployed CLOB starts every market at zero. Keep the
                # previous deployment's history out of the active book.
                session.execute(delete(Order).where(Order.market_id == market_id))
                session.execute(delete(Position).where(Position.market_id == market_id))
                session.execute(delete(CompleteSet).where(CompleteSet.market_id == market_id))
                session.execute(delete(Trade).where(Trade.market_id == market_id))
                market.created_event_id = event_id
                market.updated_event_id = event_id
                market.created_at = utcnow()
                market.outcome_count = count
                market.supplies = [0] * count
                market.yes_supply = 0
                market.no_supply = 0
                market.collateral = 0
                market.resolved = False
                market.paused = _paused_value(session)
                market.winning_outcome = None
                market.close_at = close_at or market.close_at
                market.end_time = end_time or market.end_time
                market.refund_after = refund_after or market.refund_after
                market.metadata_hash = _hash_value(metadata_hash) or market.metadata_hash
                market.metadata_uri = metadata_uri or market.metadata_uri
            elif outcome_count is not None and market.outcome_count != count:
                market.outcome_count = count
        if not market.supplies or len(market.supplies) != market.outcome_count:
            market.supplies = [0] * market.outcome_count
        if refund_after and not market.refund_after:
            market.refund_after = refund_after
        if event_id is not None:
            market.updated_event_id = event_id
        return market

    def _metadata(
        self, session: Session, market_id: str, p: dict[str, Any], event_id: int
    ) -> None:
        row = session.get(MarketMetadata, market_id)
        if row is None:
            row = MarketMetadata(
                market_id=market_id,
                condition_id=f"0x{market_id}",
                tags=[],
                outcomes=[],
                raw={},
            )
            session.add(row)
        row.metadata_hash = _hash_value(p.get("metadata_hash")) or row.metadata_hash
        row.metadata_uri = p.get("metadata_uri") or row.metadata_uri
        row.end_time = int(p.get("end_time") or row.end_time or 0)
        # The contract only anchors the hash/URI; a later metadata fetch can
        # fill title/tags/images without changing the money state.
        row.raw = {**(row.raw or {}), "market_created_event_id": event_id}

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
        for outcome in range(market.outcome_count):
            self._position(session, mid, owner, outcome, sign * amount, event_id)
            _set_supply(market, outcome, _supply(market, outcome) + sign * amount)
        if sign > 0:
            market.collateral += amount
        else:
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
                    created_at=_created_at(session, event_id),
                )
            )
        self._market(session, mid, event_id=event_id)

    def _complete_set(
        self, session: Session, p: dict[str, Any], event_id: int, kind: str
    ) -> None:
        mid, amount = p["market_id"], int(p["amount"])
        market = self._market(session, mid, event_id=event_id)
        raw_ids = p.get("order_ids")
        if isinstance(raw_ids, list):
            order_ids = [int(value) for value in raw_ids]
        else:
            order_ids = [int(p["yes_order_id"]), int(p["no_order_id"])]
        orders = [session.get(Order, order_id) for order_id in order_ids]
        for order in orders:
            if order is not None:
                order.remaining = max(0, order.remaining - amount)
                order.status = "filled" if order.remaining == 0 else "open"
                order.updated_event_id = event_id
        for outcome in range(market.outcome_count):
            _set_supply(
                market,
                outcome,
                _supply(market, outcome) + (amount if kind == "mint" else -amount),
            )
        if kind == "mint":
            market.collateral += amount
            for order in orders:
                if order is not None:
                    self._position(
                        session, mid, order.owner, order.outcome, amount, event_id
                    )
        else:
            market.collateral = max(0, market.collateral - amount)
        set_id = f"{kind}:{event_id}"
        if session.get(CompleteSet, set_id) is None:
            session.add(
                CompleteSet(
                    id=set_id,
                    kind=kind,
                    market_id=mid,
                    order_ids=order_ids,
                    yes_order_id=order_ids[0] if len(order_ids) > 0 else None,
                    no_order_id=order_ids[1] if len(order_ids) > 1 else None,
                    amount=amount,
                    tx_hash=_tx(session, event_id),
                    ledger=_ledger(session, event_id),
                    event_id=event_id,
                    created_at=_created_at(session, event_id),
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
        for outcome in range(market.outcome_count):
            pos = session.get(Position, (mid, owner, outcome))
            if pos is not None:
                _set_supply(
                    market,
                    outcome,
                    max(0, _supply(market, outcome) - pos.balance),
                )
                pos.balance = 0
                pos.updated_event_id = event_id
        market.collateral = max(0, market.collateral - payout)

    def _close_betting_early(
        self, session: Session, p: dict[str, Any], event_id: int
    ) -> None:
        market = self._market(session, p["market_id"], event_id=event_id)
        market.close_at = int(p["closed_at"])
        market.updated_event_id = event_id

    def _paused(self, session: Session, p: dict[str, Any]) -> None:
        paused = bool(p.get("paused"))
        state = session.get(SyncState, "paused")
        if state is None:
            session.add(SyncState(key="paused", value="1" if paused else "0"))
        else:
            state.value = "1" if paused else "0"
        for market in session.execute(select(Market)).scalars():
            market.paused = paused


def _paused_value(session: Session) -> bool:
    state = session.get(SyncState, "paused")
    return state is not None and state.value == "1"


def _supply(market: Market, outcome: int) -> int:
    values = market.supplies or []
    return int(values[outcome]) if outcome < len(values) else 0


def _set_supply(market: Market, outcome: int, value: int) -> None:
    values = list(market.supplies or [])
    if len(values) < market.outcome_count:
        values.extend([0] * (market.outcome_count - len(values)))
    values[outcome] = max(0, int(value))
    market.supplies = values
    if outcome == 0:
        market.yes_supply = values[0]
    elif outcome == 1:
        market.no_supply = values[1]


def _hash_value(value: Any) -> str | None:
    if value is None:
        return None
    if isinstance(value, (bytes, bytearray)):
        return bytes(value).hex()
    text = str(value)
    return text[2:] if text[:2].lower() == "0x" else text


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


def _created_at(session: Session, event_id: int) -> datetime:
    row = session.get(RawEvent, event_id)
    return row.ledger_closed_at if row and row.ledger_closed_at else utcnow()
