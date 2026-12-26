from __future__ import annotations

from datetime import datetime, timezone

import httpx
from pm_indexer.keeper import (
    GammaMetadataSource,
    Keeper,
    KeeperStore,
    PolymarketMarket,
    StellarCurator,
)
from tests.helpers import MARKET_ID

NOW = 1_700_000_000
CID = "0x" + MARKET_ID
VALID_END = datetime.fromtimestamp(NOW + 3 * 24 * 60 * 60, tz=timezone.utc)


class FakeMetadata:
    def __init__(self, market: PolymarketMarket | None = None) -> None:
        self.market = market or PolymarketMarket(
            condition_id=CID,
            question="Will it rain?",
            outcomes=("Yes", "No"),
            end_date=VALID_END,
        )
        self.calls: list[str] = []

    def fetch(self, condition_id: str) -> PolymarketMarket:
        self.calls.append(condition_id)
        return self.market


class FakeRelay:
    def __init__(self) -> None:
        self.is_registered = False
        self.is_relayed = False
        self.supported_conditions: set[str] | None = None
        self.registered_calls: list[str] = []
        self.relay_calls: list[str] = []

    def supported(self, condition_id: str) -> bool:
        if self.supported_conditions is None:
            return True
        return condition_id in self.supported_conditions

    def registered(self, condition_id: str) -> bool:
        return self.is_registered

    def relayed(self, condition_id: str) -> bool:
        return self.is_relayed

    def register(self, condition_id: str) -> str:
        self.registered_calls.append(condition_id)
        self.is_registered = True
        return "relay-register-tx"

    def relay(self, condition_id: str) -> str:
        self.relay_calls.append(condition_id)
        self.is_relayed = True
        return "relay-result-tx"


class FakeCTF:
    def __init__(self, outcome: int | None = None) -> None:
        self.value = outcome

    def outcome(self, condition_id: str) -> int | None:
        return self.value


class FakeStellar:
    def __init__(self) -> None:
        self.is_created = False
        self.create_calls: list[tuple[str, int, int, int, int]] = []
        self.fail: Exception | None = None

    def exists(self, condition_id: str) -> bool:
        return self.is_created

    def create(
        self,
        condition_id: str,
        outcome_count: int,
        close_at: int,
        end_time: int,
        refund_after: int,
        metadata_hash: bytes = b"",
        metadata_uri: str = "",
    ) -> str:
        if self.fail is not None:
            raise self.fail
        self.create_calls.append(
            (condition_id, outcome_count, close_at, end_time, refund_after)
        )
        self.is_created = True
        return "stellar-create-tx"


class FakeAlerts:
    def __init__(self) -> None:
        self.events: list[tuple[str, dict]] = []

    def send(self, event: str, payload: dict) -> None:
        self.events.append((event, payload))


def _keeper(
    tmp_path,
    *,
    metadata=None,
    relay=None,
    ctf=None,
    stellar=None,
    alerts=None,
    now=NOW,
):
    return Keeper(
        metadata=metadata or FakeMetadata(),
        relay=relay or FakeRelay(),
        ctf=ctf or FakeCTF(),
        stellar=stellar or FakeStellar(),
        alerts=alerts or FakeAlerts(),
        store=KeeperStore(tmp_path / "keeper.json"),
        close_buffer=3600,
        refund_grace=7 * 24 * 60 * 60,
        min_close_delay=24 * 60 * 60,
        clock=lambda: now,
    )


def test_creates_stellar_market_and_registers_relay(tmp_path) -> None:
    relay = FakeRelay()
    stellar = FakeStellar()
    keeper = _keeper(tmp_path, relay=relay, stellar=stellar)

    results = keeper.run_once([CID])

    assert results[0].status == "created"
    assert results[0].stellar_tx == "stellar-create-tx"
    end_time = int(VALID_END.timestamp())
    assert stellar.create_calls == [
        (CID, 2, end_time - 24 * 60 * 60, end_time, end_time + 7 * 24 * 60 * 60)
    ]
    assert relay.registered_calls == [CID]
    assert relay.relay_calls == []


def test_is_idempotent_and_waits_for_resolution(tmp_path) -> None:
    relay = FakeRelay()
    stellar = FakeStellar()
    keeper = _keeper(tmp_path, relay=relay, stellar=stellar)

    first = keeper.run_once([CID])[0]
    second = keeper.run_once([CID])[0]

    assert first.status == "created"
    assert second.status == "ready"
    assert len(stellar.create_calls) == 1
    assert len(relay.registered_calls) == 1
    assert relay.relay_calls == []


