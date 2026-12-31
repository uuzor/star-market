from __future__ import annotations

import json
import re
import time
from dataclasses import dataclass, replace
from typing import Any, Protocol
from urllib.parse import unquote, urlparse

import httpx
from sqlalchemy import select
from web3 import Web3

from .keeper import PolymarketMarket, normalize_condition_id
from .models import CuratorRequest

CONDITION_RE = re.compile(r"^(?:0x)?([0-9a-fA-F]{64})$")
TESTNET_MIRROR = "__testnet_mirror__"
ACTIVE_QUEUE_STATUSES = (
    "queued",
    "created",
    "ready",
    "relayed",
    "relay_retried",
    "approval_pending",
    "execution_pending",
    "error",
)


class CuratorError(ValueError):
    pass


class ConditionRegistry(Protocol):
    def outcome_slot_count(self, condition_id: str) -> int: ...


class PolygonConditionRegistry:
    """Reads the direct CTF arity directly from Polygon.

    Gamma's version metadata is only a hint. A condition must exist in the CTF
    contract with 2..32 outcome slots before the relay can register it.
    """

    CTF_ABI = [
        {
            "inputs": [{"internalType": "bytes32", "name": "conditionId", "type": "bytes32"}],
            "name": "getOutcomeSlotCount",
            "outputs": [{"internalType": "uint256", "name": "", "type": "uint256"}],
            "stateMutability": "view",
            "type": "function",
        }
    ]

    def __init__(self, rpc_url: str, ctf_address: str, timeout: int = 30) -> None:
        self.w3 = Web3(
            Web3.HTTPProvider(rpc_url, request_kwargs={"timeout": timeout})
        )
        self.ctf = self.w3.eth.contract(
            address=Web3.to_checksum_address(ctf_address), abi=self.CTF_ABI
        )

    def outcome_slot_count(self, condition_id: str) -> int:
        cid = bytes.fromhex(normalize_condition_id(condition_id)[2:])
        return int(self.ctf.functions.getOutcomeSlotCount(cid).call())


def _json_list(value: Any) -> list[str]:
    if isinstance(value, list):
        return [str(item) for item in value]
    if not isinstance(value, str) or not value:
        return []
    try:
        parsed = json.loads(value)
    except json.JSONDecodeError:
        return []
    return [str(item) for item in parsed] if isinstance(parsed, list) else []


def parse_reference(reference: str) -> tuple[str, str]:
    value = reference.strip()
    if not value:
        raise CuratorError("Paste a Polymarket URL or condition ID")
    match = CONDITION_RE.fullmatch(value)
    if match:
        return "condition", normalize_condition_id(match.group(1))
    if "polymarket.com" not in value.lower():
        raise CuratorError("Paste a polymarket.com market URL or a 0x condition ID")
    url = urlparse(value if "://" in value else f"https://{value}")
    if not url.netloc.lower().endswith("polymarket.com"):
        raise CuratorError("Only polymarket.com links are supported")
    parts = [unquote(part) for part in url.path.split("/") if part]
    if len(parts) < 2:
        raise CuratorError("That Polymarket link does not point to a market")
    kind = {"event": "event", "events": "event", "market": "market", "markets": "market"}.get(
        parts[0].lower()
    )
    if kind is None:
        raise CuratorError("Use a Polymarket /event/... or /market/... link")
    return kind, parts[1]


@dataclass(frozen=True)
class CuratorCandidate:
    condition_id: str
    question: str
    outcomes: tuple[dict[str, Any], ...]
    end_date: str
    close_at: int
    refund_after: int
    eligible: bool
    reason: str | None
    source_url: str
    volume: float
    liquidity: float
    neg_risk: bool
    active: bool
    closed: bool
    version: str
    testnet_only: bool = False

    def as_dict(self) -> dict[str, Any]:
        return {
            "condition_id": self.condition_id,
            "question": self.question,
            "outcomes": list(self.outcomes),
            "end_date": self.end_date,
            "close_at": self.close_at,
            "refund_after": self.refund_after,
            "eligible": self.eligible,
            "reason": self.reason,
            "source_url": self.source_url,
            "volume": self.volume,
            "liquidity": self.liquidity,
            "neg_risk": self.neg_risk,
            "active": self.active,
            "closed": self.closed,
            "version": self.version,
            "testnet_only": self.testnet_only,
        }


