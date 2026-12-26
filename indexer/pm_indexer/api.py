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
from .models import Market, Order, Position, RawEvent, SyncState, Trade
from .projector import Ingestor
from .soroban import SorobanLedgerResolver
from .soroban_events import SorobanEventClient, SorobanIngestor

log = logging.getLogger(__name__)

PRICE_SCALE = 10_000_000
SIDE_BUY = 0
SIDE_SELL = 1


class CuratorPreviewBody(BaseModel):
    reference: str = Field(min_length=1, max_length=500)


class CuratorRequestBody(BaseModel):
    condition_id: str = Field(min_length=1, max_length=100)
    note: str | None = Field(default=None, max_length=500)


def _market_dict(market: Market) -> dict:
    return {
        "market_id": market.market_id,
        "close_at": market.close_at,
        "refund_after": market.refund_after,
        "resolved": market.resolved,
        "winning_outcome": market.winning_outcome,
        "yes_supply": market.yes_supply,
        "no_supply": market.no_supply,
        "collateral": market.collateral,
    }


def _market_status(market: Market, now: int | None = None) -> str:
    if market.resolved:
        return "resolved"
    stamp = now or int(time.time())
    if market.refund_after and stamp >= market.refund_after:
        return "refundable"
    if stamp >= market.close_at:
        return "closed"
    return "open"


def _levels(orders: list[Order], outcome: int, side: int, depth: int, desc: bool):
    totals: dict[int, int] = defaultdict(int)
    for order in orders:
        if order.outcome == outcome and order.side == side and order.remaining > 0:
            totals[order.price] += order.remaining
    rows = sorted(totals.items(), key=lambda item: item[0], reverse=desc)[:depth]
    return [{"price": price, "amount": amount} for price, amount in rows]


def create_app(
    settings: Settings | None = None,
    engine: Engine | None = None,
    run_poller: bool | None = None,
    curator: CurationService | None = None,
) -> FastAPI:
    settings = settings or Settings.from_env()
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
        }

    @app.get("/markets")
    def list_markets(
        limit: int = Query(50, ge=1, le=200),
        offset: int = Query(0, ge=0),
        session: Session = Depends(get_session),
    ) -> dict:
        rows = session.execute(
            select(Market).order_by(Market.created_at.desc()).offset(offset).limit(limit)
        ).scalars().all()
        now = int(time.time())
        return {
            "markets": [
                {**_market_dict(m), "status": _market_status(m, now)} for m in rows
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
            candidate["already_indexed"] = market is not None
            if market is not None:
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
        if market is not None:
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
            "market_id": None,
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
        body["already_indexed"] = market is not None
        body["market_status"] = _market_status(market) if market else None
        return body

    @app.get("/markets/{market_id}")
    def get_market(
        market_id: str, session: Session = Depends(get_session)
    ) -> dict:
        market = session.get(Market, market_id)
        if market is None:
            raise HTTPException(status_code=404, detail="market not found")
        return {**_market_dict(market), "status": _market_status(market)}

    @app.get("/markets/{market_id}/book")
    def get_book(
        market_id: str,
        depth: int = Query(20, ge=1, le=100),
        session: Session = Depends(get_session),
    ) -> dict:
        market = session.get(Market, market_id)
        if market is None:
            raise HTTPException(status_code=404, detail="market not found")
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
            "market": _market_dict(market),
            "status": status,
            "price_scale": PRICE_SCALE,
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
        if session.get(Market, market_id) is None:
            raise HTTPException(status_code=404, detail="market not found")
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
        if session.get(Market, market_id) is None:
            raise HTTPException(status_code=404, detail="market not found")
        rows = session.execute(
            select(Position).where(
                Position.market_id == market_id, Position.owner == owner
            )
        ).scalars().all()
        balances = {str(p.outcome): p.balance for p in rows}
        return {
            "market_id": market_id,
            "owner": owner,
            "yes": balances.get("0", 0),
            "no": balances.get("1", 0),
            "share_scale": PRICE_SCALE,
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
