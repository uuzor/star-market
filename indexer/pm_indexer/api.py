from __future__ import annotations

import asyncio
import hashlib
import hmac
import logging
import time
from collections import defaultdict
from contextlib import asynccontextmanager, suppress
from typing import Iterator

from fastapi import BackgroundTasks, Depends, FastAPI, HTTPException, Query, Request
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.engine import Engine
from sqlalchemy.orm import Session, sessionmaker

from .config import Settings
from .curator import CurationService, CuratorError, CuratorQueue, PolygonConditionRegistry
from .db import build_engine, init_db, session_factory
from .mercury import MercuryClient
from .models import (
    CompleteSet,
    CuratorRequest,
    Market,
    MarketMetadata,
    Order,
    Position,
    RawEvent,
    SyncState,
    Trade,
)
from .projector import Ingestor
from .soroban import SorobanLedgerResolver
from .soroban_events import SorobanEventClient, SorobanIngestor

log = logging.getLogger(__name__)

PRICE_SCALE = 10_000_000
SIDE_BUY = 0
SIDE_SELL = 1
SETTLEMENT_EVENTS = ("result_applied", "market_resolved")


class CuratorPreviewBody(BaseModel):
    reference: str = Field(min_length=1, max_length=500)


class CuratorRequestBody(BaseModel):
    condition_id: str = Field(min_length=1, max_length=100)
    note: str | None = Field(default=None, max_length=500)


def _metadata_dict(session: Session, market: Market) -> dict:
    row = session.get(MarketMetadata, market.market_id)
    if row is None:
        return {
            "condition_id": f"0x{market.market_id}",
            "metadata_hash": market.metadata_hash,
            "metadata_uri": market.metadata_uri,
            "title": None,
            "slug": None,
            "description": None,
            "category": None,
            "tags": [],
            "outcomes": [],
            "image_url": None,
            "icon_url": None,
            "source_url": None,
            "resolution_source": None,
            "end_time": market.end_time,
        }
    return {
        "condition_id": row.condition_id,
        "metadata_hash": row.metadata_hash or market.metadata_hash,
        "metadata_uri": row.metadata_uri or market.metadata_uri,
        "title": row.title,
        "slug": row.slug,
        "description": row.description,
        "category": row.category,
        "tags": row.tags or [],
        "outcomes": row.outcomes or [],
        "image_url": row.image_url,
        "icon_url": row.icon_url,
        "source_url": row.source_url,
        "resolution_source": row.resolution_source,
        "end_time": row.end_time if row.end_time is not None else market.end_time,
    }


def _outcome_count(market: Market) -> int:
    return max(2, int(market.outcome_count or 2))


def _supplies(market: Market) -> list[int]:
    count = _outcome_count(market)
    values = list(market.supplies or [])
    if len(values) < count:
        values.extend([0] * (count - len(values)))
    return [int(value) for value in values[:count]]


def _market_dict(
    market: Market, stats: dict | None = None, metadata: dict | None = None
) -> dict:
    supplies = _supplies(market)
    body = {
        "market_id": market.market_id,
        "outcome_count": _outcome_count(market),
        "close_at": market.close_at,
        "end_time": market.end_time,
        "refund_after": market.refund_after,
        "resolved": market.resolved,
        "paused": market.paused,
        "winning_outcome": market.winning_outcome,
        "supplies": supplies,
        # Binary compatibility fields.
        "yes_supply": supplies[0] if supplies else market.yes_supply,
        "no_supply": supplies[1] if len(supplies) > 1 else market.no_supply,
        "collateral": market.collateral,
        "metadata_hash": market.metadata_hash,
        "metadata_uri": market.metadata_uri,
    }
    if metadata is not None:
        body["metadata"] = metadata
    if stats is not None:
        body.update(stats)
    return body


def _market_status(market: Market, now: int | None = None) -> str:
    if market.resolved:
        return "resolved"
    stamp = now or int(time.time())
    if market.refund_after and stamp >= market.refund_after:
        return "refundable"
    if market.paused:
        return "paused"
    if stamp >= market.close_at:
        return "closed"
    return "open"


def _iso(value) -> str | None:
    return value.isoformat() if value is not None else None


