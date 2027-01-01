import hashlib
import hmac
import json
from datetime import datetime, timezone

import pytest
from fastapi.testclient import TestClient

from pm_indexer.api import create_app
from pm_indexer.config import Settings
from pm_indexer.db import session_factory
from pm_indexer.models import CuratorRequest
from tests.helpers import (
    ALICE,
    BOB,
    CAROL,
    MARKET_ID,
    P50,
    P60,
    SHARE,
    event,
    close_betting_early,
    market_created,
    paused_set,
    place,
    resolve,
    result_applied,
    split,
    trade,
)


@pytest.fixture
def client(settings: Settings, engine):
    app = create_app(settings, engine, run_poller=False)
    with TestClient(app) as test_client:
        yield test_client, app


def _ingest(app, events):
    for raw in events:
        app.state.ingestor.ingest(raw)


def _add_request(engine, condition_id, **values):
    with session_factory(engine)() as session:
        session.add(CuratorRequest(condition_id=condition_id, **values))
        session.commit()


def test_health(client) -> None:
    c, _ = client
    response = c.get("/health")
    assert response.status_code == 200
    assert response.json()["status"] == "ok"


def test_empty_book_is_not_started(client) -> None:
    c, app = client
    _ingest(app, [market_created(1)])
    response = c.get(f"/markets/{MARKET_ID}/book")
    assert response.status_code == 200
    body = response.json()
    assert body["status"] == "not_started"
    assert body["yes"]["bids"] == []


def test_active_book_and_trade(client) -> None:
    c, app = client
    _ingest(
        app,
        [
            market_created(1),
            split(2, ALICE),
            place(3, 1, ALICE, 0, 0, P60),
            split(4, BOB),
            place(5, 2, BOB, 0, 1, P50),
            trade(6, 1, 2, 0, 4 * SHARE, P50),
        ],
    )
    response = c.get(f"/markets/{MARKET_ID}/book")
    assert response.status_code == 200
    body = response.json()
    assert body["status"] == "active"
    assert body["yes"]["bids"] == [{"price": P60, "amount": 6 * SHARE}]
    assert body["yes"]["asks"] == [{"price": P50, "amount": 6 * SHARE}]
    assert body["last_trade"]["price"] == P50
    assert body["last_trade"]["amount"] == 4 * SHARE

    trades = c.get(f"/markets/{MARKET_ID}/trades").json()["trades"]
    assert len(trades) == 1

    order = c.get("/orders/1").json()
    assert order["remaining"] == 6 * SHARE

    position = c.get(f"/positions/{MARKET_ID}/{ALICE}").json()
    assert position["yes"] == 14 * SHARE

    summary = c.get("/markets").json()["markets"][0]
    assert summary["trade_count"] == 1
    assert summary["traders"] == 2
    assert summary["volume"] == 2
    assert summary["last_price"] == P50
    assert summary["last_outcome"] == 0
    assert summary["outcomes"][0]["price"] == P50
    assert summary["outcomes"][1]["price"] == 10_000_000 - P50
    assert summary["outcomes"][0]["price"] + summary["outcomes"][1]["price"] == 10_000_000
    assert summary["history"] == [{"t": summary["history"][0]["t"], "yes": 50}]

    open_orders = c.get(f"/markets/{MARKET_ID}/orders").json()["orders"]
    assert [order["order_id"] for order in open_orders] == [2, 1]
    assert open_orders[0]["remaining"] == 6 * SHARE

    activity = c.get(f"/markets/{MARKET_ID}/activity").json()["trades"]
    assert activity[0]["buyer"] == ALICE
    assert activity[0]["seller"] == BOB
    assert activity[0]["price"] == P50

    recent = c.get("/trades/recent").json()["trades"]
    assert recent[0]["id"] == "trade:6"


def test_no_trade_summary_uses_yes_price(client) -> None:
    c, app = client
    _ingest(
        app,
        [
            market_created(1),
            split(2, ALICE),
            place(3, 1, ALICE, 1, 0, P60),
            split(4, BOB),
            place(5, 2, BOB, 1, 1, P60),
            trade(6, 1, 2, 1, 4 * SHARE, P60),
        ],
    )
    summary = c.get("/markets").json()["markets"][0]
    assert summary["last_price"] == P60
    assert summary["last_outcome"] == 1
    assert summary["history"] == [{"t": summary["history"][0]["t"], "yes": 40}]


