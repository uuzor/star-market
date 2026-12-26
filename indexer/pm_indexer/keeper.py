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
from eth_account import Account
from stellar_sdk import Keypair
from stellar_sdk.contract import ContractClient
from stellar_sdk.xdr.sc_val import SCVal
from web3 import Web3

from .config import Settings
from .soroban import SorobanViewClient, submitted_tx_hash

log = logging.getLogger(__name__)

CTF_SYSTEM = 0
VOID_OUTCOME = 255

RELAY_ABI = [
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
    def registered(self, condition_id: str) -> bool: ...

    def relayed(self, condition_id: str) -> bool: ...

    def register(self, condition_id: str) -> str: ...

    def relay(self, condition_id: str) -> str: ...


class ConditionalTokensReader(Protocol):
    def outcome(self, condition_id: str) -> int | None: ...


class StellarMarketService(Protocol):
    def exists(self, condition_id: str) -> bool: ...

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
    stellar_created: bool = False
    relay_registered: bool = False
    relayed: bool = False
    attempts: int = 0
    next_attempt_at: int = 0
    last_error: str | None = None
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
    error: str | None = None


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
        close_buffer: int = 3600,
        refund_grace: int = 7 * 24 * 60 * 60,
        min_close_delay: int = 24 * 60 * 60,
        max_close_delay: int = 365 * 24 * 60 * 60,
        dry_run: bool = False,
        clock=now_ts,
    ) -> None:
        self.metadata = metadata
        self.relay = relay
        self.ctf = ctf
        self.stellar = stellar
        self.alerts = alerts
        self.store = store
        self.close_buffer = close_buffer
        self.refund_grace = refund_grace
        self.min_close_delay = min_close_delay
        self.max_close_delay = max_close_delay
        self.dry_run = dry_run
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
        market = self.metadata.fetch(cid)
        state = self.store.get(cid)
        now = self.clock()
        if state is None or state.close_at == 0:
            outcome_count = len(market.outcomes)
            if outcome_count < 2 or outcome_count > 32:
                raise KeeperSkip(
                    f"CTF market must have 2..32 outcomes: {market.outcomes}"
                )
            if market.version.startswith("v2"):
                raise KeeperSkip(
                    "Polymarket V2/PositionManager markets are not supported"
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
            )
        else:
            state.question = market.question or state.question

        if self.dry_run:
            return KeeperResult(
                cid,
                "planned",
                close_at=state.close_at,
                refund_after=state.refund_after,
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
            else:
                outcome = self.ctf.outcome(cid)
                if outcome is not None:
                    if now < (state.end_time or state.close_at):
                        raise KeeperSkip(
                            "CTF result is available before the Stellar end time"
                        )
                    if now >= state.refund_after:
                        raise KeeperSkip(
                            "refund window is open; late result is not accepted"
                        )
                    relay_tx = self.relay.relay(cid)
                    state.relayed = True
                    relayed_now = True

        state.attempts = 0
        state.next_attempt_at = 0
        state.last_error = None
        self.store.put(state)

        status = "relayed" if relayed_now else "ready"
        if stellar_tx:
            status = "created"
        if relay_tx and relayed_now:
            status = "relayed"
        if relayed_now:
            self.alerts.send(
                "market_relayed",
                {
                    "condition_id": cid,
                    "stellar_market_id": state.stellar_market_id,
                    "tx": relay_tx,
                },
            )
        return KeeperResult(
            cid,
            status,
            close_at=state.close_at,
            refund_after=state.refund_after,
            stellar_tx=stellar_tx,
            relay_tx=relay_tx,
        )

    def _fail(self, cid: str, exc: Exception) -> KeeperResult:
        state = self.store.get(cid)
        if state is None:
            state = KeeperMarket(condition_id=cid, stellar_market_id=cid[2:])
        state.attempts += 1
        state.last_error = f"{type(exc).__name__}: {exc}"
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
    ) -> None:
        self.w3 = Web3(Web3.HTTPProvider(rpc_url, request_kwargs={"timeout": 30}))
        self.account = Account.from_key(private_key)
        self.relay = self.w3.eth.contract(
            address=Web3.to_checksum_address(relay_address), abi=RELAY_ABI
        )
        self.ctf = self.w3.eth.contract(
            address=Web3.to_checksum_address(ctf_address), abi=CTF_ABI
        )
        self.relay_gas_wei = relay_gas_wei
        self.receipt_timeout = receipt_timeout

    def registered(self, condition_id: str) -> bool:
        return bool(self.relay.functions.markets(bytes32(condition_id)).call()[2])

    def supported(self, condition_id: str) -> bool:
        slots = int(self.ctf.functions.getOutcomeSlotCount(bytes32(condition_id)).call())
        return 2 <= slots <= 32

    def relayed(self, condition_id: str) -> bool:
        return bool(self.relay.functions.relayed(bytes32(condition_id)).call())

    def register(self, condition_id: str) -> str:
        slots = int(self.ctf.functions.getOutcomeSlotCount(bytes32(condition_id)).call())
        return self._send(
            self.relay.functions.registerMarket(bytes32(condition_id), CTF_SYSTEM, slots)
        )

    def relay(self, condition_id: str) -> str:
        return self._send(
            self.relay.functions.relayResult(bytes32(condition_id)),
            value=self.relay_gas_wei,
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
        return tx_hash.hex()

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
        return self.view.market(normalize_condition_id(condition_id)[2:]) is not None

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
    )
    stellar = StellarCurator(
        settings.clob_contract_id,
        settings.soroban_rpc_url,
        settings.stellar_network_passphrase,
        settings.keeper_stellar_secret or "",
    )
    return Keeper(
        metadata=GammaMetadataSource(settings.gamma_api_url),
        relay=relay,
        ctf=relay,
        stellar=stellar,
        alerts=WebhookAlertSink(settings.keeper_alert_webhook),
        store=KeeperStore(settings.keeper_state_path),
        close_buffer=settings.keeper_close_buffer,
        refund_grace=settings.keeper_refund_grace,
        min_close_delay=settings.keeper_min_close_delay,
        dry_run=dry_run,
    )