def _event_market_id(event: RawEvent) -> str | None:
    raw = (event.payload or {}).get("market_id")
    if not isinstance(raw, str) or not raw:
        return None
    return _condition_market_id(raw)


def _condition_market_id(value: str) -> str:
    return value[2:].lower() if value[:2].lower() == "0x" else value.lower()


def _settlement_stage(
    market: Market | None,
    status: str,
    relay_tx: str | None,
    delivery_tx: str | None,
    execution_tx: str | None = None,
) -> str:
    if market is not None:
        if market.resolved and delivery_tx:
            return "delivered"
        if market.resolved:
            return "resolved"
        if execution_tx:
            return "executed"
        if status in {"approval_pending", "execution_pending"}:
            return status
        if status == "relay_retried":
            return "relayed"
        if relay_tx:
            return "relayed"
        return status
    if status == "error":
        return "error"
    if status == "relay_retried":
        return "relayed"
    if status in {"relayed", "relay_retried", "approval_pending", "execution_pending", "executed"}:
        return status
    if status in {"created", "ready"}:
        return "created"
    return "queued"


def _settlement_dict(
    market: Market | None,
    request: CuratorRequest | None,
    creation_event: RawEvent | None,
    delivery_event: RawEvent | None,
    resolve_event: RawEvent | None,
    now: int,
) -> dict:
    if market is not None:
        condition_id = f"0x{market.market_id}"
        status = _market_status(market, now)
        creation_tx = (creation_event.tx_hash if creation_event else None) or (
            request.stellar_tx if request else None
        )
        relay_tx = request.relay_tx if request else None
        message_id = request.message_id if request else None
        execution_tx = request.execution_tx if request else None
        delivery_tx = delivery_event.tx_hash if delivery_event else None
        resolve_tx = resolve_event.tx_hash if resolve_event else None
        settled_via = (
            "axelar"
            if delivery_event is not None
            else "resolver"
            if market.resolved and resolve_tx
            else None
        )
        created_at = creation_event.ledger_closed_at if creation_event else None
        row = {
            "market_id": market.market_id,
            "condition_id": condition_id,
            "question": (request.question or None) if request else None,
            "status": status,
            "stage": _settlement_stage(
                market, status, relay_tx, delivery_tx, execution_tx
            ),
            "created_at": _iso(created_at or market.created_at),
            "close_at": market.close_at,
            "refund_after": market.refund_after,
            "winning_outcome": market.winning_outcome,
            "creation_tx": creation_tx or None,
            "creation_ledger": creation_event.ledger if creation_event else None,
            "relay_tx": relay_tx,
            "message_id": message_id,
            "execution_tx": execution_tx,
            "delivery_tx": delivery_tx,
            "resolve_tx": resolve_tx,
            "settled_via": settled_via,
            "error": request.error if request else None,
        }
        return row

    if request is None:
        raise ValueError("settlement row needs a market or a curator request")
    status = request.status
    return {
        "market_id": None,
        "condition_id": request.condition_id,
        "question": request.question or None,
        "status": status,
        "stage": _settlement_stage(
            None, status, request.relay_tx, None, request.execution_tx
        ),
        "created_at": _iso(request.created_at),
        "close_at": request.close_at,
        "refund_after": request.refund_after,
        "winning_outcome": None,
        "creation_tx": request.stellar_tx,
        "creation_ledger": None,
        "relay_tx": request.relay_tx,
        "message_id": request.message_id,
        "execution_tx": request.execution_tx,
        "delivery_tx": None,
        "resolve_tx": None,
        "settled_via": None,
        "error": request.error,
    }


def _levels(orders: list[Order], outcome: int, side: int, depth: int, desc: bool):
    totals: dict[int, int] = defaultdict(int)
    for order in orders:
        if order.outcome == outcome and order.side == side and order.remaining > 0:
            totals[order.price] += order.remaining
    rows = sorted(totals.items(), key=lambda item: item[0], reverse=desc)[:depth]
    return [{"price": price, "amount": amount} for price, amount in rows]


def _yes_price(trade: Trade) -> float:
    if trade.outcome == 1:
        raw = PRICE_SCALE - trade.price
    else:
        raw = trade.price
    return round(max(0, min(100, raw / 100_000)), 2)


