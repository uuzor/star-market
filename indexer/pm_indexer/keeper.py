from __future__ import annotations

import json
import logging
import os
import time
from dataclasses import asdict, dataclass, field
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Protocol

import httpx
from eth_abi import decode as abi_decode
from eth_account import Account
from stellar_sdk import Keypair
from stellar_sdk.contract import ContractClient
from stellar_sdk.xdr.sc_val import SCVal
from web3 import Web3

from .config import Settings
from .soroban import SorobanViewClient, submitted_tx_hash

log = logging.getLogger(__name__)

CTF_SYSTEM = 0

RESULT_RELAYED_TOPIC = "0x" + Web3.keccak(
    text="ResultRelayed(bytes32,uint8,bytes,address)"
).hex()
CONTRACT_CALL_TOPIC = "0x" + Web3.keccak(
    text="ContractCall(address,string,string,bytes32,bytes)"
).hex()

RELAY_ABI = [
    {
        "inputs": [],
        "name": "gateway",
        "outputs": [{"internalType": "address", "name": "", "type": "address"}],
        "stateMutability": "view",
        "type": "function",
    },
    {
        "inputs": [{"internalType": "bytes32", "name": "marketId", "type": "bytes32"}],
        "name": "relayed",
        "outputs": [{"internalType": "bool", "name": "", "type": "bool"}],
        "stateMutability": "view",
        "type": "function",
    },
    {
        "inputs": [{"internalType": "bytes32", "name": "marketId", "type": "bytes32"}],
        "name": "markets",
        "outputs": [
            {"internalType": "enum PolymarketResultRelay.PositionSystem", "name": "system", "type": "uint8"},
            {"internalType": "uint8", "name": "outcomeSlotCount", "type": "uint8"},
            {"internalType": "bool", "name": "registered", "type": "bool"},
        ],
        "stateMutability": "view",
        "type": "function",
    },
    {
        "inputs": [
            {"internalType": "bytes32", "name": "marketId", "type": "bytes32"},
            {"internalType": "enum PolymarketResultRelay.PositionSystem", "name": "system", "type": "uint8"},
            {"internalType": "uint8", "name": "outcomeSlotCount", "type": "uint8"},
        ],
        "name": "registerMarket",
        "outputs": [],
        "stateMutability": "nonpayable",
        "type": "function",
    },
    {
        "inputs": [{"internalType": "bytes32", "name": "marketId", "type": "bytes32"}],
        "name": "relayResult",
        "outputs": [{"internalType": "uint8", "name": "outcome", "type": "uint8"}],
        "stateMutability": "payable",
        "type": "function",
    },
]

CTF_ABI = [
    {
        "inputs": [{"internalType": "bytes32", "name": "conditionId", "type": "bytes32"}],
        "name": "getOutcomeSlotCount",
        "outputs": [{"internalType": "uint256", "name": "", "type": "uint256"}],
        "stateMutability": "view",
        "type": "function",
    },
    {
        "inputs": [{"internalType": "bytes32", "name": "conditionId", "type": "bytes32"}],
        "name": "payoutDenominator",
        "outputs": [{"internalType": "uint256", "name": "", "type": "uint256"}],
        "stateMutability": "view",
        "type": "function",
    },
    {
        "inputs": [
            {"internalType": "bytes32", "name": "conditionId", "type": "bytes32"},
            {"internalType": "uint256", "name": "index", "type": "uint256"},
        ],
        "name": "payoutNumerators",
        "outputs": [{"internalType": "uint256", "name": "", "type": "uint256"}],
        "stateMutability": "view",
        "type": "function",
    },
]


def now_ts() -> int:
    return int(time.time())


def normalize_condition_id(value: str) -> str:
    raw = value.strip().lower()
    if raw.startswith("0x"):
        raw = raw[2:]
    if len(raw) != 64 or any(c not in "0123456789abcdef" for c in raw):
        raise ValueError(f"invalid bytes32 condition id: {value}")
    return "0x" + raw


def bytes32(value: str) -> bytes:
    return bytes.fromhex(normalize_condition_id(value)[2:])


@dataclass(frozen=True)
class RelayMessage:
    condition_id: str
    outcome: int
    payload: bytes
    message_id: str
    source_chain: str
    source_address: str

    @property
    def payload_hash(self) -> bytes:
        return Web3.keccak(self.payload)


PAYLOAD_VERSION = 2
PAYLOAD_LENGTH = 43
VOID_OUTCOME = 255
MAX_KEEPER_ATTEMPTS = 20
RELAY_RETRY_DELAY = 60 * 60


def decode_result_payload(payload: bytes, expected_condition_id: str) -> tuple[str, int, int]:
    """Validate the wire payload before it is trusted by the indexer/keeper."""
    if len(payload) != PAYLOAD_LENGTH or payload[0] != PAYLOAD_VERSION:
        raise ValueError(f"invalid relay payload version/length: {len(payload)}")
    market_id = payload[1:33].hex().lower()
    outcome_count = payload[33]
    outcome = payload[34]
    expected = normalize_condition_id(expected_condition_id)[2:]
    if market_id != expected:
        raise ValueError(f"relay payload market mismatch: {market_id} != {expected}")
    if outcome_count < 2 or outcome_count > 32:
        raise ValueError(f"invalid relay outcome count: {outcome_count}")
    if outcome != VOID_OUTCOME and outcome >= outcome_count:
        raise ValueError(f"invalid relay outcome: {outcome}/{outcome_count}")
    return market_id, outcome_count, outcome


def _hex_value(value: Any) -> str:
    if isinstance(value, bytes):
        return "0x" + value.hex()
    text = str(value)
    return text if text.startswith("0x") else "0x" + text


