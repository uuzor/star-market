from __future__ import annotations

from dataclasses import dataclass
from typing import Callable

from sqlalchemy import select

from stellar_sdk import Keypair
from stellar_sdk.contract import ContractClient
from stellar_sdk.xdr.sc_val import SCVal

from .models import Market, Order, utcnow
from .soroban import submitted_tx_hash

PRICE_SCALE = 10_000_000
SIDE_BUY = 0
SIDE_SELL = 1


@dataclass(frozen=True)
class MatchIntent:
    kind: str
    market_id: str
    order_ids: tuple[int, int]
    amount: int

    @property
    def contract_fn(self) -> str:
        return {
            "order": "match_orders",
            "mint": "match_buy_orders",
            "merge": "match_sell_orders",
        }[self.kind]


@dataclass(frozen=True)
class MatchResult:
    intent: MatchIntent
    tx_hash: str | None = None
    error: str | None = None


Submitter = Callable[[MatchIntent], str]


class OrderBookMatcher:
    """Find one crossing pair at a time and submit the existing permissionless match call."""

    def __init__(self, sessions) -> None:
        self.sessions = sessions

    def open_markets(self) -> list[str]:
        now = int(utcnow().timestamp())
        with self.sessions() as session:
            return list(
                session.execute(
                    select(Market.market_id).where(
                        Market.resolved.is_(False),
                        Market.close_at > now,
                    )
                ).scalars()
            )

    def plan_market(self, market_id: str) -> MatchIntent | None:
        with self.sessions() as session:
            market = session.get(Market, market_id)
            if (
                market is None
                or market.resolved
                or market.close_at <= int(utcnow().timestamp())
            ):
                return None
            orders = list(
                session.execute(
                    select(Order).where(
                        Order.market_id == market_id,
                        Order.status == "open",
                        Order.remaining > 0,
                    )
                ).scalars()
            )

        candidates: list[MatchIntent] = []
        for outcome in (0, 1):
            buys = sorted(
                (o for o in orders if o.outcome == outcome and o.side == SIDE_BUY),
                key=lambda o: (-o.price, -o.remaining),
            )
            sells = sorted(
                (o for o in orders if o.outcome == outcome and o.side == SIDE_SELL),
                key=lambda o: (o.price, -o.remaining),
            )
            for buy in buys:
                for sell in sells:
                    if buy.owner == sell.owner or buy.price < sell.price:
                        continue
                    amount = min(buy.remaining, sell.remaining)
                    if amount > 0:
                        candidates.append(
                            MatchIntent(
                                "order",
                                market_id,
                                (buy.order_id, sell.order_id),
                                amount,
                            )
                        )

        buys_yes = [o for o in orders if o.outcome == 0 and o.side == SIDE_BUY]
        buys_no = [o for o in orders if o.outcome == 1 and o.side == SIDE_BUY]
        sells_yes = [o for o in orders if o.outcome == 0 and o.side == SIDE_SELL]
        sells_no = [o for o in orders if o.outcome == 1 and o.side == SIDE_SELL]

        for yes, no in ((a, b) for a in buys_yes for b in buys_no):
            if yes.owner != no.owner and yes.price + no.price == PRICE_SCALE:
                amount = min(yes.remaining, no.remaining)
                if amount > 0:
                    candidates.append(
                        MatchIntent("mint", market_id, (yes.order_id, no.order_id), amount)
                    )
        for yes, no in ((a, b) for a in sells_yes for b in sells_no):
            if yes.owner != no.owner and yes.price + no.price == PRICE_SCALE:
                amount = min(yes.remaining, no.remaining)
                if amount > 0:
                    candidates.append(
                        MatchIntent("merge", market_id, (yes.order_id, no.order_id), amount)
                    )

        if not candidates:
            return None
        return max(candidates, key=lambda i: (i.amount, i.kind == "order"))

    def run_once(
        self,
        submit: Submitter,
        market_ids: list[str] | None = None,
    ) -> list[MatchResult]:
        results: list[MatchResult] = []
        for market_id in (
            self.open_markets() if market_ids is None else market_ids
        ):
            intent = self.plan_market(market_id)
            if intent is None:
                continue
            try:
                results.append(MatchResult(intent, tx_hash=submit(intent)))
            except Exception as exc:
                results.append(MatchResult(intent, error=str(exc)))
        return results


class SorobanMatcher:
    """Submit a match intent from a funded matcher account."""

    def __init__(
        self,
        contract_id: str,
        rpc_url: str,
        network_passphrase: str,
        secret: str,
        client: ContractClient | None = None,
    ) -> None:
        self.keypair = Keypair.from_secret(secret)
        self.client = client or ContractClient(
            contract_id, rpc_url, network_passphrase
        )

    def submit(self, intent: MatchIntent) -> str:
        params = [
            SCVal.from_json_dict({"u64": str(intent.order_ids[0])}),
            SCVal.from_json_dict({"u64": str(intent.order_ids[1])}),
            SCVal.from_json_dict({"i128": str(intent.amount)}),
        ]
        assembled = self.client.invoke(
            intent.contract_fn,
            params,
            source=self.keypair.public_key,
            signer=self.keypair,
        )
        result = assembled.sign_and_submit()
        return submitted_tx_hash(assembled, result)