def _market_stats(session: Session, market_id: str) -> dict:
    trades = session.execute(
        select(Trade)
        .where(Trade.market_id == market_id)
        .order_by(Trade.ledger.is_(None), Trade.ledger.asc(), Trade.event_id.asc())
    ).scalars().all()
    market = session.get(Market, market_id)
    outcomes = _outcome_count(market) if market else 2
    orders = session.execute(
        select(Order).where(Order.market_id == market_id)
    ).scalars().all()
    positions = session.execute(
        select(Position).where(Position.market_id == market_id)
    ).scalars().all()
    complete_sets = session.execute(
        select(CompleteSet).where(CompleteSet.market_id == market_id)
    ).scalars().all()
    now = time.time()
    cutoff = now - 24 * 60 * 60

    trade_volume = sum(
        (trade.price * trade.amount) / (PRICE_SCALE * PRICE_SCALE)
        for trade in trades
    )
    complete_set_volume = sum(item.amount / PRICE_SCALE for item in complete_sets)
    volume_24h = sum(
        (trade.price * trade.amount) / (PRICE_SCALE * PRICE_SCALE)
        for trade in trades
        if trade.created_at and trade.created_at.timestamp() >= cutoff
    ) + sum(
        item.amount / PRICE_SCALE
        for item in complete_sets
        if item.created_at and item.created_at.timestamp() >= cutoff
    )
    trader_set: set[str] = set()
    for trade in trades:
        buyer = session.get(Order, trade.buy_order_id)
        seller = session.get(Order, trade.sell_order_id)
        if buyer:
            trader_set.add(buyer.owner)
        if seller:
            trader_set.add(seller.owner)
    holder_set = {pos.owner for pos in positions if pos.balance > 0}

    bids = [order for order in orders if order.side == SIDE_BUY and order.remaining > 0]
    asks = [order for order in orders if order.side == SIDE_SELL and order.remaining > 0]
    buy_notional = sum(
        order.price * order.remaining for order in bids
    ) / (PRICE_SCALE * PRICE_SCALE)
    sell_notional = sum(
        order.price * order.remaining for order in asks
    ) / (PRICE_SCALE * PRICE_SCALE)
    open_buy_escrow = buy_notional
    collateral = (market.collateral / PRICE_SCALE) if market else 0.0

    outcome_rows = []
    for outcome in range(outcomes):
        outcome_trades = [trade for trade in trades if trade.outcome == outcome]
        last = outcome_trades[-1] if outcome_trades else None
        outcome_bids = [order.price for order in bids if order.outcome == outcome]
        outcome_asks = [order.price for order in asks if order.outcome == outcome]
        outcome_rows.append(
            {
                "index": outcome,
                "price": last.price if last else None,
                "last_trade_at": _iso(last.created_at) if last else None,
                "volume": round(
                    sum(
                        (trade.price * trade.amount)
                        / (PRICE_SCALE * PRICE_SCALE)
                        for trade in outcome_trades
                    ),
                    2,
                ),
                "best_bid": max(outcome_bids) if outcome_bids else None,
                "best_ask": min(outcome_asks) if outcome_asks else None,
                "holders": len(
                    [
                        pos
                        for pos in positions
                        if pos.outcome == outcome and pos.balance > 0
                    ]
                ),
            }
        )

    # Binary outcomes are complementary. Derive both display prices from the
    # latest trade so a stale last trade on one leg cannot make Yes + No != 100.
    if outcomes == 2 and trades:
        last_trade = trades[-1]
        yes_price = (
            last_trade.price
            if last_trade.outcome == 0
            else PRICE_SCALE - last_trade.price
        )
        outcome_rows[0]["price"] = yes_price
        outcome_rows[1]["price"] = PRICE_SCALE - yes_price

    history = [
        {
            "t": int(trade.created_at.timestamp()) if trade.created_at else 0,
            "yes": _yes_price(trade),
        }
        for trade in trades
        if trade.created_at and (trade.outcome == 0 or outcomes == 2)
    ]
    outcome_history = [
        {
            "t": int(trade.created_at.timestamp()) if trade.created_at else 0,
            "outcome": trade.outcome,
            "price": trade.price,
        }
        for trade in trades
        if trade.created_at
    ]
    return {
        "volume": round(trade_volume + complete_set_volume, 2),
        "volume_total": round(trade_volume + complete_set_volume, 2),
        "volume_24h": round(volume_24h, 2),
        "complete_set_volume": round(complete_set_volume, 2),
        "trade_count": len(trades),
        "traders": len(trader_set),
        "holders": len(holder_set),
        "liquidity": round(buy_notional + sell_notional, 2),
        "bid_depth": round(buy_notional, 2),
        "ask_depth": round(sell_notional, 2),
        "open_interest": round(collateral + open_buy_escrow, 2),
        "last_price": trades[-1].price if trades else None,
        "last_outcome": trades[-1].outcome if trades else None,
        "outcomes": outcome_rows,
        "history": history,
        "outcome_history": outcome_history,
    }