def decode_relay_message(
    condition_id: str,
    tx_hash: str,
    receipt: Any,
    relay_address: str,
    gateway_address: str,
    source_chain: str,
) -> RelayMessage:
    """Decode the 43-byte payload and Axelar message id from a relay receipt.

    The EVM gateway's message id is ``txHash-logIndex`` of its ``ContractCall``
    log. The payload comes from the relay's ``ResultRelayed`` log.
    """
    cid = normalize_condition_id(condition_id)
    expected_market = cid[2:].lower()
    source_address = relay_address
    relay_address = relay_address.lower()
    gateway_address = gateway_address.lower()
    payload: bytes | None = None
    outcome: int | None = None

    for log in receipt["logs"]:
        if str(log["address"]).lower() != relay_address:
            continue
        topics = [_hex_value(topic).lower() for topic in log.get("topics", [])]
        if not topics or topics[0] != RESULT_RELAYED_TOPIC:
            continue
        if len(topics) < 3 or topics[1][-64:] != expected_market:
            continue
        data = _hex_value(log.get("data", "0x"))
        payload = abi_decode(["bytes"], bytes.fromhex(data[2:]))[0]
        outcome = int(topics[2], 16)

    if payload is None or outcome is None:
        raise ValueError(f"ResultRelayed log not found for {cid} in {tx_hash}")
    _, _, payload_outcome = decode_result_payload(payload, cid)
    if payload_outcome != outcome:
        raise ValueError(
            f"ResultRelayed outcome mismatch: topic={outcome} payload={payload_outcome}"
        )

    gateway_log_index = None
    for log in receipt["logs"]:
        if str(log["address"]).lower() != gateway_address:
            continue
        topics = [_hex_value(topic).lower() for topic in log.get("topics", [])]
        if topics and topics[0] == CONTRACT_CALL_TOPIC:
            gateway_log_index = int(log["logIndex"])

    if gateway_log_index is None:
        raise ValueError(f"Axelar ContractCall log not found in {tx_hash}")

    return RelayMessage(
        condition_id=cid,
        outcome=payload_outcome,
        payload=payload,
        message_id=f"{tx_hash}-{gateway_log_index}",
        source_chain=source_chain,
        source_address=source_address,
    )


def _bool(value: Any) -> bool:
    if isinstance(value, bool):
        return value
    return str(value).strip().lower() in {"1", "true", "yes"}


def _json_list(value: Any) -> list[str]:
    if isinstance(value, list):
        return [str(v) for v in value]
    if isinstance(value, str):
        try:
            parsed = json.loads(value)
        except json.JSONDecodeError as exc:
            raise ValueError(f"invalid JSON list: {value!r}") from exc
        if isinstance(parsed, list):
            return [str(v) for v in parsed]
    raise ValueError(f"expected a JSON list, got {type(value).__name__}")


def _parse_datetime(value: Any) -> datetime:
    if not isinstance(value, str) or not value:
        raise ValueError("metadata has no endDate")
    parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
    if parsed.tzinfo is None:
        parsed = parsed.replace(tzinfo=timezone.utc)
    return parsed.astimezone(timezone.utc)


@dataclass(frozen=True)
class PolymarketMarket:
    condition_id: str
    question: str
    outcomes: tuple[str, ...]
    end_date: datetime
    neg_risk: bool = False
    active: bool = True
    closed: bool = False
    version: str = "unknown"
    slug: str = ""
    source_url: str = ""
    description: str = ""
    category: str = ""
    tags: tuple[str, ...] = ()
    image_url: str = ""
    icon_url: str = ""
    resolution_source: str = ""

    @property
    def stellar_market_id(self) -> str:
        return normalize_condition_id(self.condition_id)[2:]

    @classmethod
    def from_gamma(cls, row: dict[str, Any]) -> "PolymarketMarket":
        events = row.get("events") or []
        event_slug = ""
        if isinstance(events, list) and events and isinstance(events[0], dict):
            event_slug = str(events[0].get("slug") or "")
        slug = str(row.get("slug") or event_slug)
        tags = row.get("tags") or []
        tag_values = tuple(
            str(tag.get("label") or tag.get("slug"))
            for tag in tags
            if isinstance(tag, dict) and (tag.get("label") or tag.get("slug"))
        )
        return cls(
            condition_id=normalize_condition_id(str(row["conditionId"])),
            question=str(row.get("question") or ""),
            outcomes=tuple(_json_list(row.get("outcomes", []))),
            end_date=_parse_datetime(row.get("endDate")),
            neg_risk=_bool(row.get("negRisk", False)),
            active=_bool(row.get("active", True)),
            closed=_bool(row.get("closed", False)),
            version=str(row.get("version") or "unknown").strip().lower(),
            slug=slug,
            source_url=(
                f"https://polymarket.com/market/{slug}"
                if slug
                else f"https://polymarket.com/market/{normalize_condition_id(str(row['conditionId']))}"
            ),
            description=str(row.get("description") or ""),
            category=str(row.get("category") or ""),
            tags=tag_values,
            image_url=str(row.get("image") or ""),
            icon_url=str(row.get("icon") or ""),
            resolution_source=str(row.get("resolutionSource") or ""),
        )


class MetadataSource(Protocol):
    def fetch(self, condition_id: str) -> PolymarketMarket: ...