def test_relays_resolved_ctf_result(tmp_path) -> None:
    relay = FakeRelay()
    stellar = FakeStellar()
    alerts = FakeAlerts()
    keeper = _keeper(
        tmp_path,
        relay=relay,
        stellar=stellar,
        ctf=FakeCTF(outcome=0),
        alerts=alerts,
    )

    keeper.run_once([CID])  # create and register before the close time
    keeper.clock = lambda: int(VALID_END.timestamp())
    result = keeper.run_once([CID])[0]

    assert result.status == "relayed"
    assert result.relay_tx == "relay-result-tx"
    assert relay.relay_calls == [CID]
    assert alerts.events[0][0] == "market_relayed"


def test_relays_result_after_gamma_closes(tmp_path) -> None:
    metadata = FakeMetadata()
    relay = FakeRelay()
    ctf = FakeCTF()
    keeper = _keeper(tmp_path, metadata=metadata, relay=relay, ctf=ctf)

    keeper.run_once([CID])  # create and register while open
    metadata.market = PolymarketMarket(
        condition_id=CID,
        question="",
        outcomes=(),
        end_date=VALID_END,
        version="unknown",
        neg_risk=True,
        active=False,
        closed=True,
    )
    ctf.value = 1
    keeper.clock = lambda: int(VALID_END.timestamp())

    result = keeper.run_once([CID])[0]

    assert result.status == "relayed"
    assert relay.relay_calls == [CID]


def test_skips_market_that_closes_too_soon(tmp_path) -> None:
    metadata = FakeMetadata(
        PolymarketMarket(
            condition_id=CID,
            question="Too soon",
            outcomes=("Yes", "No"),
            end_date=datetime.fromtimestamp(NOW + 3600, tz=timezone.utc),
        )
    )
    relay = FakeRelay()
    result = _keeper(tmp_path, metadata=metadata, relay=relay).run_once([CID])[0]

    assert result.status == "skipped"
    assert "too soon" in (result.error or "")
    assert relay.registered_calls == []


def test_skips_v2_market(tmp_path) -> None:
    metadata = FakeMetadata(
        PolymarketMarket(
            condition_id=CID,
            question="V2 market",
            outcomes=("Yes", "No"),
            end_date=VALID_END,
            version="v2",
        )
    )
    result = _keeper(tmp_path, metadata=metadata).run_once([CID])[0]
    assert result.status == "skipped"
    assert "V2/PositionManager" in (result.error or "")


def test_skips_neg_risk_market(tmp_path) -> None:
    metadata = FakeMetadata(
        PolymarketMarket(
            condition_id=CID,
            question="Neg risk",
            outcomes=("Yes", "No"),
            end_date=VALID_END,
            neg_risk=True,
        )
    )
    result = _keeper(tmp_path, metadata=metadata).run_once([CID])[0]
    assert result.status == "skipped"
    assert "neg-risk" in (result.error or "")


def test_retries_with_backoff_and_alerts(tmp_path) -> None:
    relay = FakeRelay()
    stellar = FakeStellar()
    stellar.fail = RuntimeError("rpc down")
    alerts = FakeAlerts()
    keeper = _keeper(tmp_path, relay=relay, stellar=stellar, alerts=alerts)

    first = keeper.run_once([CID])[0]
    second = keeper.run_once([CID])[0]

    assert first.status == "error"
    assert second.status == "retry_wait"
    assert stellar.create_calls == []
    assert alerts.events[0][0] == "keeper_error"
    state = keeper.store.get(CID)
    assert state is not None and state.attempts == 1
    assert state.next_attempt_at == NOW + 2


def test_honors_on_chain_state_without_local_state(tmp_path) -> None:
    relay = FakeRelay()
    relay.is_registered = True
    relay.is_relayed = True
    stellar = FakeStellar()
    stellar.is_created = True
    keeper = _keeper(tmp_path, relay=relay, stellar=stellar, ctf=FakeCTF(outcome=0))

    result = keeper.run_once([CID])[0]

    assert result.status == "ready"
    assert stellar.create_calls == []
    assert relay.registered_calls == []
    assert relay.relay_calls == []


def test_gamma_metadata_parses_json_fields() -> None:
    payload = [
        {
            "conditionId": CID,
            "question": "Will it rain?",
            "outcomes": '["Yes", "No"]',
            "endDate": "2026-01-02T03:04:05Z",
            "version": "v1",
            "negRisk": False,
            "active": True,
            "closed": False,
        }
    ]

    def handler(request: httpx.Request) -> httpx.Response:
        assert request.url.params["condition_ids"] == CID
        return httpx.Response(200, json=payload)

    client = httpx.Client(transport=httpx.MockTransport(handler))
    market = GammaMetadataSource(client=client).fetch(CID)

    assert market.condition_id == CID
    assert market.outcomes == ("Yes", "No")
    assert market.stellar_market_id == MARKET_ID
    assert market.end_date.tzinfo == timezone.utc