def _trade_dict(session: Session, trade: Trade) -> dict:
    buyer = session.get(Order, trade.buy_order_id)
    seller = session.get(Order, trade.sell_order_id)
    return {
        "id": trade.id,
        "market_id": trade.market_id,
        "outcome": trade.outcome,
        "price": trade.price,
        "amount": trade.amount,
        "buyer": buyer.owner if buyer else None,
        "seller": seller.owner if seller else None,
        "buy_order_id": trade.buy_order_id,
        "sell_order_id": trade.sell_order_id,
        "tx_hash": trade.tx_hash,
        "ledger": trade.ledger,
        "event_id": trade.event_id,
        "at": trade.created_at.isoformat() if trade.created_at else None,
    }


def _order_dict(order: Order) -> dict:
    return {
        "order_id": order.order_id,
        "market_id": order.market_id,
        "owner": order.owner,
        "outcome": order.outcome,
        "side": order.side,
        "price": order.price,
        "original_amount": order.original_amount,
        "remaining": order.remaining,
        "status": order.status,
        "at": order.created_at.isoformat() if order.created_at else None,
    }


def create_app(
    settings: Settings | None = None,
    engine: Engine | None = None,
    run_poller: bool | None = None,
    curator: CurationService | None = None,
) -> FastAPI:
    settings = settings or Settings.from_env()
    settings.require_testnet_mirror_safe()
    engine = engine or build_engine(settings.database_url)
    init_db(engine)
    sessions: sessionmaker = session_factory(engine)
    ledger_resolver = (
        SorobanLedgerResolver(settings.soroban_rpc_url)
        if settings.enable_ledger_enrichment
        else None
    )
    if settings.event_source == "soroban":
        client = SorobanEventClient(
            settings.soroban_rpc_url,
            settings.clob_contract_id,
            settings.page_limit,
            settings.soroban_max_pages,
        )
        ingestor = SorobanIngestor(
            settings, client, sessions, engine, ledger_resolver
        )
    else:
        client = MercuryClient(
            settings.mercury_base_url,
            settings.mercury_auth,
            settings.clob_contract_id,
            settings.page_limit,
        )
        ingestor = Ingestor(settings, client, sessions, engine, ledger_resolver)
    poller_enabled = settings.start_poller if run_poller is None else run_poller
    curator = curator or CurationService(
        settings.gamma_api_url,
        close_buffer=settings.keeper_close_buffer,
        refund_grace=settings.keeper_refund_grace,
        min_close_delay=settings.keeper_min_close_delay,
        ctf=(
            PolygonConditionRegistry(settings.polygon_rpc_url, settings.ctf_address)
            if settings.polygon_rpc_url and settings.ctf_address
            else None
        ),
        testnet_mirror=settings.testnet_mirror,
    )
    queue = CuratorQueue(sessions)

    async def poll_loop() -> None:
        while True:
            try:
                await asyncio.to_thread(ingestor.sync_once)
            except Exception:
                log.exception("event sync failed")
            await asyncio.sleep(settings.poll_interval)

    @asynccontextmanager
    async def lifespan(_: FastAPI):
        task = None
        has_source = bool(
            settings.clob_contract_id
            and (
                settings.event_source == "soroban"
                or settings.mercury_auth
            )
        )
        if poller_enabled and has_source:
            task = asyncio.create_task(poll_loop())
        try:
            yield
        finally:
            if task is not None:
                task.cancel()
                with suppress(asyncio.CancelledError):
                    await task

    app = FastAPI(
        title="Stellar CLOB indexer",
        version="0.1.0",
        lifespan=lifespan,
    )
    app.state.settings = settings
    app.state.engine = engine
    app.state.ingestor = ingestor
    app.state.curator = curator
    app.add_middleware(
        CORSMiddleware,
        allow_origins=list(settings.cors_origins),
        allow_methods=["GET", "POST", "OPTIONS"],
        allow_headers=["*"],
    )

    def get_session() -> Iterator[Session]:
        with sessions() as session:
            yield session

    def _market_contract_id(session: Session, market: Market) -> str | None:
        event_id = market.updated_event_id or market.created_event_id
        if event_id is None:
            return None
        event = session.get(RawEvent, event_id)
        return event.contract_id if event is not None else None

    def _market_on_active_contract(session: Session, market: Market) -> bool:
        if not settings.clob_contract_id:
            return True
        return _market_contract_id(session, market) == settings.clob_contract_id

    def _require_market(session: Session, market_id: str) -> Market:
        market = session.get(Market, market_id)
        if market is None or not _market_on_active_contract(session, market):
            raise HTTPException(status_code=404, detail="market not found")
        return market

    def _active_trades(session: Session, limit: int) -> list[Trade]:
        stmt = select(Trade).order_by(
            Trade.ledger.is_(None), Trade.ledger.desc(), Trade.event_id.desc()
        )
        if settings.clob_contract_id:
            active_ids = [
                market.market_id
                for market in session.execute(select(Market)).scalars()
                if _market_on_active_contract(session, market)
            ]
            if not active_ids:
                return []
            stmt = stmt.where(Trade.market_id.in_(active_ids))
        return session.execute(stmt.limit(limit)).scalars().all()

    @app.get("/health")
    def health(session: Session = Depends(get_session)) -> dict:
        last_event = session.execute(select(func.max(RawEvent.id))).scalar()
        cursor_key = getattr(ingestor, "cursor_key", "mercury_cursor")
        cursor = session.get(SyncState, cursor_key)
        mercury_cursor = session.get(SyncState, "mercury_cursor")
        soroban_ledger = session.get(SyncState, "soroban_ledger")
        last_sync = session.get(SyncState, "last_sync_at")
        return {
            "status": "ok",
            "event_source": settings.event_source,
            "last_event_id": last_event,
            "cursor_key": cursor_key,
            "cursor": int(cursor.value) if cursor else None,
            "mercury_cursor": int(mercury_cursor.value) if mercury_cursor else None,
            "soroban_ledger": int(soroban_ledger.value) if soroban_ledger else None,
            "last_sync_at": last_sync.value if last_sync else None,
            "mercury_base_url": settings.mercury_base_url,
            "testnet_mirror": settings.testnet_mirror,
        }

    @app.get("/settlements")
    def list_settlements(
        limit: int = Query(100, ge=1, le=200),
        offset: int = Query(0, ge=0),
        session: Session = Depends(get_session),
    ) -> dict:
        now = int(time.time())
        markets = session.execute(
            select(Market).order_by(Market.created_at.desc())
        ).scalars().all()
        if settings.clob_contract_id:
            markets = [m for m in markets if _market_on_active_contract(session, m)]
        request_rows = session.execute(select(CuratorRequest)).scalars().all()
        requests = {
            _condition_market_id(row.condition_id): row
            for row in request_rows
        }
        market_ids = {market.market_id.lower() for market in markets}

        creation_events: dict[str, RawEvent] = {}
        creation_query = select(RawEvent).where(
            RawEvent.event_name == "market_created"
        )
        if settings.clob_contract_id:
            creation_query = creation_query.where(
                RawEvent.contract_id == settings.clob_contract_id
            )
        for event in session.execute(
            creation_query.order_by(RawEvent.id)
        ).scalars().all():
            market_id = _event_market_id(event)
            if market_id is not None:
                creation_events[market_id] = event

        delivery_events: dict[str, RawEvent] = {}
        resolve_events: dict[str, RawEvent] = {}
        settlement_events = session.execute(
            select(RawEvent)
            .where(RawEvent.event_name.in_(SETTLEMENT_EVENTS))
            .order_by(RawEvent.id)
        ).scalars().all()
        for event in settlement_events:
            market_id = _event_market_id(event)
            if market_id is None:
                continue
            if event.event_name == "result_applied":
                delivery_events.setdefault(market_id, event)
            else:
                resolve_events.setdefault(market_id, event)

        rows = []
        for market in markets:
            market_id = market.market_id.lower()
            rows.append(
                _settlement_dict(
                    market,
                    requests.get(market_id),
                    creation_events.get(market_id),
                    delivery_events.get(market_id),
                    resolve_events.get(market_id),
                    now,
                )
            )
        for market_id, request in requests.items():
            if market_id in market_ids:
                continue
            rows.append(_settlement_dict(None, request, None, None, None, now))

        rows.sort(key=lambda row: row["created_at"] or "", reverse=True)
        return {"settlements": rows[offset : offset + limit]}

    @app.get("/markets")
    def list_markets(
        limit: int = Query(50, ge=1, le=200),
        offset: int = Query(0, ge=0),
        include_legacy: bool = Query(False),
        session: Session = Depends(get_session),
    ) -> dict:
        rows = session.execute(
            select(Market).order_by(Market.created_at.desc())
        ).scalars().all()
        if not include_legacy and settings.clob_contract_id:
            rows = [m for m in rows if _market_on_active_contract(session, m)]
        rows = rows[offset : offset + limit]
        now = int(time.time())
        return {
            "markets": [
                {
                    **_market_dict(
                        m,
                        _market_stats(session, m.market_id),
                        _metadata_dict(session, m),
                    ),
                    "status": _market_status(m, now),
                }
                for m in rows
            ]
        }

    @app.post("/curator/preview")
    def curator_preview(
        body: CuratorPreviewBody, session: Session = Depends(get_session)
    ) -> dict:
        try:
            preview = curator.preview(body.reference)
        except CuratorError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
        for candidate in preview["candidates"]:
            market = session.get(Market, candidate["condition_id"][2:])
            indexed = market is not None and _market_on_active_contract(session, market)
            candidate["already_indexed"] = indexed
            if indexed:
                candidate["market_status"] = _market_status(market)
        return preview

    @app.post("/curator/requests", status_code=202)
    def curator_request(
        body: CuratorRequestBody, session: Session = Depends(get_session)
    ) -> dict:
        try:
            candidates = curator.candidates(body.condition_id)
        except (CuratorError, ValueError) as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
        eligible = [candidate for candidate in candidates if candidate.eligible]
        if not eligible:
            raise HTTPException(
                status_code=422,
                detail=candidates[0].reason or "Market is not eligible",
            )
        candidate = eligible[0]
        market = session.get(Market, candidate.condition_id[2:])
        if market is not None and _market_on_active_contract(session, market):
            return {
                "condition_id": candidate.condition_id,
                "question": candidate.question,
                "status": "exists",
                "market_id": market.market_id,
                "market_status": _market_status(market),
            }
        row = queue.enqueue(candidate, body.note)
        return {
            "condition_id": row.condition_id,
            "question": row.question,
            "status": row.status,
            "market_id": row.condition_id[2:].lower(),
            "close_at": row.close_at,
            "refund_after": row.refund_after,
        }

    @app.get("/curator/requests/{condition_id}")
    def curator_request_status(
        condition_id: str, session: Session = Depends(get_session)
    ) -> dict:
        try:
            row = queue.get(condition_id)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
        if row is None:
            raise HTTPException(status_code=404, detail="curation request not found")
        body = queue.as_dict(row)
        market = session.get(Market, row.condition_id[2:])
        indexed = market is not None and _market_on_active_contract(session, market)
        body["already_indexed"] = indexed
        body["market_status"] = _market_status(market) if indexed else None
        return body

    @app.get("/markets/{market_id}")
    def get_market(
        market_id: str, session: Session = Depends(get_session)
    ) -> dict:
        market = _require_market(session, market_id)
        return {
            **_market_dict(
                market,
                _market_stats(session, market_id),
                _metadata_dict(session, market),
            ),
            "status": _market_status(market),
        }

    @app.get("/markets/{market_id}/orders")
    def get_orders(
        market_id: str,
        owner: str | None = None,
        status: str = Query("open", pattern="^(open|filled|all)$"),
        limit: int = Query(100, ge=1, le=500),
        session: Session = Depends(get_session),
    ) -> dict:
        _require_market(session, market_id)
        stmt = select(Order).where(Order.market_id == market_id)
        if owner:
            stmt = stmt.where(Order.owner == owner)
        if status != "all":
            stmt = stmt.where(Order.status == status)
        rows = session.execute(
            stmt.order_by(Order.order_id.desc()).limit(limit)
        ).scalars().all()
        return {
            "price_scale": PRICE_SCALE,
            "orders": [_order_dict(order) for order in rows],
        }

    @app.get("/markets/{market_id}/activity")
    def get_activity(
        market_id: str,
        limit: int = Query(50, ge=1, le=200),
        session: Session = Depends(get_session),
    ) -> dict:
        _require_market(session, market_id)
        rows = session.execute(
            select(Trade)
            .where(Trade.market_id == market_id)
            .order_by(Trade.ledger.is_(None), Trade.ledger.desc(), Trade.event_id.desc())
            .limit(limit)
        ).scalars().all()
        return {
            "price_scale": PRICE_SCALE,
            "trades": [_trade_dict(session, trade) for trade in rows],
        }

    @app.get("/trades/recent")
    def recent_trades(
        limit: int = Query(30, ge=1, le=200),
        session: Session = Depends(get_session),
    ) -> dict:
        rows = _active_trades(session, limit)
        return {
            "price_scale": PRICE_SCALE,
            "trades": [_trade_dict(session, trade) for trade in rows],
        }

    @app.get("/markets/{market_id}/book")
    def get_book(
        market_id: str,
        depth: int = Query(20, ge=1, le=100),
        session: Session = Depends(get_session),
    ) -> dict:
        market = _require_market(session, market_id)
        orders = session.execute(
            select(Order).where(
                Order.market_id == market_id,
                Order.status == "open",
                Order.remaining > 0,
            )
        ).scalars().all()
        now = int(time.time())
        status = _market_status(market, now)
        if status == "open":
            status = "active" if orders else "not_started"
        last_trade = session.execute(
            select(Trade)
            .where(Trade.market_id == market_id)
            .order_by(Trade.ledger.is_(None), Trade.ledger.desc(), Trade.event_id.desc())
            .limit(1)
        ).scalars().first()
        return {
            "market": _market_dict(
                market, metadata=_metadata_dict(session, market)
            ),
            "status": status,
            "price_scale": PRICE_SCALE,
            "outcomes": [
                {
                    "outcome": outcome,
                    "bids": _levels(orders, outcome, SIDE_BUY, depth, desc=True),
                    "asks": _levels(orders, outcome, SIDE_SELL, depth, desc=False),
                }
                for outcome in range(_outcome_count(market))
            ],
            # Binary compatibility aliases.
            "yes": {
                "bids": _levels(orders, 0, SIDE_BUY, depth, desc=True),
                "asks": _levels(orders, 0, SIDE_SELL, depth, desc=False),
            },
            "no": {
                "bids": _levels(orders, 1, SIDE_BUY, depth, desc=True),
                "asks": _levels(orders, 1, SIDE_SELL, depth, desc=False),
            },
            "last_trade": (
                {
                    "price": last_trade.price,
                    "amount": last_trade.amount,
                    "tx_hash": last_trade.tx_hash,
                    "outcome": last_trade.outcome,
                    "event_id": last_trade.event_id,
                    "ledger": last_trade.ledger,
                }
                if last_trade
                else None
            ),
        }

    @app.get("/markets/{market_id}/trades")
    def get_trades(
        market_id: str,
        limit: int = Query(50, ge=1, le=200),
        session: Session = Depends(get_session),
    ) -> dict:
        _require_market(session, market_id)
        rows = session.execute(
            select(Trade)
            .where(Trade.market_id == market_id)
            .order_by(Trade.ledger.is_(None), Trade.ledger.desc(), Trade.event_id.desc())
            .limit(limit)
        ).scalars().all()
        return {
            "price_scale": PRICE_SCALE,
            "trades": [
                {
                    "id": t.id,
                    "outcome": t.outcome,
                    "price": t.price,
                    "amount": t.amount,
                    "buy_order_id": t.buy_order_id,
                    "sell_order_id": t.sell_order_id,
                    "tx_hash": t.tx_hash,
                    "ledger": t.ledger,
                    "event_id": t.event_id,
                }
                for t in rows
            ],
        }

    @app.get("/orders/{order_id}")
    def get_order(order_id: int, session: Session = Depends(get_session)) -> dict:
        order = session.get(Order, order_id)
        if order is None:
            raise HTTPException(status_code=404, detail="order not found")
        _require_market(session, order.market_id)
        return {
            "order_id": order.order_id,
            "market_id": order.market_id,
            "owner": order.owner,
            "outcome": order.outcome,
            "side": order.side,
            "price": order.price,
            "original_amount": order.original_amount,
            "remaining": order.remaining,
            "status": order.status,
            "price_scale": PRICE_SCALE,
        }

    @app.get("/positions/{market_id}/{owner}")
    def get_position(
        market_id: str, owner: str, session: Session = Depends(get_session)
    ) -> dict:
        _require_market(session, market_id)
        rows = session.execute(
            select(Position).where(
                Position.market_id == market_id, Position.owner == owner
            )
        ).scalars().all()
        balances = {str(p.outcome): p.balance for p in rows}
        return {
            "market_id": market_id,
            "owner": owner,
            "outcomes": balances,
            "yes": balances.get("0", 0),
            "no": balances.get("1", 0),
            "share_scale": PRICE_SCALE,
        }

    @app.get("/markets/{market_id}/metadata")
    def get_market_metadata(
        market_id: str, session: Session = Depends(get_session)
    ) -> dict:
        market = _require_market(session, market_id)
        return _metadata_dict(session, market)

    @app.get("/markets/{market_id}/holders")
    def get_holders(
        market_id: str,
        limit: int = Query(100, ge=1, le=500),
        session: Session = Depends(get_session),
    ) -> dict:
        _require_market(session, market_id)
        rows = session.execute(
            select(Position)
            .where(Position.market_id == market_id, Position.balance > 0)
            .order_by(Position.balance.desc())
            .limit(limit)
        ).scalars().all()
        return {
            "market_id": market_id,
            "holders": [
                {
                    "owner": row.owner,
                    "outcome": row.outcome,
                    "balance": row.balance,
                }
                for row in rows
            ],
        }

    @app.get("/markets/{market_id}/history")
    def get_history(
        market_id: str, session: Session = Depends(get_session)
    ) -> dict:
        _require_market(session, market_id)
        stats = _market_stats(session, market_id)
        return {
            "market_id": market_id,
            "price_scale": PRICE_SCALE,
            "history": stats["history"],
            "outcomes": stats["outcomes"],
        }

    @app.get("/activity")
    def global_activity(
        limit: int = Query(50, ge=1, le=200),
        session: Session = Depends(get_session),
    ) -> dict:
        rows = _active_trades(session, limit)
        return {
            "price_scale": PRICE_SCALE,
            "trades": [
                {
                    **_trade_dict(session, trade),
                    "metadata": (
                        _metadata_dict(session, session.get(Market, trade.market_id))
                        if session.get(Market, trade.market_id) is not None
                        else None
                    ),
                }
                for trade in rows
            ],
        }

    @app.post("/webhooks/mercury", status_code=202)
    async def mercury_webhook(
        request: Request, background_tasks: BackgroundTasks
    ) -> dict:
        if not settings.webhook_secret:
            raise HTTPException(status_code=503, detail="webhook secret not configured")
        body = await request.body()
        signature = request.headers.get("X-Mercury-Signature", "")
        expected = hmac.new(
            settings.webhook_secret.encode(), body, hashlib.sha256
        ).hexdigest()
        if not signature or not hmac.compare_digest(signature, expected):
            raise HTTPException(status_code=401, detail="invalid signature")
        # Mercury's webhook payload is a convenience signal. Pull by cursor so
        # events are applied in ledger/id order and cannot be applied twice.
        background_tasks.add_task(ingestor.sync_once)
        return {"accepted": True}

    return app
