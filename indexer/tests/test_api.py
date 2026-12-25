import hashlib
import hmac
import json

import pytest
from fastapi.testclient import TestClient

from pm_indexer.api import create_app
from pm_indexer.config import Settings
from tests.helpers import (
    ALICE,
    BOB,
    MARKET_ID,
    P50,
    P60,
    SHARE,
    market_created,
    place,
    resolve,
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


def test_resolved_market(client) -> None:
    c, app = client
    _ingest(app, [market_created(1), resolve(2, 0)])
    body = c.get(f"/markets/{MARKET_ID}/book").json()
    assert body["status"] == "resolved"
    assert body["market"]["winning_outcome"] == 0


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