def test_resolved_market(client) -> None:
    c, app = client
    _ingest(app, [market_created(1), resolve(2, 0)])
    body = c.get(f"/markets/{MARKET_ID}/book").json()
    assert body["status"] == "resolved"
    assert body["market"]["winning_outcome"] == 0


def test_settlements_reports_creation_relay_and_delivery(client) -> None:
    c, app = client
    _ingest(app, [market_created(1, tx="aa" * 32), result_applied(2, tx="bb" * 32)])
    _add_request(
        app.state.engine,
        "0x" + MARKET_ID,
        question="Will the relay settle this market?",
        status="relayed",
        stellar_tx="aa" * 32,
        relay_tx="0x" + "cc" * 32,
    )

    response = c.get("/settlements")
    assert response.status_code == 200
    rows = response.json()["settlements"]
    assert len(rows) == 1
    row = rows[0]
    assert row["market_id"] == MARKET_ID
    assert row["condition_id"] == "0x" + MARKET_ID
    assert row["question"] == "Will the relay settle this market?"
    assert row["stage"] == "delivered"
    assert row["settled_via"] == "axelar"
    assert row["creation_tx"] == "aa" * 32
    assert row["relay_tx"] == "0x" + "cc" * 32
    assert row["delivery_tx"] == "bb" * 32
    assert row["winning_outcome"] == 0


def test_settlements_lists_queued_request_without_market(client) -> None:
    c, app = client
    condition_id = "0x" + "cd" * 32
    _add_request(
        app.state.engine,
        condition_id,
        question="Will this market be created?",
        status="queued",
    )

    rows = c.get("/settlements").json()["settlements"]
    assert len(rows) == 1
    row = rows[0]
    assert row["market_id"] is None
    assert row["condition_id"] == condition_id
    assert row["question"] == "Will this market be created?"
    assert row["stage"] == "queued"
    assert row["creation_tx"] is None


def test_settlements_marks_manual_resolution(client) -> None:
    c, app = client
    _ingest(app, [market_created(1), resolve(2, 1)])

    rows = c.get("/settlements").json()["settlements"]
    assert len(rows) == 1
    row = rows[0]
    assert row["stage"] == "resolved"
    assert row["settled_via"] == "resolver"
    assert row["delivery_tx"] is None
    assert row["resolve_tx"] == f"{2:064x}"
    assert row["winning_outcome"] == 1


def test_legacy_contract_markets_are_hidden(client) -> None:
    c, app = client
    legacy_id = "cd" * 32
    legacy = event(
        1,
        "MarketCreated",
        {
            "market_id": legacy_id,
            "outcome_count": 2,
            "close_at": 4_102_444_800,
            "end_time": 4_102_444_800,
            "refund_after": 4_103_049_600,
            "metadata_hash": "00" * 32,
            "metadata_uri": "",
        },
    )
    legacy["contract_id"] = "C" + "B" * 55
    _ingest(app, [legacy])

    assert c.get("/markets").json()["markets"] == []
    assert c.get(f"/markets/{legacy_id}").status_code == 404
    assert c.get(f"/markets/{legacy_id}/book").status_code == 404
    legacy_rows = c.get("/markets?include_legacy=true").json()["markets"]
    assert [row["market_id"] for row in legacy_rows] == [legacy_id]


def test_settlements_paginates(client) -> None:
    c, app = client
    _add_request(
        app.state.engine,
        "0x" + "01" * 32,
        question="Older request",
        status="queued",
        created_at=datetime(2026, 1, 1, tzinfo=timezone.utc),
    )
    _add_request(
        app.state.engine,
        "0x" + "02" * 32,
        question="Newer request",
        status="queued",
        created_at=datetime(2026, 2, 1, tzinfo=timezone.utc),
    )

    rows = c.get("/settlements?limit=1&offset=1").json()["settlements"]
    assert len(rows) == 1
    assert rows[0]["condition_id"] == "0x" + "01" * 32


def test_history_preserves_two_decimal_probability(client) -> None:
    c, app = client
    _ingest(
        app,
        [
            market_created(1),
            split(2, ALICE),
            place(3, 1, ALICE, 0, 0, 4_975_000),
            split(4, BOB),
            place(5, 2, BOB, 0, 1, 4_975_000),
            trade(6, 1, 2, 0, 4 * SHARE, 4_975_000),
        ],
    )

    summary = c.get("/markets").json()["markets"][0]
    assert summary["outcomes"][0]["price"] == 4_975_000
    assert summary["outcomes"][1]["price"] == 10_000_000 - 4_975_000
    assert summary["history"][-1]["yes"] == 49.75


