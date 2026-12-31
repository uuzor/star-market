from __future__ import annotations

from datetime import datetime, timezone

import httpx
import pytest
from pm_indexer.keeper import (
    decode_result_payload,
    GammaMetadataSource,
    Keeper,
    KeeperMarket,
    KeeperStore,
    MAX_KEEPER_ATTEMPTS,
    PolymarketMarket,
    CONTRACT_CALL_TOPIC,
    RESULT_RELAYED_TOPIC,
    RelayMessage,
    StellarCurator,
    decode_relay_message,
)
from tests.helpers import MARKET_ID

NOW = 1_700_000_000
CID = "0x" + MARKET_ID
VALID_END = datetime.fromtimestamp(NOW + 3 * 24 * 60 * 60, tz=timezone.utc)
PAYLOAD = b"\x02" + bytes.fromhex(MARKET_ID) + b"\x02\x00" + (NOW + 1).to_bytes(8, "big")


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
        self.outcome_count_value = 2
        self.registered_calls: list[str] = []
        self.relay_calls: list[str] = []
        self.message_calls: list[tuple[str, str | None]] = []
        self.payload = PAYLOAD
        self.outcome = 0

    def outcome_count(self, condition_id: str) -> int:
        if self.supported_conditions is not None and condition_id not in self.supported_conditions:
            return 0
        return self.outcome_count_value

    def supported(self, condition_id: str) -> bool:
        return 2 <= self.outcome_count(condition_id) <= 32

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
        return "0xrelay-result-tx"

    def message(self, condition_id: str, tx_hash: str | None = None) -> RelayMessage:
        self.message_calls.append((condition_id, tx_hash))
        return RelayMessage(
            condition_id=condition_id,
            outcome=self.outcome,
            payload=self.payload,
            message_id="0xrelay-result-tx-3",
            source_chain="polygon-sepolia",
            source_address="0xRelay",
        )


class FakeCTF:
    def __init__(self, outcome: int | None = None) -> None:
        self.value = outcome

    def outcome(self, condition_id: str) -> int | None:
        return self.value


class FakeStellar:
    def __init__(self) -> None:
        self.is_created = False
        self.market_value: dict | None = None
        self.created_market: dict | None = None
        self.create_calls: list[tuple[str, int, int, int, int]] = []
        self.close_early_calls: list[str] = []
        self.execute_calls: list[tuple[str, str, str, bytes]] = []
        self.fail: Exception | None = None
        self.execute_fail: Exception | None = None

    def exists(self, condition_id: str) -> bool:
        return self.is_created

    def market(self, condition_id: str) -> dict | None:
        return self.market_value if self.market_value is not None else self.created_market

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
        self.created_market = {
            "outcome_count": outcome_count,
            "close_at": close_at,
            "end_time": end_time,
            "refund_after": refund_after,
            "metadata_hash": metadata_hash.hex() if metadata_hash else "00" * 32,
            "metadata_uri": metadata_uri,
            "resolved": False,
            "winning_outcome": 255,
        }
        self.is_created = True
        return "stellar-create-tx"

    def close_early(self, condition_id: str) -> str:
        self.close_early_calls.append(condition_id)
        return "stellar-close-tx"

    def execute(
        self,
        source_chain: str,
        message_id: str,
        source_address: str,
        payload: bytes,
    ) -> str:
        if self.execute_fail is not None:
            raise self.execute_fail
        self.execute_calls.append((source_chain, message_id, source_address, payload))
        return "stellar-execute-tx"