class GammaMetadataSource:
    def __init__(
        self,
        base_url: str = "https://gamma-api.polymarket.com",
        client: httpx.Client | None = None,
        timeout: float = 20.0,
    ) -> None:
        self.base_url = base_url.rstrip("/")
        self.client = client
        self.timeout = timeout

    def fetch(self, condition_id: str) -> PolymarketMarket:
        cid = normalize_condition_id(condition_id)
        params = {"condition_ids": cid, "limit": 1}
        if self.client is not None:
            response = self.client.get(
                f"{self.base_url}/markets", params=params, timeout=self.timeout
            )
        else:
            with httpx.Client(timeout=self.timeout) as client:
                response = client.get(f"{self.base_url}/markets", params=params)
        response.raise_for_status()
        rows = response.json()
        if not isinstance(rows, list):
            raise ValueError("Gamma response is not a list")
        row = next(
            (
                item
                for item in rows
                if normalize_condition_id(str(item.get("conditionId", ""))) == cid
            ),
            None,
        )
        if row is None:
            raise LookupError(f"Polymarket market not found: {cid}")
        return PolymarketMarket.from_gamma(row)


class RelayService(Protocol):
    def outcome_count(self, condition_id: str) -> int: ...

    def registered(self, condition_id: str) -> bool: ...

    def relayed(self, condition_id: str) -> bool: ...

    def register(self, condition_id: str) -> str: ...

    def relay(self, condition_id: str) -> str: ...

    def message(self, condition_id: str, tx_hash: str | None = None) -> RelayMessage: ...


class ConditionalTokensReader(Protocol):
    def outcome(self, condition_id: str) -> int | None: ...


class StellarMarketService(Protocol):
    def exists(self, condition_id: str) -> bool: ...

    def market(self, condition_id: str) -> dict[str, Any] | None: ...

    def create(
        self,
        condition_id: str,
        outcome_count: int,
        close_at: int,
        end_time: int,
        refund_after: int,
        metadata_hash: bytes = b"",
        metadata_uri: str = "",
    ) -> str: ...

    def close_early(self, condition_id: str) -> str: ...

    def execute(
        self,
        source_chain: str,
        message_id: str,
        source_address: str,
        payload: bytes,
    ) -> str: ...


class GatewayService(Protocol):
    def approved(self, message: RelayMessage) -> bool: ...

    def executed(self, message: RelayMessage) -> bool: ...


class AlertSink(Protocol):
    def send(self, event: str, payload: dict[str, Any]) -> None: ...


@dataclass
class KeeperMarket:
    condition_id: str
    question: str = ""
    stellar_market_id: str = ""
    close_at: int = 0
    end_time: int = 0
    refund_after: int = 0
    outcome_count: int = 2
    metadata_hash: str = ""
    metadata_uri: str = ""
    resolved: bool = False
    winning_outcome: int = VOID_OUTCOME
    stellar_created: bool = False
    relay_registered: bool = False
    relayed: bool = False
    relayed_at: int = 0
    relay_tx: str = ""
    relay_message_id: str = ""
    relay_source_chain: str = ""
    relay_source_address: str = ""
    relay_payload: str = ""
    relay_outcome: int = 0
    execution_tx: str = ""
    executed: bool = False
    testnet_only: bool = False
    attempts: int = 0
    next_attempt_at: int = 0
    last_error: str | None = None
    quarantined: bool = False
    updated_at: int = field(default_factory=now_ts)


class KeeperStore:
    """Small audit/retry store. On-chain checks remain the source of truth."""

    def __init__(self, path: str | Path) -> None:
        self.path = Path(path)
        self._markets: dict[str, KeeperMarket] = {}
        self._load()

    def _load(self) -> None:
        if not self.path.exists():
            return
        try:
            payload = json.loads(self.path.read_text())
        except (OSError, json.JSONDecodeError) as exc:
            log.warning("keeper state unreadable: %s", exc)
            return
        for raw in payload.get("markets", {}).values():
            try:
                state = KeeperMarket(**raw)
            except TypeError:
                continue
            self._markets[state.condition_id] = state

    def get(self, condition_id: str) -> KeeperMarket | None:
        return self._markets.get(normalize_condition_id(condition_id))

    def put(self, state: KeeperMarket) -> None:
        self._markets[normalize_condition_id(state.condition_id)] = state
        state.updated_at = now_ts()
        self.path.parent.mkdir(parents=True, exist_ok=True)
        tmp = self.path.with_suffix(self.path.suffix + ".tmp")
        tmp.write_text(
            json.dumps(
                {"markets": {k: asdict(v) for k, v in self._markets.items()}},
                indent=2,
                sort_keys=True,
            )
        )
        os.replace(tmp, self.path)


class WebhookAlertSink:
    def __init__(self, url: str | None, client: httpx.Client | None = None) -> None:
        self.url = url
        self.client = client

    def send(self, event: str, payload: dict[str, Any]) -> None:
        body = {"event": event, "source": "star-market-keeper", **payload}
        if not self.url:
            log.info("keeper alert %s: %s", event, body)
            return
        try:
            if self.client is not None:
                response = self.client.post(self.url, json=body, timeout=10)
            else:
                with httpx.Client(timeout=10) as client:
                    response = client.post(self.url, json=body)
            response.raise_for_status()
        except Exception as exc:
            log.error("keeper alert delivery failed: %s", exc)


@dataclass(frozen=True)
class KeeperResult:
    condition_id: str
    status: str
    close_at: int | None = None
    refund_after: int | None = None
    stellar_tx: str | None = None
    relay_tx: str | None = None
    message_id: str | None = None
    execution_tx: str | None = None
    error: str | None = None
    testnet_only: bool = False


class KeeperSkip(RuntimeError):
    pass


