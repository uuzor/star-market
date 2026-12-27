from __future__ import annotations

from urllib.parse import quote

import httpx


class MercuryError(RuntimeError):
    pass


class MercuryClient:
    """Minimal client for Mercury Classic contract-event endpoints."""

    def __init__(
        self,
        base_url: str,
        auth: str,
        contract_id: str,
        page_limit: int = 200,
        timeout: float = 20.0,
        transport: httpx.BaseTransport | None = None,
    ) -> None:
        self.base_url = base_url.rstrip("/")
        self.auth = auth
        self.contract_id = contract_id
        self.page_limit = page_limit
        self.timeout = timeout
        self.transport = transport

    def _headers(self) -> dict[str, str]:
        if not self.auth:
            return {"Accept": "application/json"}
        value = self.auth if " " in self.auth else f"Bearer {self.auth}"
        return {"Accept": "application/json", "Authorization": value}

    def fetch_events(self, cursor: int | None = None) -> list[dict]:
        params: dict[str, int] = {"limit": self.page_limit}
        if cursor is not None:
            params["cursor"] = cursor
        url = f"{self.base_url}/events/by-contract/{quote(self.contract_id, safe='')}"
        with httpx.Client(
            timeout=self.timeout,
            transport=self.transport,
            headers=self._headers(),
        ) as client:
            response = client.get(url, params=params)
        if response.status_code == 401:
            raise MercuryError("Mercury rejected credentials (401)")
        try:
            response.raise_for_status()
        except httpx.HTTPStatusError as exc:
            raise MercuryError(
                f"Mercury events request failed: {exc.response.status_code} {exc.response.text[:200]}"
            ) from exc
        data = response.json()
        if isinstance(data, dict):
            data = data.get("events", data.get("data", []))
        if not isinstance(data, list):
            raise MercuryError(f"unexpected Mercury response: {type(data).__name__}")
        return data

    def health(self) -> dict:
        with httpx.Client(timeout=self.timeout, transport=self.transport) as client:
            response = client.get(f"{self.base_url}/health")
        response.raise_for_status()
        return response.json()