class FakeGateway:
    def __init__(self) -> None:
        self.approved_value = False
        self.executed_value = False
        self.approved_calls: list[RelayMessage] = []
        self.executed_calls: list[RelayMessage] = []

    def approved(self, message: RelayMessage) -> bool:
        self.approved_calls.append(message)
        return self.approved_value

    def executed(self, message: RelayMessage) -> bool:
        self.executed_calls.append(message)
        return self.executed_value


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
    gateway=None,
    testnet_mirror=False,
    now=NOW,
):
    return Keeper(
        metadata=metadata or FakeMetadata(),
        relay=relay or FakeRelay(),
        ctf=ctf or FakeCTF(),
        stellar=stellar or FakeStellar(),
        alerts=alerts or FakeAlerts(),
        store=KeeperStore(tmp_path / "keeper.json"),
        gateway=gateway,
        close_buffer=3600,
        refund_grace=7 * 24 * 60 * 60,
        min_close_delay=24 * 60 * 60,
        testnet_mirror=testnet_mirror,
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
    ctf = FakeCTF()
    keeper = _keeper(
        tmp_path,
        relay=relay,
        stellar=stellar,
        ctf=ctf,
        alerts=alerts,
    )

    keeper.run_once([CID])  # create and register before the result exists
    ctf.value = 0
    keeper.clock = lambda: int(VALID_END.timestamp())
    result = keeper.run_once([CID])[0]

    assert result.status == "relayed"
    assert result.relay_tx == "0xrelay-result-tx"
    assert relay.relay_calls == [CID]
    assert alerts.events[0][0] == "market_relayed"


def test_waits_for_axelar_approval_then_executes(tmp_path) -> None:
    relay = FakeRelay()
    stellar = FakeStellar()
    gateway = FakeGateway()
    alerts = FakeAlerts()
    keeper = _keeper(
        tmp_path,
        relay=relay,
        stellar=stellar,
        ctf=FakeCTF(outcome=0),
        gateway=gateway,
        alerts=alerts,
    )

    keeper.run_once([CID])
    keeper.clock = lambda: int(VALID_END.timestamp())

    pending = keeper.run_once([CID])[0]
    assert pending.status == "approval_pending"
    assert pending.message_id == "0xrelay-result-tx-3"
    assert stellar.execute_calls == []
    assert relay.message_calls == [(CID, "0xrelay-result-tx")]

    gateway.approved_value = True
    executed = keeper.run_once([CID])[0]
    assert executed.status == "executed"
    assert executed.execution_tx == "stellar-execute-tx"
    assert stellar.execute_calls == [
        ("polygon-sepolia", "0xrelay-result-tx-3", "0xRelay", PAYLOAD)
    ]
    assert alerts.events[-1][0] == "market_executed"

    again = keeper.run_once([CID])[0]
    assert again.status == "executed"
    assert len(stellar.execute_calls) == 1
    state = keeper.store.get(CID)
    assert state is not None and state.executed is True


def test_retries_relay_after_delivery_stalls(tmp_path) -> None:
    relay = FakeRelay()
    gateway = FakeGateway()
    alerts = FakeAlerts()
    keeper = _keeper(
        tmp_path,
        relay=relay,
        stellar=FakeStellar(),
        ctf=FakeCTF(outcome=0),
        gateway=gateway,
        alerts=alerts,
    )
    keeper.run_once([CID])

    end = int(VALID_END.timestamp())
    keeper.clock = lambda: end
    first = keeper.run_once([CID])[0]
    assert first.status == "approval_pending"
    assert relay.relay_calls == [CID]

    keeper.clock = lambda: end + 60 * 60 + 1
    retried = keeper.run_once([CID])[0]
    assert retried.status == "relay_retried"
    assert relay.relay_calls == [CID, CID]
    assert alerts.events[-1][0] == "market_relay_retried"

    gateway.approved_value = True
    executed = keeper.run_once([CID])[0]
    assert executed.status == "executed"


def test_marks_executed_when_gateway_already_executed(tmp_path) -> None:
    relay = FakeRelay()
    relay.is_registered = True
    relay.is_relayed = True
    stellar = FakeStellar()
    stellar.is_created = True
    gateway = FakeGateway()
    gateway.executed_value = True
    keeper = _keeper(
        tmp_path, relay=relay, stellar=stellar, gateway=gateway
    )

    result = keeper.run_once([CID])[0]

    assert result.status == "executed"
    assert stellar.execute_calls == []
    state = keeper.store.get(CID)
    assert state is not None and state.executed is True


def test_waits_for_stellar_end_time_after_approval(tmp_path) -> None:
    relay = FakeRelay()
    stellar = FakeStellar()
    gateway = FakeGateway()
    gateway.approved_value = True
    keeper = _keeper(
        tmp_path,
        relay=relay,
        stellar=stellar,
        ctf=FakeCTF(outcome=0),
        gateway=gateway,
    )

    keeper.run_once([CID])
    state = keeper.store.get(CID)
    assert state is not None
    state.relayed = True
    state.relay_tx = "0xrelay-result-tx"
    keeper.store.put(state)
    keeper.clock = lambda: int(VALID_END.timestamp()) - 1

    result = keeper.run_once([CID])[0]

    assert result.status == "execution_pending"
    assert stellar.execute_calls == []


def test_does_not_execute_after_refund_window_opens(tmp_path) -> None:
    relay = FakeRelay()
    stellar = FakeStellar()
    gateway = FakeGateway()
    gateway.approved_value = True
    keeper = _keeper(
        tmp_path,
        relay=relay,
        stellar=stellar,
        ctf=FakeCTF(outcome=0),
        gateway=gateway,
    )

    keeper.run_once([CID])
    state = keeper.store.get(CID)
    assert state is not None
    state.relayed = True
    state.relay_tx = "0xrelay-result-tx"
    keeper.store.put(state)
    keeper.clock = lambda: state.refund_after

    result = keeper.run_once([CID])[0]

    assert result.status == "skipped"
    assert "refund window" in (result.error or "")
    assert stellar.execute_calls == []


def test_stops_after_refund_window_even_without_approval(tmp_path) -> None:
    relay = FakeRelay()
    gateway = FakeGateway()
    keeper = _keeper(tmp_path, relay=relay, gateway=gateway, ctf=FakeCTF(outcome=0))

    keeper.run_once([CID])
    state = keeper.store.get(CID)
    assert state is not None
    state.relayed = True
    state.relay_tx = "0xrelay-result-tx"
    keeper.store.put(state)
    keeper.clock = lambda: state.refund_after

    result = keeper.run_once([CID])[0]

    assert result.status == "skipped"
    assert "refund window" in (result.error or "")
    assert gateway.approved_calls == []


def test_decodes_payload_and_message_id_from_relay_receipt() -> None:
    from eth_abi import encode

    tx_hash = "0x" + "ab" * 32
    receipt = {
        "logs": [
            {
                "address": "0xRelay",
                "topics": [
                    RESULT_RELAYED_TOPIC,
                    "0x" + MARKET_ID,
                    "0x" + "0" * 63 + "0",
                    "0x" + "11" * 32,
                ],
                "data": "0x" + encode(["bytes"], [PAYLOAD]).hex(),
                "logIndex": 4,
            },
            {
                "address": "0xGateway",
                "topics": [
                    CONTRACT_CALL_TOPIC,
                    "0x" + "22" * 32,
                    "0x" + "33" * 32,
                ],
                "data": "0x",
                "logIndex": 3,
            },
        ]
    }

    message = decode_relay_message(
        CID, tx_hash, receipt, "0xRelay", "0xGateway", "polygon-sepolia"
    )

    assert message.payload == PAYLOAD
    assert message.outcome == 0
    assert message.message_id == f"{tx_hash}-3"
    assert message.source_address == "0xRelay"


def test_rejects_payload_with_wrong_market_id() -> None:
    bad = bytearray(PAYLOAD)
    bad[1] ^= 0xFF

    with pytest.raises(ValueError, match="market mismatch"):
        decode_result_payload(bytes(bad), CID)


def test_rejects_payload_with_outcome_outside_count() -> None:
    bad = bytearray(PAYLOAD)
    bad[34] = 2

    with pytest.raises(ValueError, match="invalid relay outcome"):
        decode_result_payload(bytes(bad), CID)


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


def test_testnet_mirror_creates_stellar_market_without_relay(tmp_path) -> None:
    relay = FakeRelay()
    relay.outcome_count_value = 0
    stellar = FakeStellar()
    result = _keeper(
        tmp_path, relay=relay, stellar=stellar, testnet_mirror=True
    ).run_once([CID])[0]

    assert result.status == "created"
    assert result.testnet_only is True
    assert result.stellar_tx == "stellar-create-tx"
    assert stellar.create_calls and stellar.create_calls[0][1] == 2
    assert relay.registered_calls == []
    assert relay.relay_calls == []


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


def test_quarantines_after_max_attempts(tmp_path) -> None:
    alerts = FakeAlerts()
    keeper = _keeper(tmp_path, alerts=alerts)
    keeper.store.put(KeeperMarket(condition_id=CID, stellar_market_id=CID[2:]))

    for _ in range(MAX_KEEPER_ATTEMPTS):
        result = keeper._fail(CID, RuntimeError("permanent failure"))

    assert result.status == "quarantined"
    assert alerts.events[-1][0] == "keeper_quarantined"
    state = keeper.store.get(CID)
    assert state is not None and state.quarantined is True

    again = keeper.run_once([CID])[0]
    assert again.status == "quarantined"
    assert state.attempts == MAX_KEEPER_ATTEMPTS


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


def test_testnet_mirror_stays_refund_only_after_onchain_reconcile(tmp_path) -> None:
    relay = FakeRelay()
    relay.supported_conditions = set()
    stellar = FakeStellar()
    keeper = _keeper(
        tmp_path,
        relay=relay,
        stellar=stellar,
        ctf=FakeCTF(outcome=0),
        testnet_mirror=True,
    )

    first = keeper.run_once([CID])[0]
    assert first.status == "created"
    assert first.testnet_only is True

    second = keeper.run_once([CID])[0]
    assert second.status == "created"
    assert second.testnet_only is True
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


def test_stellar_curator_builds_execute_call() -> None:
    from stellar_sdk import Keypair

    key = Keypair.random()
    calls = []

    class FakeAssembled:
        def sign_and_submit(self):
            return "submitted"

    class FakeClient:
        def invoke(self, fn, params, source=None, signer=None):
            calls.append((fn, [p.to_json() for p in params]))
            return FakeAssembled()

    curator = StellarCurator(
        "C" * 56,
        "https://rpc.example",
        "Test SDF Network ; September 2015",
        key.secret,
        view=object(),
        client=FakeClient(),
    )

    tx = curator.execute("polygon-sepolia", "0xabc-3", "0xRelay", PAYLOAD)

    assert tx == "submitted"
    assert calls[0][0] == "execute"
    params = [__import__("json").loads(value) for value in calls[0][1]]
    assert params[0]["string"] == "polygon-sepolia"
    assert params[1]["string"] == "0xabc-3"
    assert params[2]["string"] == "0xRelay"
    assert params[3]["bytes"] == PAYLOAD.hex()


def test_axelar_gateway_queries_approval_and_execution() -> None:
    from pm_indexer.keeper import AxelarGateway

    calls = []

    class FakeView:
        def query(self, function, params):
            calls.append((function, params))
            return function == "is_message_approved"

    message = RelayMessage(
        condition_id=CID,
        outcome=0,
        payload=PAYLOAD,
        message_id="0xabc-3",
        source_chain="polygon-sepolia",
        source_address="0xRelay",
    )
    gateway = AxelarGateway(
        "CAYNISV7JNHHOLIWS25GLCIQSCU2DVGCT2SZM6LI6MVIZHYFSA2WO3BR",
        "https://rpc.example",
        "passphrase",
        "CAYNISV7JNHHOLIWS25GLCIQSCU2DVGCT2SZM6LI6MVIZHYFSA2WO3BR",
        view=FakeView(),
    )

    assert gateway.approved(message) is True
    assert gateway.executed(message) is False
    function, params = calls[0]
    assert function == "is_message_approved"
    values = [__import__("json").loads(p.to_json()) for p in params]
    assert values[0]["string"] == "polygon-sepolia"
    assert values[1]["string"] == "0xabc-3"
    assert values[2]["string"] == "0xRelay"
    assert values[3]["address"] == "CAYNISV7JNHHOLIWS25GLCIQSCU2DVGCT2SZM6LI6MVIZHYFSA2WO3BR"
    assert values[4]["bytes"] == message.payload_hash.hex()
    assert calls[1][0] == "is_message_executed"


def test_closes_betting_when_result_arrives_before_end_time(tmp_path) -> None:
    relay = FakeRelay()
    stellar = FakeStellar()
    keeper = _keeper(tmp_path, relay=relay, stellar=stellar, ctf=FakeCTF(outcome=0))

    result = keeper.run_once([CID])[0]

    assert result.status == "closed_early"
    assert "closed early" in (result.error or "")
    assert stellar.close_early_calls == [CID]
    assert relay.relay_calls == []
    state = keeper.store.get(CID)
    assert state is not None and state.close_at == NOW


def test_does_not_fetch_gamma_for_an_existing_market(tmp_path) -> None:
    class BadMetadata:
        def __init__(self) -> None:
            self.calls = 0

        def fetch(self, condition_id: str) -> PolymarketMarket:
            self.calls += 1
            raise RuntimeError("Gamma unavailable")

    metadata = BadMetadata()
    relay = FakeRelay()
    relay.is_registered = True
    relay.is_relayed = True
    stellar = FakeStellar()
    stellar.is_created = True
    stellar.market_value = {
        "outcome_count": 2,
        "close_at": int(VALID_END.timestamp()) - 24 * 60 * 60,
        "end_time": int(VALID_END.timestamp()),
        "refund_after": int(VALID_END.timestamp()) + 7 * 24 * 60 * 60,
        "metadata_hash": "00" * 32,
        "metadata_uri": "",
        "resolved": False,
        "winning_outcome": 255,
    }
    gateway = FakeGateway()
    gateway.approved_value = True
    keeper = _keeper(
        tmp_path,
        metadata=metadata,
        relay=relay,
        stellar=stellar,
        gateway=gateway,
        ctf=FakeCTF(outcome=0),
    )
    state = keeper.store.get(CID)
    assert state is None
    # Seed the state as if a previous keeper run had already relayed the result.
    from pm_indexer.keeper import KeeperMarket

    keeper.store.put(
        KeeperMarket(
            condition_id=CID,
            close_at=int(VALID_END.timestamp()) - 24 * 60 * 60,
            end_time=int(VALID_END.timestamp()),
            refund_after=int(VALID_END.timestamp()) + 7 * 24 * 60 * 60,
            stellar_created=True,
            relay_registered=True,
            relayed=True,
            relay_tx="0xrelay-result-tx",
        )
    )
    keeper.clock = lambda: int(VALID_END.timestamp())

    result = keeper.run_once([CID])[0]

    assert result.status in {"executed", "approval_pending"}
    assert metadata.calls == 0
    assert gateway.executed_calls or gateway.approved_calls


def test_recovers_market_state_from_chain_without_gamma(tmp_path) -> None:
    class BadMetadata:
        def __init__(self) -> None:
            self.calls = 0

        def fetch(self, condition_id: str) -> PolymarketMarket:
            self.calls += 1
            raise RuntimeError("Gamma unavailable")

    metadata = BadMetadata()
    stellar = FakeStellar()
    stellar.is_created = True
    stellar.market_value = {
        "outcome_count": 2,
        "close_at": int(VALID_END.timestamp()) - 24 * 60 * 60,
        "end_time": int(VALID_END.timestamp()),
        "refund_after": int(VALID_END.timestamp()) + 7 * 24 * 60 * 60,
        "metadata_hash": "ab" * 32,
        "metadata_uri": "https://example.test/market",
        "resolved": False,
        "winning_outcome": 255,
    }
    keeper = _keeper(tmp_path, metadata=metadata, stellar=stellar)

    result = keeper.run_once([CID])[0]

    state = keeper.store.get(CID)
    assert metadata.calls == 0
    assert stellar.create_calls == []
    assert state is not None
    assert state.close_at == int(VALID_END.timestamp()) - 24 * 60 * 60
    assert state.end_time == int(VALID_END.timestamp())
    assert state.metadata_uri == "https://example.test/market"
    assert state.stellar_created is True
    assert result.status == "ready"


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


def test_skips_when_gamma_outcomes_do_not_match_ctf(tmp_path) -> None:
    metadata = FakeMetadata(
        PolymarketMarket(
            condition_id=CID,
            question="Mismatched arity",
            outcomes=("Yes", "No", "Maybe"),
            end_date=VALID_END,
        )
    )
    relay = FakeRelay()
    relay.outcome_count_value = 2
    stellar = FakeStellar()

    result = _keeper(tmp_path, metadata=metadata, relay=relay, stellar=stellar).run_once([CID])[0]

    assert result.status == "skipped"
    assert "Gamma outcomes do not match" in (result.error or "")
    assert stellar.create_calls == []


def test_skips_condition_absent_from_ctf(tmp_path) -> None:
    relay = FakeRelay()
    relay.supported_conditions = set()
    stellar = FakeStellar()
    result = _keeper(tmp_path, relay=relay, stellar=stellar).run_once([CID])[0]
    assert result.status == "skipped"
    assert "2..32 outcome CTF market" in (result.error or "")
    assert stellar.create_calls == []


def test_web3_relay_result_method_is_not_shadowed_by_contract() -> None:
    from pm_indexer.keeper import Web3Relay, bytes32

    class Functions:
        def relayResult(self, condition_id):  # noqa: N802
            return ("relayResult", condition_id)

    class Contract:
        functions = Functions()

    relay = object.__new__(Web3Relay)
    relay.relay_contract = Contract()
    relay.relay_gas_wei = 123
    sent = []

    def fake_send(function, value=0):
        sent.append((function, value))
        return "0xrelay"

    relay._send = fake_send
    assert relay.relay(CID) == "0xrelay"
    assert sent == [(("relayResult", bytes32(CID)), 123)]