class Keeper:
    def __init__(
        self,
        metadata: MetadataSource,
        relay: RelayService,
        ctf: ConditionalTokensReader,
        stellar: StellarMarketService,
        alerts: AlertSink,
        store: KeeperStore,
        gateway: GatewayService | None = None,
        close_buffer: int = 3600,
        refund_grace: int = 7 * 24 * 60 * 60,
        min_close_delay: int = 24 * 60 * 60,
        max_close_delay: int = 330 * 24 * 60 * 60,
        dry_run: bool = False,
        testnet_mirror: bool = False,
        clock=now_ts,
    ) -> None:
        self.metadata = metadata
        self.relay = relay
        self.ctf = ctf
        self.stellar = stellar
        self.alerts = alerts
        self.store = store
        self.gateway = gateway
        self.close_buffer = close_buffer
        # The Stellar contract rejects anything shorter than its seven-day
        # resolution/refund boundary.
        if refund_grace != 7 * 24 * 60 * 60:
            raise ValueError("refund_grace must be exactly 7 days")
        self.refund_grace = refund_grace
        self.min_close_delay = min_close_delay
        self.max_close_delay = max_close_delay
        self.dry_run = dry_run
        self.testnet_mirror = testnet_mirror
        self.clock = clock

    def run_once(self, condition_ids: list[str]) -> list[KeeperResult]:
        results: list[KeeperResult] = []
        seen: set[str] = set()
        for raw in condition_ids:
            try:
                cid = normalize_condition_id(raw)
            except ValueError as exc:
                results.append(KeeperResult(raw, "error", error=str(exc)))
                continue
            if cid in seen:
                continue
            seen.add(cid)
            state = self.store.get(cid)
            now = self.clock()
            if state is not None and state.quarantined:
                results.append(
                    KeeperResult(
                        cid,
                        "quarantined",
                        close_at=state.close_at or None,
                        refund_after=state.refund_after or None,
                        error=state.last_error,
                    )
                )
                continue
            if state is not None and state.next_attempt_at > now:
                results.append(
                    KeeperResult(
                        cid,
                        "retry_wait",
                        close_at=state.close_at or None,
                        refund_after=state.refund_after or None,
                        error=state.last_error,
                    )
                )
                continue
            try:
                results.append(self._process(cid))
            except KeeperSkip as exc:
                results.append(KeeperResult(cid, "skipped", error=str(exc)))
            except Exception as exc:
                results.append(self._fail(cid, exc))
        return results

    def _process(self, cid: str) -> KeeperResult:
        state = self.store.get(cid)
        now = self.clock()

        # The on-chain market is authoritative. Recover from it before asking
        # Gamma, so a lost JSON file or an unavailable metadata API cannot block
        # an already-created market's settlement.
        if state is None or state.close_at == 0:
            onchain = self.stellar.market(cid)
            if onchain is not None:
                state = self._state_from_onchain(cid, onchain)
                self.store.put(state)

        if state is None or state.close_at == 0:
            market = self.metadata.fetch(cid)
            if market.version.startswith("v2"):
                raise KeeperSkip(
                    "Polymarket V2/PositionManager markets are not supported"
                )
            counter = getattr(self.relay, "outcome_count", None)
            if counter is not None:
                outcome_count = int(counter(cid))
            elif self.relay.supported(cid):
                outcome_count = len(market.outcomes)
            else:
                outcome_count = 0
            testnet_only = False
            if outcome_count < 2 or outcome_count > 32:
                if self.testnet_mirror and 2 <= len(market.outcomes) <= 32:
                    outcome_count = len(market.outcomes)
                    testnet_only = True
                else:
                    raise KeeperSkip(
                        "Condition is not a 2..32 outcome CTF market: "
                        f"slots={outcome_count}"
                    )
            if outcome_count != len(market.outcomes):
                raise KeeperSkip(
                    "Gamma outcomes do not match CTF outcome slots: "
                    f"{len(market.outcomes)} != {outcome_count}"
                )
            if market.version == "unknown" and int(cid[-2:], 16) == 0:
                raise KeeperSkip(
                    "cannot distinguish a V2 market from a low-byte-zero CTF market"
                )
            if market.neg_risk:
                raise KeeperSkip("neg-risk markets are not supported")
            # Gamma marks resolved markets inactive/closed. That must not block
            # settlement of a market the curator already created.
            if not market.active or market.closed:
                raise KeeperSkip("Polymarket market is not active")
            end_time = int(market.end_date.timestamp())
            close_buffer = max(self.close_buffer, 24 * 60 * 60)
            close_at = end_time - close_buffer
            if end_time < now + 72 * 60 * 60:
                raise KeeperSkip(
                    f"end time too soon: {end_time} < {now + 72 * 60 * 60}"
                )
            if close_at < now + self.min_close_delay:
                raise KeeperSkip(
                    f"close time too soon: {close_at} < {now + self.min_close_delay}"
                )
            if close_at > now + self.max_close_delay:
                raise KeeperSkip(
                    f"close time too far: {close_at} > {now + self.max_close_delay}"
                )
            if end_time > now + self.max_close_delay:
                raise KeeperSkip(
                    f"end time too far: {end_time} > {now + self.max_close_delay}"
                )
            state = KeeperMarket(
                condition_id=cid,
                question=market.question,
                stellar_market_id=market.stellar_market_id,
                close_at=close_at,
                end_time=end_time,
                refund_after=end_time + self.refund_grace,
                outcome_count=outcome_count,
                metadata_hash=_metadata_hash(market),
                metadata_uri=getattr(market, "source_url", "") or "",
                testnet_only=testnet_only,
            )
            self.store.put(state)
        else:
            state = self._reconcile(cid, state)

        if state.resolved:
            return KeeperResult(
                cid,
                "executed" if state.executed else "resolved",
                close_at=state.close_at,
                refund_after=state.refund_after,
                execution_tx=state.execution_tx or None,
            )

        if self.dry_run:
            return KeeperResult(
                cid,
                "planned",
                close_at=state.close_at,
                refund_after=state.refund_after,
            )

        if state.testnet_only:
            stellar_tx = None
            if not state.stellar_created:
                if self.stellar.exists(cid):
                    state.stellar_created = True
                else:
                    stellar_tx = self.stellar.create(
                        cid,
                        state.outcome_count,
                        state.close_at,
                        state.end_time,
                        state.refund_after,
                        bytes.fromhex(state.metadata_hash) if state.metadata_hash else b"",
                        state.metadata_uri,
                    )
                    state.stellar_created = True
                self.store.put(state)
            return KeeperResult(
                cid,
                "created",
                close_at=state.close_at,
                refund_after=state.refund_after,
                stellar_tx=stellar_tx,
                error="Testnet mirror: no Polygon result relay; refund path only",
                testnet_only=True,
            )

        stellar_tx = None
        relay_tx = None

        if not (state.stellar_created and state.relay_registered):
            if not self.relay.supported(cid):
                raise KeeperSkip("Condition is not a 2..32 outcome CTF market on Polygon")

        if not state.stellar_created:
            exists = self.stellar.exists(cid)
            if exists:
                state.stellar_created = True
            else:
                try:
                    stellar_tx = self.stellar.create(
                        cid,
                        state.outcome_count,
                        state.close_at,
                        state.end_time,
                        state.refund_after,
                        bytes.fromhex(state.metadata_hash) if state.metadata_hash else b"",
                        state.metadata_uri,
                    )
                except Exception:
                    # Soroban RPC reads can lag a just-submitted create. If the
                    # market is now present, treat the transaction as landed
                    # instead of retrying and hitting "already exists".
                    if not self.stellar.exists(cid):
                        raise
                    log.warning("create_market landed before an RPC error for %s", cid)
                state.stellar_created = True

        if not state.relay_registered:
            if self.relay.registered(cid):
                state.relay_registered = True
            else:
                relay_tx = self.relay.register(cid)
                state.relay_registered = True

        # Persist setup before waiting on the oracle. Otherwise a restart
        # recomputes close_at from a later clock and may reject the market.
        if stellar_tx or relay_tx:
            self.store.put(state)

        relayed_now = False
        if not state.relayed:
            if self.relay.relayed(cid):
                state.relayed = True
                state.relayed_at = now
            else:
                outcome = self.ctf.outcome(cid)
                if outcome is not None:
                    if now < (state.end_time or state.close_at):
                        close_tx = None
                        if now < state.close_at:
                            close_tx = self.stellar.close_early(cid)
                            state.close_at = now
                            self.store.put(state)
                            self.alerts.send(
                                "market_closed_early",
                                {
                                    "condition_id": cid,
                                    "stellar_market_id": state.stellar_market_id,
                                    "tx": close_tx,
                                },
                            )
                        return KeeperResult(
                            cid,
                            "closed_early" if close_tx else "result_pending",
                            close_at=state.close_at,
                            refund_after=state.refund_after,
                            stellar_tx=close_tx,
                            error=(
                                "CTF result is available; betting closed early"
                                if close_tx
                                else "CTF result is available; betting is already closed"
                            ),
                        )
                    if now >= state.refund_after:
                        raise KeeperSkip(
                            "refund window is open; late result is not accepted"
                        )
                    relay_tx = self.relay.relay(cid)
                    state.relayed = True
                    state.relayed_at = now
                    state.relay_tx = relay_tx
                    self.store.put(state)
                    relayed_now = True
                    if self.gateway is not None:
                        self._remember_message(
                            state, self.relay.message(cid, relay_tx)
                        )

        if relayed_now:
            self.alerts.send(
                "market_relayed",
                {
                    "condition_id": cid,
                    "stellar_market_id": state.stellar_market_id,
                    "tx": relay_tx,
                },
            )

        if self.gateway is not None and state.relayed:
            return self._settle(cid, state, now)

        state.attempts = 0
        state.next_attempt_at = 0
        state.last_error = None
        state.quarantined = False
        self.store.put(state)

        status = "relayed" if relayed_now else "ready"
        if stellar_tx:
            status = "created"
        if relay_tx and relayed_now:
            status = "relayed"
        return KeeperResult(
            cid,
            status,
            close_at=state.close_at,
            refund_after=state.refund_after,
            stellar_tx=stellar_tx,
            relay_tx=relay_tx,
        )

    @staticmethod
    def _onchain_int(row: dict[str, Any], key: str, default: int) -> int:
        value = row.get(key)
        if value is None:
            return default
        try:
            return int(value)
        except (TypeError, ValueError):
            return default

    def _state_from_onchain(self, cid: str, onchain: dict[str, Any]) -> KeeperMarket:
        metadata_hash = str(onchain.get("metadata_hash") or "")
        if metadata_hash.startswith("0x"):
            metadata_hash = metadata_hash[2:]
        return KeeperMarket(
            condition_id=cid,
            stellar_market_id=cid[2:],
            close_at=self._onchain_int(onchain, "close_at", 0),
            end_time=self._onchain_int(onchain, "end_time", 0),
            refund_after=self._onchain_int(onchain, "refund_after", 0),
            outcome_count=self._onchain_int(onchain, "outcome_count", 2),
            metadata_hash=metadata_hash,
            metadata_uri=str(onchain.get("metadata_uri") or ""),
            resolved=bool(onchain.get("resolved", False)),
            winning_outcome=self._onchain_int(
                onchain, "winning_outcome", VOID_OUTCOME
            ),
            stellar_created=True,
        )

    def _reconcile(self, cid: str, state: KeeperMarket) -> KeeperMarket:
        onchain = self.stellar.market(cid)
        if onchain is None:
            state.stellar_created = False
            return state
        recovered = self._state_from_onchain(cid, onchain)
        state.close_at = recovered.close_at
        state.end_time = recovered.end_time
        state.refund_after = recovered.refund_after
        state.outcome_count = recovered.outcome_count
        state.metadata_hash = recovered.metadata_hash
        state.metadata_uri = recovered.metadata_uri
        state.resolved = recovered.resolved
        state.winning_outcome = recovered.winning_outcome
        state.stellar_created = True
        return state

    @staticmethod
    def _remember_message(state: KeeperMarket, message: RelayMessage) -> None:
        state.relay_message_id = message.message_id
        state.relay_source_chain = message.source_chain
        state.relay_source_address = message.source_address
        state.relay_payload = message.payload.hex()
        state.relay_outcome = message.outcome

    def _message_for(self, cid: str, state: KeeperMarket) -> RelayMessage:
        if (
            state.relay_message_id
            and state.relay_source_chain
            and state.relay_source_address
            and state.relay_payload
        ):
            return RelayMessage(
                condition_id=cid,
                outcome=state.relay_outcome,
                payload=bytes.fromhex(state.relay_payload),
                message_id=state.relay_message_id,
                source_chain=state.relay_source_chain,
                source_address=state.relay_source_address,
            )
        message = self.relay.message(cid, state.relay_tx or None)
        if not state.relay_tx:
            state.relay_tx = message.message_id.rsplit("-", 1)[0]
        self._remember_message(state, message)
        self.store.put(state)
        return message

    def _settle(self, cid: str, state: KeeperMarket, now: int) -> KeeperResult:
        if state.executed:
            return KeeperResult(
                cid,
                "executed",
                close_at=state.close_at,
                refund_after=state.refund_after,
                message_id=state.relay_message_id,
                execution_tx=state.execution_tx,
            )

        if self.gateway is None:
            raise KeeperSkip("Axelar gateway is not configured")

        if state.relayed_at == 0:
            state.relayed_at = now
            self.store.put(state)

        message = self._message_for(cid, state)
        if self.gateway.executed(message):
            state.executed = True
            self.store.put(state)
            return KeeperResult(
                cid,
                "executed",
                close_at=state.close_at,
                refund_after=state.refund_after,
                message_id=state.relay_message_id,
                execution_tx=state.execution_tx,
            )

        state.attempts = 0
        state.next_attempt_at = 0
        state.last_error = None
        state.quarantined = False

        if state.refund_after and now >= state.refund_after:
            raise KeeperSkip(
                "refund window is open; approved result was not executed"
            )

        if not self.gateway.approved(message):
            if (
                state.relayed_at
                and now >= state.relayed_at + RELAY_RETRY_DELAY
                and (not state.refund_after or now < state.refund_after)
            ):
                retry_tx = self.relay.relay(cid)
                state.relay_tx = retry_tx
                state.relayed_at = now
                state.relay_message_id = ""
                state.relay_source_chain = ""
                state.relay_source_address = ""
                state.relay_payload = ""
                state.relay_outcome = VOID_OUTCOME
                self.store.put(state)
                self._remember_message(state, self.relay.message(cid, retry_tx))
                self.store.put(state)
                self.alerts.send(
                    "market_relay_retried",
                    {
                        "condition_id": cid,
                        "stellar_market_id": state.stellar_market_id,
                        "tx": retry_tx,
                    },
                )
                return KeeperResult(
                    cid,
                    "relay_retried",
                    close_at=state.close_at,
                    refund_after=state.refund_after,
                    relay_tx=retry_tx,
                    message_id=state.relay_message_id,
                    error="previous Axelar delivery was not approved; resent",
                )
            self.store.put(state)
            return KeeperResult(
                cid,
                "approval_pending",
                close_at=state.close_at,
                refund_after=state.refund_after,
                message_id=state.relay_message_id,
                error="waiting for Axelar gateway approval",
            )

        if now < state.end_time:
            self.store.put(state)
            return KeeperResult(
                cid,
                "execution_pending",
                close_at=state.close_at,
                refund_after=state.refund_after,
                message_id=state.relay_message_id,
                error="approved; waiting for Stellar end_time",
            )

        execution_tx = self.stellar.execute(
            message.source_chain,
            message.message_id,
            message.source_address,
            message.payload,
        )
        state.executed = True
        state.execution_tx = execution_tx
        self.store.put(state)
        self.alerts.send(
            "market_executed",
            {
                "condition_id": cid,
                "stellar_market_id": state.stellar_market_id,
                "message_id": message.message_id,
                "tx": execution_tx,
            },
        )
        return KeeperResult(
            cid,
            "executed",
            close_at=state.close_at,
            refund_after=state.refund_after,
            message_id=state.relay_message_id,
            execution_tx=execution_tx,
        )

    def _fail(self, cid: str, exc: Exception) -> KeeperResult:
        state = self.store.get(cid)
        if state is None:
            state = KeeperMarket(condition_id=cid, stellar_market_id=cid[2:])
        state.attempts += 1
        state.last_error = f"{type(exc).__name__}: {exc}"
        if state.attempts >= MAX_KEEPER_ATTEMPTS:
            state.quarantined = True
            state.next_attempt_at = 0
            self.store.put(state)
            self.alerts.send(
                "keeper_quarantined",
                {
                    "condition_id": cid,
                    "attempts": state.attempts,
                    "error": state.last_error,
                },
            )
            return KeeperResult(
                cid,
                "quarantined",
                close_at=state.close_at or None,
                refund_after=state.refund_after or None,
                error=state.last_error,
            )
        delay = min(300, 2 ** min(state.attempts, 8))
        state.next_attempt_at = self.clock() + delay
        self.store.put(state)
        self.alerts.send(
            "keeper_error",
            {
                "condition_id": cid,
                "attempts": state.attempts,
                "error": state.last_error,
                "retry_in_seconds": delay,
            },
        )
        log.exception("keeper error for %s: %s", cid, state.last_error)
        return KeeperResult(
            cid,
            "error",
            close_at=state.close_at or None,
            refund_after=state.refund_after or None,
            error=state.last_error,
        )


