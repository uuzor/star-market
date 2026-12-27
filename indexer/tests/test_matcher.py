from __future__ import annotations

from stellar_sdk import Keypair

from pm_indexer.matcher import MatchIntent, OrderBookMatcher, SorobanMatcher
from pm_indexer.models import Market
from pm_indexer.projector import Ingestor
from tests.helpers import (
    ALICE,
    BOB,
    MARKET_ID,
    P40,
    P50,
    P60,
    SHARE,
    market_created,
    place,
    split,
)


def _seed(ingestor: Ingestor, events: list[dict]) -> None:
    for raw in events:
        ingestor.ingest(raw)


def test_plans_same_outcome_cross(ingestor: Ingestor) -> None:
    _seed(
        ingestor,
        [
            market_created(1),
            place(2, 1, ALICE, 0, 0, P60),
            place(3, 2, BOB, 0, 1, P50),
        ],
    )

    intent = OrderBookMatcher(ingestor.sessions).plan_market(MARKET_ID)
    assert intent == MatchIntent("order", MARKET_ID, (1, 2), 10 * SHARE)
    assert intent.contract_fn == "match_orders"


def test_plans_complete_set_mint(ingestor: Ingestor) -> None:
    _seed(
        ingestor,
        [
            market_created(1),
            place(2, 1, ALICE, 0, 0, P60),
            place(3, 2, BOB, 1, 0, P40),
        ],
    )

    intent = OrderBookMatcher(ingestor.sessions).plan_market(MARKET_ID)
    assert intent == MatchIntent("mint", MARKET_ID, (1, 2), 10 * SHARE)
    assert intent.contract_fn == "match_buy_orders"


def test_plans_complete_set_merge(ingestor: Ingestor) -> None:
    _seed(
        ingestor,
        [
            market_created(1),
            split(2, ALICE),
            split(3, BOB),
            place(4, 1, ALICE, 0, 1, P60),
            place(5, 2, BOB, 1, 1, P40),
        ],
    )

    intent = OrderBookMatcher(ingestor.sessions).plan_market(MARKET_ID)
    assert intent == MatchIntent("merge", MARKET_ID, (1, 2), 10 * SHARE)
    assert intent.contract_fn == "match_sell_orders"


def test_plans_complete_set_mint_above_one(ingestor: Ingestor) -> None:
    _seed(
        ingestor,
        [
            market_created(1),
            place(2, 1, ALICE, 0, 0, P60),
            place(3, 2, BOB, 1, 0, P50),
        ],
    )

    intent = OrderBookMatcher(ingestor.sessions).plan_market(MARKET_ID)
    assert intent == MatchIntent("mint", MARKET_ID, (1, 2), 10 * SHARE)


def test_plans_complete_set_merge_below_one(ingestor: Ingestor) -> None:
    _seed(
        ingestor,
        [
            market_created(1),
            split(2, ALICE),
            split(3, BOB),
            place(4, 1, ALICE, 0, 1, P40),
            place(5, 2, BOB, 1, 1, P50),
        ],
    )

    intent = OrderBookMatcher(ingestor.sessions).plan_market(MARKET_ID)
    assert intent == MatchIntent("merge", MARKET_ID, (1, 2), 10 * SHARE)


def test_skips_non_crossing_complete_set_buy(ingestor: Ingestor) -> None:
    _seed(
        ingestor,
        [
            market_created(1),
            place(2, 1, ALICE, 0, 0, P50),
            place(3, 2, BOB, 1, 0, P40),
        ],
    )
    assert OrderBookMatcher(ingestor.sessions).plan_market(MARKET_ID) is None


def test_skips_non_crossing_complete_set_sell(ingestor: Ingestor) -> None:
    _seed(
        ingestor,
        [
            market_created(1),
            split(2, ALICE),
            split(3, BOB),
            place(4, 1, ALICE, 0, 1, P60),
            place(5, 2, BOB, 1, 1, P50),
        ],
    )
    assert OrderBookMatcher(ingestor.sessions).plan_market(MARKET_ID) is None


def test_skips_self_trade_and_closed_market(ingestor: Ingestor) -> None:
    _seed(
        ingestor,
        [
            market_created(1),
            place(2, 1, ALICE, 0, 0, P60),
            place(3, 2, ALICE, 0, 1, P50),
        ],
    )
    matcher = OrderBookMatcher(ingestor.sessions)
    assert matcher.plan_market(MARKET_ID) is None

    matcher = OrderBookMatcher(ingestor.sessions)
    with ingestor.sessions() as session:
        market = session.get(Market, MARKET_ID)
        assert market is not None
        market.close_at = 0
        session.commit()
    assert matcher.plan_market(MARKET_ID) is None


def test_run_once_submits_intent(ingestor: Ingestor) -> None:
    _seed(
        ingestor,
        [
            market_created(1),
            place(2, 1, ALICE, 0, 0, P60),
            place(3, 2, BOB, 0, 1, P50),
        ],
    )
    seen: list[MatchIntent] = []
    results = OrderBookMatcher(ingestor.sessions).run_once(
        lambda intent: seen.append(intent) or "tx-hash"
    )
    assert len(results) == 1
    assert results[0].tx_hash == "tx-hash"
    assert seen == [MatchIntent("order", MARKET_ID, (1, 2), 10 * SHARE)]


def test_soroban_matcher_builds_match_call() -> None:
    key = Keypair.random()
    calls = []

    class FakeAssembled:
        def sign_and_submit(self):
            return "submitted"

    class FakeClient:
        def invoke(self, fn, params, source=None, signer=None):
            calls.append((fn, [p.to_json() for p in params], source, signer))
            return FakeAssembled()

    matcher = SorobanMatcher(
        "C" * 56, "https://rpc.example", "Test SDF Network ; September 2015",
        key.secret, client=FakeClient(),
    )
    tx = matcher.submit(MatchIntent("mint", MARKET_ID, (7, 9), 15_000_000))
    assert tx == "submitted"
    fn, params, source, signer = calls[0]
    assert fn == "match_buy_orders"
    assert "7" in params[0] and "9" in params[1] and "15000000" in params[2]
    assert source == key.public_key and signer == key
