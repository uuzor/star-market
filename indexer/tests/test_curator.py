from __future__ import annotations

from datetime import datetime, timezone
from types import SimpleNamespace

import httpx
import pytest
from fastapi.testclient import TestClient
from sqlalchemy.engine import Engine

from pm_indexer.api import create_app
from pm_indexer.config import Settings
from pm_indexer.curator import (
    CurationService,
    CuratorError,
    CuratorQueue,
    parse_reference,
)
from pm_indexer.db import session_factory

CID = "0x010959a0dc02a26610038d024375095c9d5c9b6e5727333f2eb57020263007b3"
CID2 = "0x526ed6f36760e92d19dcb2104fe520f901bf9399b9b0726e7fe57430090e30ef"
END = "2027-01-05T15:00:00Z"
NOW = int(datetime(2026, 12, 26, 6, 0, tzinfo=timezone.utc).timestamp())


def _gamma_market(cid: str = CID, **overrides) -> dict:
    row = {
        "conditionId": cid,
        "question": "Will the test market resolve YES?",
        "outcomes": '["Yes", "No"]',
        "outcomePrices": '["0.4", "0.6"]',
        "endDate": END,
        "negRisk": False,
        "active": True,
        "closed": False,
        "version": "v1",
        "slug": f"market-{cid[-6:]}",
        "volumeNum": 12_500,
        "liquidityNum": 800,
    }
    row.update(overrides)
    return row


def _gamma_client() -> httpx.Client:
    def handler(request: httpx.Request) -> httpx.Response:
        if request.url.path.endswith("/events"):
            return httpx.Response(
                200,
                json=[
                    {
                        "slug": "test-event",
                        "markets": [_gamma_market(), _gamma_market(CID2)],
                    }
                ],
            )
        rows = [_gamma_market()]
        if request.url.params.get("slug") == "market-slug":
            rows = [_gamma_market()]
        return httpx.Response(200, json=rows)

    return httpx.Client(transport=httpx.MockTransport(handler))


def _service() -> CurationService:
    return CurationService("https://gamma.test", client=_gamma_client())


class _MissingCtf:
    def outcome_slot_count(self, condition_id: str) -> int:
        return 0


def test_parse_reference_accepts_condition_and_polymarket_paths() -> None:
    assert parse_reference(CID) == ("condition", CID)
    assert parse_reference(CID[2:]) == ("condition", CID)
    assert parse_reference("https://polymarket.com/event/test-event?tid=1") == (
        "event",
        "test-event",
    )
    assert parse_reference("https://polymarket.com/market/market-slug") == (
        "market",
        "market-slug",
    )
    with pytest.raises(CuratorError):
        parse_reference("https://example.com/market/nope")
    with pytest.raises(CuratorError):
        parse_reference("nope")


def test_preview_condition_and_reject_v2() -> None:
    service = _service()
    preview = service.preview(CID, now=NOW)
    assert len(preview["candidates"]) == 1
    candidate = preview["candidates"][0]
    assert candidate["eligible"] is True
    assert candidate["close_at"] == int(datetime(2027, 1, 4, 15, 0, tzinfo=timezone.utc).timestamp())
    assert candidate["outcomes"] == [{"label": "Yes", "price": 40}, {"label": "No", "price": 60}]

    blocked = _service()
    blocked.client = httpx.Client(
        transport=httpx.MockTransport(
            lambda request: httpx.Response(
                200, json=[_gamma_market(version="v2")]
            )
        )
    )
    preview = blocked.preview(CID, now=NOW)
    assert preview["candidates"][0]["eligible"] is False
    assert "V2" in (preview["candidates"][0]["reason"] or "")


def test_preview_testnet_mirror_allows_missing_ctf() -> None:
    service = CurationService(
        "https://gamma.test",
        client=_gamma_client(),
        ctf=_MissingCtf(),
        testnet_mirror=True,
    )
    preview = service.preview(CID, now=NOW)
    candidate = preview["candidates"][0]
    assert preview["testnet_mode"] is True
    assert candidate["eligible"] is True
    assert candidate["testnet_only"] is True
    assert candidate["reason"] is None


def test_preview_missing_ctf_rejected_without_testnet_mirror() -> None:
    service = CurationService(
        "https://gamma.test", client=_gamma_client(), ctf=_MissingCtf()
    )
    candidate = service.preview(CID, now=NOW)["candidates"][0]
    assert candidate["eligible"] is False
    assert candidate["testnet_only"] is False
    assert "direct CTF" in (candidate["reason"] or "")