class Web3Relay:
    """Thin Web3 adapter for the Polygon relay and its CTF reads."""

    def __init__(
        self,
        rpc_url: str,
        relay_address: str,
        ctf_address: str,
        private_key: str,
        relay_gas_wei: int = 10_000_000_000_000_000,
        receipt_timeout: int = 180,
        source_chain: str = "polygon-sepolia",
        relay_start_block: int = 0,
        relay_log_range: int = 5_000,
    ) -> None:
        self.w3 = Web3(Web3.HTTPProvider(rpc_url, request_kwargs={"timeout": 30}))
        self.account = Account.from_key(private_key)
        self.relay_contract = self.w3.eth.contract(
            address=Web3.to_checksum_address(relay_address), abi=RELAY_ABI
        )
        self.ctf = self.w3.eth.contract(
            address=Web3.to_checksum_address(ctf_address), abi=CTF_ABI
        )
        self.relay_gas_wei = relay_gas_wei
        self.receipt_timeout = receipt_timeout
        self.source_chain = source_chain
        self.relay_start_block = relay_start_block
        self.relay_log_range = max(1, relay_log_range)
        self._gateway_address: str | None = None

    @property
    def gateway_address(self) -> str:
        if self._gateway_address is None:
            self._gateway_address = str(self.relay_contract.functions.gateway().call())
        return self._gateway_address

    def registered(self, condition_id: str) -> bool:
        return bool(self.relay_contract.functions.markets(bytes32(condition_id)).call()[2])

    def outcome_count(self, condition_id: str) -> int:
        return int(self.ctf.functions.getOutcomeSlotCount(bytes32(condition_id)).call())

    def supported(self, condition_id: str) -> bool:
        return 2 <= self.outcome_count(condition_id) <= 32

    def relayed(self, condition_id: str) -> bool:
        return bool(self.relay_contract.functions.relayed(bytes32(condition_id)).call())

    def register(self, condition_id: str) -> str:
        slots = self.outcome_count(condition_id)
        return self._send(
            self.relay_contract.functions.registerMarket(bytes32(condition_id), CTF_SYSTEM, slots)
        )

    def relay(self, condition_id: str) -> str:
        return self._send(
            self.relay_contract.functions.relayResult(bytes32(condition_id)),
            value=self.relay_gas_wei,
        )

    def message(self, condition_id: str, tx_hash: str | None = None) -> RelayMessage:
        if tx_hash is None:
            latest = int(self.w3.eth.block_number)
            start = max(self.relay_start_block, latest - self.relay_log_range + 1)
            logs = self.w3.eth.get_logs(
                {
                    "fromBlock": start,
                    "toBlock": latest,
                    "address": self.relay_contract.address,
                    "topics": [
                        RESULT_RELAYED_TOPIC,
                        "0x" + normalize_condition_id(condition_id)[2:],
                    ],
                }
            )
            if not logs:
                raise LookupError(
                    f"no ResultRelayed log for {condition_id} in "
                    f"blocks {start}..{latest}"
                )
            tx_hash = _hex_value(logs[-1]["transactionHash"])
        receipt = self.w3.eth.get_transaction_receipt(tx_hash)
        return decode_relay_message(
            condition_id,
            tx_hash,
            receipt,
            self.relay_contract.address,
            self.gateway_address,
            self.source_chain,
        )

    def _send(self, function, value: int = 0) -> str:
        tx = function.build_transaction(
            {
                "from": self.account.address,
                "nonce": self.w3.eth.get_transaction_count(self.account.address),
                "chainId": self.w3.eth.chain_id,
                "gas": function.estimate_gas({"from": self.account.address, "value": value}),
                "gasPrice": self.w3.eth.gas_price,
                "value": value,
            }
        )
        signed = self.account.sign_transaction(tx)
        raw = getattr(signed, "raw_transaction", getattr(signed, "rawTransaction", None))
        if raw is None:
            raise RuntimeError("signed transaction has no raw payload")
        tx_hash = self.w3.eth.send_raw_transaction(raw)
        receipt = self.w3.eth.wait_for_transaction_receipt(
            tx_hash, timeout=self.receipt_timeout
        )
        status = receipt.get("status") if isinstance(receipt, dict) else receipt.status
        if status != 1:
            raise RuntimeError(f"transaction reverted: {tx_hash.hex()}")
        return "0x" + tx_hash.hex()

    def outcome(self, condition_id: str) -> int | None:
        cid = bytes32(condition_id)
        denominator = self.ctf.functions.payoutDenominator(cid).call()
        if denominator == 0:
            return None
        count = int(self.ctf.functions.getOutcomeSlotCount(cid).call())
        numerators = [
            self.ctf.functions.payoutNumerators(cid, index).call()
            for index in range(count)
        ]
        winners = [index for index, n in enumerate(numerators) if n == denominator]
        if not winners and all(n == numerators[0] for n in numerators):
            if numerators[0] == 0 or numerators[0] * count != denominator:
                raise ValueError(
                    f"ambiguous payout for {condition_id}: "
                    f"numerators={numerators} denominator={denominator}"
                )
            return VOID_OUTCOME
        if len(winners) == 1 and all(
            n == 0 for index, n in enumerate(numerators) if index != winners[0]
        ):
            return winners[0]
        raise ValueError(
            f"ambiguous payout for {condition_id}: "
            f"numerators={numerators} denominator={denominator}"
        )


