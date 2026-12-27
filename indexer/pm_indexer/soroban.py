from __future__ import annotations

from datetime import datetime, timezone
from typing import Any

from stellar_sdk import SorobanServer
from stellar_sdk.contract import ContractClient
from stellar_sdk.address import Address
from stellar_sdk.scval import to_native
from stellar_sdk.xdr.sc_val import SCVal


class SorobanError(RuntimeError):
    pass


def _plain(value: Any) -> Any:
    if isinstance(value, SCVal):
        return _plain(to_native(value))
    if isinstance(value, Address):
        return value.address
    if isinstance(value, bytes):
        return value.hex()
    if isinstance(value, dict):
        return {str(k): _plain(v) for k, v in value.items()}
    if isinstance(value, (list, tuple)):
        return [_plain(v) for v in value]
    return value


def _scval(kind: str, value: Any) -> SCVal:
    return SCVal.from_json_dict({kind: value})


def submitted_tx_hash(assembled: Any, result: Any) -> str:
    """Return the submitted transaction hash, not the contract return value.

    ``AssembledTransaction.sign_and_submit`` returns the contract's return
    value (an ``SCVal`` for void functions). The hash lives on the RPC response.
    """
    response = getattr(assembled, "get_transaction_response", None)
    tx_hash = getattr(response, "hash", None) if response is not None else None
    if not tx_hash:
        send_response = getattr(assembled, "send_transaction_response", None)
        tx_hash = getattr(send_response, "hash", None) if send_response else None
    if tx_hash:
        return str(tx_hash)
    return result.to_xdr() if hasattr(result, "to_xdr") else str(result or "")


class SorobanLedgerResolver:
    """Resolve Mercury's tx hash to the ledger and close time via Stellar RPC."""

    def __init__(
        self,
        rpc_url: str,
        server: SorobanServer | None = None,
    ) -> None:
        self.server = server or SorobanServer(rpc_url)

    def metadata(self, tx_hash: str) -> tuple[int | None, datetime | None]:
        try:
            response = self.server.get_transaction(tx_hash)
        except Exception as exc:
            raise SorobanError(f"getTransaction failed for {tx_hash}: {exc}") from exc
        ledger = getattr(response, "ledger", None)
        created = getattr(response, "create_at", None)
        closed_at = None
        if isinstance(created, (int, float)):
            closed_at = datetime.fromtimestamp(created, tz=timezone.utc)
        elif isinstance(created, str) and created:
            try:
                closed_at = datetime.fromisoformat(created.replace("Z", "+00:00"))
            except ValueError:
                closed_at = None
        return ledger, closed_at


class SorobanViewClient:
    """Read-only calls to the deployed prediction-market contract."""

    def __init__(
        self,
        contract_id: str,
        rpc_url: str,
        network_passphrase: str,
        client: ContractClient | None = None,
    ) -> None:
        self.client = client or ContractClient(
            contract_id, rpc_url, network_passphrase
        )

    def _read(self, function: str, params: list[SCVal]) -> Any:
        try:
            assembled = self.client.invoke(
                function, params, parse_result_xdr_fn=_plain
            )
            result = assembled.result
            return result() if callable(result) else result
        except Exception as exc:
            raise SorobanError(f"{function} simulation failed: {exc}") from exc

    def query(self, function: str, params: list[SCVal]) -> Any:
        return self._read(function, params)

    def market(self, market_id: str) -> dict | None:
        return self._read("market", [_scval("bytes", market_id)])

    def order(self, order_id: int) -> dict | None:
        return self._read("order", [_scval("u64", order_id)])

    def balance(self, market_id: str, outcome: int, owner: str) -> int:
        value = self._read(
            "balance",
            [
                _scval("bytes", market_id),
                _scval("u32", outcome),
                _scval("address", owner),
            ],
        )
        return int(value or 0)

    def order_count(self) -> int:
        return int(self._read("order_count", []) or 0)