def test_preview_event_returns_all_binary_candidates() -> None:
    preview = _service().preview("https://polymarket.com/event/test-event", now=NOW)
    assert {candidate["condition_id"] for candidate in preview["candidates"]} == {
        CID,
        CID2,
    }
    assert all(candidate["eligible"] for candidate in preview["candidates"])


def test_queue_round_trip_and_keeper_status(engine: Engine) -> None:
    sessions = session_factory(engine)
    queue = CuratorQueue(sessions)
    candidate = _service().candidates(CID, now=NOW)[0]

    row = queue.enqueue(candidate, "from the form")
    assert row.status == "queued"
    assert queue.active_ids() == [CID]

    queue.apply(
        [
            SimpleNamespace(
                condition_id=CID,
                status="created",
                stellar_tx="abc",
                relay_tx="def",
                close_at=candidate.close_at,
                refund_after=candidate.refund_after,
                error=None,
            )
        ],
        SimpleNamespace(get=lambda _: None),
    )
    row = queue.get(CID)
    assert row is not None
    assert row.status == "created"
    assert row.stellar_tx == "abc"
    assert queue.active_ids() == [CID]

    queue.apply(
        [
            SimpleNamespace(
                condition_id=CID,
                status="relayed",
                stellar_tx=None,
                relay_tx=None,
                close_at=None,
                refund_after=None,
                error=None,
            )
        ],
        SimpleNamespace(get=lambda _: None),
    )
    assert queue.active_ids() == [CID]

    queue.apply(
        [
            SimpleNamespace(
                condition_id=CID,
                status="executed",
                stellar_tx=None,
                relay_tx=None,
                close_at=None,
                refund_after=None,
                error=None,
            )
        ],
        SimpleNamespace(get=lambda _: None),
    )
    assert queue.active_ids() == []


def test_api_preview_and_enqueue(settings: Settings, engine: Engine) -> None:
    app = create_app(settings, engine, run_poller=False, curator=_service())
    with TestClient(app) as client:
        preview = client.post(
            "/curator/preview",
            json={"reference": "https://polymarket.com/event/test-event"},
        )
        assert preview.status_code == 200
        body = preview.json()
        assert body["candidates"][0]["eligible"] is True
        assert body["candidates"][0]["already_indexed"] is False

        queued = client.post(
            "/curator/requests",
            json={"condition_id": CID, "note": "test"},
        )
        assert queued.status_code == 202
        assert queued.json()["status"] == "queued"
        assert queued.json()["market_id"] == CID[2:].lower()

        status = client.get(f"/curator/requests/{CID}")
        assert status.status_code == 200
        assert status.json()["status"] == "queued"
        assert status.json()["note"] == "test"
        assert status.json()["market_id"] == CID[2:].lower()

        duplicate = client.post("/curator/requests", json={"condition_id": CID})
        assert duplicate.status_code == 202
        assert duplicate.json()["status"] == "queued"


class FakeRegistry:
    def __init__(self, slots: int) -> None:
        self.slots = slots

    def outcome_slot_count(self, condition_id: str) -> int:
        return self.slots


def test_preview_blocks_condition_missing_from_ctf() -> None:
    service = CurationService(
        "https://gamma.test", client=_gamma_client(), ctf=FakeRegistry(0)
    )
    preview = service.preview(CID, now=NOW)
    candidate = preview["candidates"][0]
    assert candidate["eligible"] is False
    assert "2..32" in (candidate["reason"] or "")


def test_preview_blocks_gamma_ctf_arity_mismatch() -> None:
    service = CurationService(
        "https://gamma.test", client=_gamma_client(), ctf=FakeRegistry(3)
    )
    preview = service.preview(CID, now=NOW)
    candidate = preview["candidates"][0]
    assert candidate["eligible"] is False
    assert "Gamma outcomes do not match" in (candidate["reason"] or "")


def test_apply_records_manual_keeper_condition(engine: Engine) -> None:
    sessions = session_factory(engine)
    queue = CuratorQueue(sessions)
    state = SimpleNamespace(question="Manual keeper market")
    queue.apply(
        [
            SimpleNamespace(
                condition_id=CID,
                status="relayed",
                stellar_tx="abc",
                relay_tx="def",
                close_at=123,
                refund_after=456,
                error=None,
            )
        ],
        SimpleNamespace(get=lambda _: state),
    )
    row = queue.get(CID)
    assert row is not None
    assert row.question == "Manual keeper market"
    assert row.status == "relayed"
    assert row.stellar_tx == "abc"
    assert row.relay_tx == "def"