class StellarCurator:
    def __init__(
        self,
        contract_id: str,
        rpc_url: str,
        network_passphrase: str,
        secret: str,
        view: SorobanViewClient | None = None,
        client: ContractClient | None = None,
    ) -> None:
        self.keypair = Keypair.from_secret(secret)
        self.view = view or SorobanViewClient(
            contract_id, rpc_url, network_passphrase
        )
        self.client = client or ContractClient(
            contract_id, rpc_url, network_passphrase
        )

    def exists(self, condition_id: str) -> bool:
        return self.market(condition_id) is not None

    def market(self, condition_id: str) -> dict[str, Any] | None:
        return self.view.market(normalize_condition_id(condition_id)[2:])

    def close_early(self, condition_id: str) -> str:
        params = [
            SCVal.from_json_dict({"address": self.keypair.public_key}),
            SCVal.from_json_dict(
                {"bytes": normalize_condition_id(condition_id)[2:]}
            ),
        ]
        assembled = self.client.invoke(
            "close_betting_early",
            params,
            source=self.keypair.public_key,
            signer=self.keypair,
        )
        result = assembled.sign_and_submit()
        return submitted_tx_hash(assembled, result)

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
        params = [
            SCVal.from_json_dict(
                {"bytes": normalize_condition_id(condition_id)[2:]}
            ),
            SCVal.from_json_dict({"u32": int(outcome_count)}),
            SCVal.from_json_dict({"u64": int(close_at)}),
            SCVal.from_json_dict({"u64": int(end_time)}),
            SCVal.from_json_dict({"u64": int(refund_after)}),
            SCVal.from_json_dict(
                {"bytes": metadata_hash.hex() if metadata_hash else "00" * 32}
            ),
            SCVal.from_json_dict({"string": metadata_uri}),
        ]
        assembled = self.client.invoke(
            "create_market",
            params,
            source=self.keypair.public_key,
            signer=self.keypair,
        )
        result = assembled.sign_and_submit()
        return submitted_tx_hash(assembled, result)

    def execute(
        self,
        source_chain: str,
        message_id: str,
        source_address: str,
        payload: bytes,
    ) -> str:
        params = [
            SCVal.from_json_dict({"string": source_chain}),
            SCVal.from_json_dict({"string": message_id}),
            SCVal.from_json_dict({"string": source_address}),
            SCVal.from_json_dict({"bytes": payload.hex()}),
        ]
        assembled = self.client.invoke(
            "execute",
            params,
            source=self.keypair.public_key,
            signer=self.keypair,
        )
        result = assembled.sign_and_submit()
        return submitted_tx_hash(assembled, result)