class CurationService:
    """Gamma lookup and policy preview shared by the API and the curator form."""

    def __init__(
        self,
        gamma_api_url: str = "https://gamma-api.polymarket.com",
        client: httpx.Client | None = None,
        close_buffer: int = 3_600,
        refund_grace: int = 7 * 24 * 60 * 60,
        min_close_delay: int = 24 * 60 * 60,
        max_close_delay: int = 330 * 24 * 60 * 60,
        timeout: float = 20.0,
        ctf: ConditionRegistry | None = None,
        testnet_mirror: bool = False,
    ) -> None:
        self.gamma_api_url = gamma_api_url.rstrip("/")
        self.client = client
        self.close_buffer = close_buffer
        if refund_grace != 7 * 24 * 60 * 60:
            raise ValueError("refund_grace must be exactly 7 days")
        self.refund_grace = refund_grace
        self.min_close_delay = min_close_delay
        self.max_close_delay = max_close_delay
        self.timeout = timeout
        self.ctf = ctf
        self.testnet_mirror = testnet_mirror

    def _ctf_reason(self, condition_id: str, expected_outcomes: int | None = None) -> str | None:
        if self.ctf is None:
            return TESTNET_MIRROR if self.testnet_mirror else None
        try:
            slots = self.ctf.outcome_slot_count(condition_id)
        except Exception as exc:
            return f"Could not verify the CTF condition on Polygon: {exc}"
        if slots == 0 and self.testnet_mirror:
            return TESTNET_MIRROR
        if slots < 2 or slots > 32:
            return "Condition must be a direct CTF market with 2..32 outcomes"
        if expected_outcomes is not None and slots != expected_outcomes:
            return (
                "Gamma outcomes do not match CTF outcome slots: "
                f"{expected_outcomes} != {slots}"
            )
        return None

    def _get(self, path: str, params: dict[str, Any]) -> Any:
        try:
            if self.client is not None:
                response = self.client.get(
                    f"{self.gamma_api_url}{path}", params=params, timeout=self.timeout
                )
            else:
                with httpx.Client(timeout=self.timeout) as client:
                    response = client.get(
                        f"{self.gamma_api_url}{path}", params=params
                    )
            response.raise_for_status()
            return response.json()
        except (httpx.HTTPError, ValueError) as exc:
            raise CuratorError(f"Gamma lookup failed: {exc}") from exc

    def _rows(self, kind: str, value: str) -> list[dict[str, Any]]:
        if kind == "condition":
            cid = normalize_condition_id(value)
            rows = self._get("/markets", {"condition_ids": cid, "limit": 1})
            if not isinstance(rows, list) or not rows:
                raise CuratorError("Gamma does not know that condition ID")
            return [row for row in rows if str(row.get("conditionId", "")).lower() == cid]
        if kind == "market":
            rows = self._get("/markets", {"slug": value, "limit": 1})
            if not isinstance(rows, list) or not rows:
                raise CuratorError("Gamma does not know that market URL")
            return rows
        events = self._get("/events", {"slug": value, "limit": 1})
        if not isinstance(events, list) or not events:
            raise CuratorError("Gamma does not know that event URL")
        markets = events[0].get("markets", [])
        if not isinstance(markets, list) or not markets:
            raise CuratorError("That event has no tradable direct CTF markets")
        return [row for row in markets if isinstance(row, dict)]

    def _candidate(self, row: dict[str, Any], now: int) -> CuratorCandidate | None:
        try:
            market = PolymarketMarket.from_gamma(row)
        except (KeyError, TypeError, ValueError):
            return None
        end_time = int(market.end_date.timestamp())
        close_margin = max(self.close_buffer, 24 * 60 * 60)
        close_at = end_time - close_margin
        outcomes = _json_list(row.get("outcomes"))
        prices = _json_list(row.get("outcomePrices"))
        parsed_outcomes = tuple(
            {
                "label": label,
                "price": (
                    round(float(prices[index]) * 100)
                    if index < len(prices)
                    else None
                ),
            }
            for index, label in enumerate(outcomes)
        )
        reasons: list[str] = []
        if len(market.outcomes) < 2 or len(market.outcomes) > 32:
            reasons.append("Direct CTF markets must have 2..32 outcomes")
        if market.version.startswith("v2"):
            reasons.append("Polymarket V2/PositionManager markets are not supported")
        if market.version == "unknown" and int(market.condition_id[-2:], 16) == 0:
            reasons.append("Cannot distinguish a V2 market from a low-byte-zero CTF market")
        if market.neg_risk:
            reasons.append("Neg-risk markets are not supported")
        if not market.active or market.closed:
            reasons.append("Polymarket market is not active")
        if end_time < now + 72 * 60 * 60:
            reasons.append("Market result time is less than 72 hours away")
        if close_at < now + self.min_close_delay:
            reasons.append("Market closes too soon for the 24-hour Stellar close rule")
        if close_at > now + self.max_close_delay:
            reasons.append("Market closes more than 330 days from now")
        if end_time > now + self.max_close_delay:
            reasons.append("Market result time is more than 330 days from now")
        slug = str(row.get("slug") or "").strip()
        return CuratorCandidate(
            condition_id=market.condition_id,
            question=market.question or market.stellar_market_id,
            outcomes=parsed_outcomes,
            end_date=market.end_date.isoformat(),
            close_at=close_at,
            refund_after=end_time + self.refund_grace,
            eligible=not reasons,
            reason="; ".join(reasons) or None,
            source_url=(
                f"https://polymarket.com/market/{slug}"
                if slug
                else f"https://polymarket.com/market/{market.stellar_market_id}"
            ),
            volume=float(row.get("volumeNum") or 0),
            liquidity=float(row.get("liquidityNum") or 0),
            neg_risk=market.neg_risk,
            active=market.active,
            closed=market.closed,
            version=market.version,
        )

    def candidates(self, reference: str, now: int | None = None) -> list[CuratorCandidate]:
        kind, value = parse_reference(reference)
        now = int(time.time()) if now is None else now
        seen: set[str] = set()
        candidates: list[CuratorCandidate] = []
        for row in self._rows(kind, value):
            candidate = self._candidate(row, now)
            if candidate is None or candidate.condition_id in seen:
                continue
            seen.add(candidate.condition_id)
            if candidate.eligible:
                reason = self._ctf_reason(
                    candidate.condition_id, len(candidate.outcomes)
                )
                if reason == TESTNET_MIRROR:
                    candidate = replace(
                        candidate, eligible=True, testnet_only=True, reason=None
                    )
                elif reason:
                    candidate = replace(candidate, eligible=False, reason=reason)
            candidates.append(candidate)
        if not candidates:
            raise CuratorError("No supported CTF market found at that reference")
        candidates.sort(key=lambda item: (not item.eligible, item.question))
        return candidates

    def preview(self, reference: str, now: int | None = None) -> dict[str, Any]:
        candidates = self.candidates(reference, now)
        return {
            "reference": reference.strip(),
            "testnet_mode": self.testnet_mirror,
            "candidates": [candidate.as_dict() for candidate in candidates],
        }