def test_webhook_hmac(client) -> None:
    c, app = client
    settings = app.state.settings
    secret = "whsec_test"
    app.state.settings = Settings(
        **{**settings.__dict__, "webhook_secret": secret}
    )
    # Existing route closure captured the original settings; rebuild is simpler.
    app2 = create_app(app.state.settings, app.state.engine, run_poller=False)
    app2.state.ingestor.sync_once = lambda: 0
    with TestClient(app2) as c2:
        body = json.dumps({"event": {"type_": "contract"}}).encode()
        bad = c2.post("/webhooks/mercury", content=body, headers={"X-Mercury-Signature": "nope"})
        assert bad.status_code == 401
        sig = hmac.new(secret.encode(), body, hashlib.sha256).hexdigest()
        ok = c2.post(
            "/webhooks/mercury",
            content=body,
            headers={"X-Mercury-Signature": sig, "Content-Type": "application/json"},
        )
        assert ok.status_code == 202

def test_multi_outcome_metadata_and_book(client) -> None:
    c, app = client
    _ingest(
        app,
        [
            market_created(
                1,
                outcome_count=3,
                metadata_hash="ab" * 32,
                metadata_uri="ipfs://market",
            ),
            split(2, ALICE),
            split(3, BOB),
            split(4, CAROL),
            place(5, 1, ALICE, 0, 0, 3_000_000),
            place(6, 2, BOB, 1, 0, 3_000_000),
            place(7, 3, CAROL, 2, 0, 4_000_000),
        ],
    )

    market = c.get(f"/markets/{MARKET_ID}").json()
    assert market["outcome_count"] == 3
    assert market["supplies"] == [30 * SHARE, 30 * SHARE, 30 * SHARE]
    assert market["metadata"]["metadata_hash"] == "ab" * 32
    assert market["metadata"]["metadata_uri"] == "ipfs://market"
    assert len(market["outcomes"]) == 3
    assert market["liquidity"] == 10

    book = c.get(f"/markets/{MARKET_ID}/book").json()
    assert len(book["outcomes"]) == 3
    assert book["outcomes"][2]["bids"] == [{"price": 4_000_000, "amount": 10 * SHARE}]

    holders = c.get(f"/markets/{MARKET_ID}/holders").json()["holders"]
    assert len(holders) == 9

    position = c.get(f"/positions/{MARKET_ID}/{ALICE}").json()
    assert position["outcomes"]["0"] == 10 * SHARE


def test_paused_market_is_reported(client) -> None:
    c, app = client
    _ingest(app, [market_created(1), paused_set(2, True)])
    market = c.get(f"/markets/{MARKET_ID}").json()
    assert market["paused"] is True
    assert market["status"] == "paused"

    _ingest(app, [paused_set(3, False)])
    market = c.get(f"/markets/{MARKET_ID}").json()
    assert market["paused"] is False
    assert market["status"] == "open"


def test_new_market_deployment_resets_old_book(client) -> None:
    c, app = client
    _ingest(
        app,
        [
            market_created(1),
            split(2, ALICE),
            place(3, 1, ALICE, 0, 0, P60),
        ],
    )
    assert c.get(f"/markets/{MARKET_ID}/orders").json()["orders"]

    # A CLOB redeploy reuses the condition id but starts with empty state.
    _ingest(app, [market_created(4)])
    market = c.get(f"/markets/{MARKET_ID}").json()
    assert market["collateral"] == 0
    assert market["supplies"] == [0, 0]
    assert c.get(f"/markets/{MARKET_ID}/orders").json()["orders"] == []
    assert c.get(f"/positions/{MARKET_ID}/{ALICE}").json()["yes"] == 0
    assert c.get(f"/markets/{MARKET_ID}/book").json()["status"] == "not_started"


def test_early_betting_close_updates_market(client) -> None:
    c, app = client
    _ingest(app, [market_created(1), close_betting_early(2, 1_700_000_000)])
    market = c.get(f"/markets/{MARKET_ID}").json()
    assert market["close_at"] == 1_700_000_000
    assert market["status"] == "closed"