class AxelarGateway:
    """Reads Axelar GMP approval state from the Stellar gateway."""

    def __init__(
        self,
        gateway_id: str,
        rpc_url: str,
        network_passphrase: str,
        destination_contract_id: str,
        view: SorobanViewClient | None = None,
    ) -> None:
        self.destination_contract_id = destination_contract_id
        self.view = view or SorobanViewClient(
            gateway_id, rpc_url, network_passphrase
        )

    def approved(self, message: RelayMessage) -> bool:
        params = [
            SCVal.from_json_dict({"string": message.source_chain}),
            SCVal.from_json_dict({"string": message.message_id}),
            SCVal.from_json_dict({"string": message.source_address}),
            SCVal.from_json_dict({"address": self.destination_contract_id}),
            SCVal.from_json_dict({"bytes": message.payload_hash.hex()}),
        ]
        return bool(self.view.query("is_message_approved", params))

    def executed(self, message: RelayMessage) -> bool:
        params = [
            SCVal.from_json_dict({"string": message.source_chain}),
            SCVal.from_json_dict({"string": message.message_id}),
        ]
        return bool(self.view.query("is_message_executed", params))


def _metadata_hash(market: PolymarketMarket) -> str:
    import hashlib

    payload = {
        "version": 1,
        "condition_id": market.condition_id,
        "question": market.question,
        "outcomes": list(market.outcomes),
        "end_time": int(market.end_date.timestamp()),
    }
    return hashlib.sha256(
        json.dumps(payload, sort_keys=True, separators=(",", ":")).encode()
    ).hexdigest()