def test_stellar_curator_builds_create_market_call() -> None:
    from stellar_sdk import Keypair

    key = Keypair.random()
    calls = []

    class FakeAssembled:
        def sign_and_submit(self):
            return "submitted"

    class FakeClient:
        def invoke(self, fn, params, source=None, signer=None):
            calls.append((fn, [p.to_json() for p in params], source, signer))
            return FakeAssembled()

    class FakeView:
        def market(self, market_id):
            return None

    curator = StellarCurator(
        "C" * 56,
        "https://rpc.example",
        "Test SDF Network ; September 2015",
        key.secret,
        view=FakeView(),
        client=FakeClient(),
    )
    tx = curator.create(
        CID,
        3,
        1_800_000_000,
        1_800_086_400,
        1_800_690_000,
        b"\x11" * 32,
        "ipfs://market",
    )

    assert tx == "submitted"
    fn, params, source, signer = calls[0]
    assert fn == "create_market"
    assert MARKET_ID in params[0]
    import json
    assert json.loads(params[1])["u32"] == 3
    assert json.loads(params[2])["u64"] == "1800000000"
    assert json.loads(params[3])["u64"] == "1800086400"
    assert json.loads(params[4])["u64"] == "1800690000"
    assert json.loads(params[5])["bytes"] == "11" * 32
    assert json.loads(params[6])["string"] == "ipfs://market"
    assert source == key.public_key and signer == key


def test_does_not_relay_result_before_end_time(tmp_path) -> None:
    relay = FakeRelay()
    stellar = FakeStellar()
    keeper = _keeper(tmp_path, relay=relay, stellar=stellar, ctf=FakeCTF(outcome=0))

    result = keeper.run_once([CID])[0]

    assert result.status == "skipped"
    assert "before the Stellar end time" in (result.error or "")
    assert relay.relay_calls == []


def test_ctf_outcome_mapping() -> None:
    from pm_indexer.keeper import Web3Relay

    class Call:
        def __init__(self, value):
            self.value = value

        def call(self):
            return self.value

    class Functions:
        def __init__(self, denominator, numerators):
            self.denominator = denominator
            self.numerators = numerators

        def payoutDenominator(self, condition_id):
            return Call(self.denominator)

        def payoutNumerators(self, condition_id, index):
            return Call(self.numerators[index])

        def getOutcomeSlotCount(self, condition_id):
            return Call(len(self.numerators))

    class Contract:
        def __init__(self, denominator, numerators):
            self.functions = Functions(denominator, numerators)

    relay = object.__new__(Web3Relay)
    relay.ctf = Contract(0, (0, 0))
    assert relay.outcome(CID) is None

    relay.ctf = Contract(1, (1, 0))
    assert relay.outcome(CID) == 0
    relay.ctf = Contract(1, (0, 1))
    assert relay.outcome(CID) == 1
    relay.ctf = Contract(2, (1, 1))
    assert relay.outcome(CID) == 255
    relay.ctf = Contract(3, (1, 2))
    try:
        relay.outcome(CID)
    except ValueError as exc:
        assert "ambiguous" in str(exc)
    else:
        raise AssertionError("expected ambiguous payout error")


class FakeStellarLandedBeforeError(FakeStellar):
    def exists(self, condition_id: str) -> bool:
        return self.is_created

    def create(
        self,
        condition_id: str,
        outcome_count: int,
        close_at: int,
        end_time: int,
        refund_after: int,
        metadata_hash: bytes = b"",
        metadata_uri: str = "",
    ) -> str:
        self.is_created = True
        raise RuntimeError("RPC returned an error after submission")


def test_recovers_when_create_landed_before_rpc_error(tmp_path) -> None:
    stellar = FakeStellarLandedBeforeError()
    relay = FakeRelay()
    keeper = _keeper(tmp_path, relay=relay, stellar=stellar)

    result = keeper.run_once([CID])[0]

    assert result.status == "ready"
    assert result.error is None
    state = keeper.store.get(CID)
    assert state is not None and state.stellar_created is True
    assert relay.registered_calls == [CID]


def test_skips_condition_absent_from_ctf(tmp_path) -> None:
    relay = FakeRelay()
    relay.supported_conditions = set()
    stellar = FakeStellar()
    result = _keeper(tmp_path, relay=relay, stellar=stellar).run_once([CID])[0]
    assert result.status == "skipped"
    assert "2..32 outcome CTF market" in (result.error or "")
    assert stellar.create_calls == []
