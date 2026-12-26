import httpx
import pytest

from pm_indexer.mercury import MercuryClient, MercuryError
from tests.helpers import CONTRACT_ID


def test_fetch_events_auth_and_cursor() -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        assert request.headers["Authorization"] == "Bearer token"
        assert request.url.params["cursor"] == "42"
        assert request.url.params["limit"] == "10"
        return httpx.Response(200, json=[{"id": 43, "data": "x"}])

    client = MercuryClient(
        "https://example.test/rest",
        "token",
        CONTRACT_ID,
        page_limit=10,
        transport=httpx.MockTransport(handler),
    )
    assert client.fetch_events(42)[0]["id"] == 43


def test_fetch_events_401() -> None:
    client = MercuryClient(
        "https://example.test/rest",
        "bad",
        CONTRACT_ID,
        transport=httpx.MockTransport(lambda _: httpx.Response(401)),
    )
    with pytest.raises(MercuryError):
        client.fetch_events(0)


def test_fetch_events_accepts_events_key() -> None:
    client = MercuryClient(
        "https://example.test/rest",
        "token",
        CONTRACT_ID,
        transport=httpx.MockTransport(
            lambda _: httpx.Response(200, json={"events": [{"id": 1}]})
        ),
    )
    assert client.fetch_events(0) == [{"id": 1}]