def build_keeper(settings: Settings, dry_run: bool = False) -> Keeper:
    settings.require_keeper_config()
    relay = Web3Relay(
        settings.polygon_rpc_url,
        settings.relay_address,
        settings.ctf_address,
        settings.keeper_evm_private_key or "",
        settings.keeper_relay_gas_wei,
        source_chain=settings.axelar_source_chain,
        relay_start_block=settings.relay_start_block,
        relay_log_range=settings.relay_log_range,
    )
    stellar = StellarCurator(
        settings.clob_contract_id,
        settings.soroban_rpc_url,
        settings.stellar_network_passphrase,
        settings.keeper_stellar_secret or "",
    )
    gateway = AxelarGateway(
        settings.axelar_gateway_id,
        settings.soroban_rpc_url,
        settings.stellar_network_passphrase,
        settings.clob_contract_id,
    )
    return Keeper(
        metadata=GammaMetadataSource(settings.gamma_api_url),
        relay=relay,
        ctf=relay,
        stellar=stellar,
        alerts=WebhookAlertSink(settings.keeper_alert_webhook),
        store=KeeperStore(settings.keeper_state_path),
        gateway=gateway,
        close_buffer=settings.keeper_close_buffer,
        refund_grace=settings.keeper_refund_grace,
        min_close_delay=settings.keeper_min_close_delay,
        dry_run=dry_run,
        testnet_mirror=settings.testnet_mirror,
    )