class CuratorQueue:
    """Persistent requests written by the API and consumed by the keeper."""

    def __init__(self, sessions) -> None:
        self.sessions = sessions

    def get(self, condition_id: str) -> CuratorRequest | None:
        cid = normalize_condition_id(condition_id)
        with self.sessions() as session:
            return session.get(CuratorRequest, cid)

    def enqueue(self, candidate: CuratorCandidate, note: str | None = None) -> CuratorRequest:
        cid = normalize_condition_id(candidate.condition_id)
        with self.sessions() as session:
            row = session.get(CuratorRequest, cid)
            if row is None:
                row = CuratorRequest(
                    condition_id=cid,
                    question=candidate.question,
                    status="queued",
                    note=note,
                )
                session.add(row)
            elif row.status not in {"created", "ready", "relayed", "relay_retried", "executed"}:
                row.status = "queued"
                row.error = None
                row.note = note or row.note
            row.question = candidate.question or row.question
            row.close_at = candidate.close_at
            row.refund_after = candidate.refund_after
            session.commit()
            session.refresh(row)
            return row

    def active_ids(self, limit: int = 25) -> list[str]:
        with self.sessions() as session:
            rows = session.execute(
                select(CuratorRequest)
                .where(CuratorRequest.status.in_(ACTIVE_QUEUE_STATUSES))
                .order_by(CuratorRequest.created_at)
                .limit(limit)
            ).scalars().all()
            return [row.condition_id for row in rows]

    def apply(self, results, store) -> None:
        with self.sessions() as session:
            for result in results:
                cid = normalize_condition_id(result.condition_id)
                row = session.get(CuratorRequest, cid)
                if row is None:
                    state = store.get(cid) if store is not None else None
                    if state is None:
                        continue
                    row = CuratorRequest(
                        condition_id=cid,
                        question=state.question or "",
                        status="queued",
                    )
                    session.add(row)
                    session.flush()
                elif not row.question:
                    state = store.get(cid) if store is not None else None
                    if state is not None and state.question:
                        row.question = state.question
                if result.stellar_tx:
                    row.stellar_tx = result.stellar_tx
                if result.relay_tx:
                    row.relay_tx = result.relay_tx
                if getattr(result, "message_id", None):
                    row.message_id = result.message_id
                if getattr(result, "execution_tx", None):
                    row.execution_tx = result.execution_tx
                if result.status in {"relayed", "relay_retried", "approval_pending", "execution_pending"}:
                    row.status = "relayed" if result.status == "relay_retried" else result.status
                    row.error = result.error
                elif result.status == "executed":
                    row.status = "executed"
                    row.error = None
                elif result.status == "ready":
                    row.status = "ready"
                    row.error = None
                elif result.status == "created":
                    row.status = "created"
                    row.error = None
                elif result.status == "skipped":
                    state = store.get(cid)
                    if state and state.executed:
                        row.status = "executed"
                    elif state and state.relayed:
                        row.status = "relayed"
                    elif state and state.stellar_created:
                        row.status = "created"
                    else:
                        row.status = "queued"
                    row.error = result.error
                elif result.status == "error":
                    row.status = "error"
                    row.error = result.error
                elif result.status == "retry_wait":
                    row.error = result.error
                elif result.status == "planned":
                    row.status = "queued"
                if result.close_at:
                    row.close_at = result.close_at
                if result.refund_after:
                    row.refund_after = result.refund_after
            session.commit()

    @staticmethod
    def as_dict(row: CuratorRequest) -> dict[str, Any]:
        return {
            "condition_id": row.condition_id,
            "market_id": row.condition_id[2:].lower()
            if row.condition_id[:2].lower() == "0x"
            else row.condition_id.lower(),
            "question": row.question,
            "status": row.status,
            "note": row.note,
            "close_at": row.close_at,
            "refund_after": row.refund_after,
            "stellar_tx": row.stellar_tx,
            "relay_tx": row.relay_tx,
            "message_id": row.message_id,
            "execution_tx": row.execution_tx,
            "error": row.error,
            "created_at": row.created_at.isoformat() if row.created_at else None,
            "updated_at": row.updated_at.isoformat() if row.updated_at else None,
        }
