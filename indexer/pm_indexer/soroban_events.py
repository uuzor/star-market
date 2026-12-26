from __future__ import annotations

from datetime import datetime
from typing import Any

from stellar_sdk import SorobanServer
from stellar_sdk.soroban_rpc import EventFilter, EventFilterType

from .projector import Ingestor

EVENT_ID_SCALE = 1_000_000


class SorobanEventError(RuntimeError):
    pass


def _event_index(event_id: str) -> int:
    try:
        return int(event_id.rsplit("-", 1)[1])
    except (ValueError, IndexError):
        return 0


class SorobanEventClient:
    """Read contract events directly from Soroban RPC.

    Mercury is a hosted convenience layer; this client removes its JWT
    dependency. The cursor is a ledger sequence, because Soroban's event cursor
    is opaque and tied to one RPC page. Event IDs are deterministic:
    `ledger * 1_000_000 + ordinal-within-ledger`.
    """

    def __init__(
        self,
        rpc_url: str,
        contract_id: str,
        page_limit: int = 200,
        max_pages: int = 100,
        server: SorobanServer | None = None,
    ) -> None:
        self.server = server or SorobanServer(rpc_url)
        self.contract_id = contract_id
        self.page_limit = page_limit
        self.max_pages = max_pages

    def latest_ledger(self) -> int:
        try:
            return int(self.server.get_latest_ledger().sequence)
        except Exception as exc:
            raise SorobanEventError(f"getLatestLedger failed: {exc}") from exc

    def fetch_range(self, start_ledger: int) -> tuple[list[dict[str, Any]], int]:
        """Fetch all available events from `start_ledger` toward the head.

        Returns the raw Mercury-shaped events and the next ledger to request.
        If a page cap is hit mid-ledger, the next request starts at that ledger
        again so no event in it is skipped; the indexer's primary key dedupes the
        overlap.
        """
        events: list[Any] = []
        cursor: str | None = None
        pages = 0
        exhausted = False
        while pages < self.max_pages:
            try:
                if cursor is None:
                    response = self.server.get_events(
                        start_ledger=start_ledger,
                        filters=[
                            EventFilter(
                                type=EventFilterType.CONTRACT,
                                contract_ids=[self.contract_id],
                            )
                        ],
                        limit=self.page_limit,
                    )
                else:
                    response = self.server.get_events(
                        cursor=cursor,
                        filters=[
                            EventFilter(
                                type=EventFilterType.CONTRACT,
                                contract_ids=[self.contract_id],
                            )
                        ],
                        limit=self.page_limit,
                    )
            except Exception as exc:
                if "startLedger must be within the ledger range" in str(exc):
                    latest = self.latest_ledger()
                    if start_ledger >= latest:
                        return [], latest
                raise SorobanEventError(
                    f"getEvents failed at ledger {start_ledger}: {exc}"
                ) from exc
            pages += 1
            batch = list(response.events)
            if not batch:
                exhausted = True
                break
            events.extend(batch)
            if len(batch) < self.page_limit:
                exhausted = True
                break
            cursor = response.cursor

        raw: list[dict[str, Any]] = []
        ordinals: dict[int, int] = {}
        for event in events:
            ledger = int(event.ledger)
            ordinal = ordinals.get(ledger, 0)
            ordinals[ledger] = ordinal + 1
            closed_at = getattr(event, "ledger_close_at", None)
            if isinstance(closed_at, datetime):
                closed_at = closed_at.isoformat()
            topics = list(getattr(event, "topic", []) or [])
            item: dict[str, Any] = {
                "id": ledger * EVENT_ID_SCALE + ordinal,
                "contract_id": str(getattr(event, "contract_id", self.contract_id)),
                "tx": str(getattr(event, "transaction_hash", "")),
                "event_index": _event_index(str(getattr(event, "id", ""))),
                "ledger": ledger,
                "ledger_closed_at": closed_at,
                "data": str(getattr(event, "value", "")),
            }
            for index, topic in enumerate(topics[:10], start=1):
                item[f"topic{index}"] = topic
            raw.append(item)

        latest = self.latest_ledger()
        if raw:
            last_ledger = max(int(event.ledger) for event in events)
            next_ledger = last_ledger + 1 if exhausted else last_ledger
        else:
            next_ledger = max(start_ledger, latest) + 1
        return raw, next_ledger


class SorobanIngestor(Ingestor):
    """Ledger-cursor ingestor for the direct Soroban RPC event source."""

    cursor_key = "soroban_ledger"

    def __init__(
        self,
        settings,
        client: SorobanEventClient,
        sessions,
        engine=None,
        ledger_resolver=None,
    ):
        super().__init__(settings, client, sessions, engine, ledger_resolver)

    def sync_once(self) -> int:
        self.settings.require_sync_config()
        with self._sync_guard() as acquired:
            if not acquired:
                return 0
            start = self.cursor()
            if start <= 0:
                start = self.settings.soroban_start_ledger
                if start <= 0:
                    start = max(
                        1,
                        self.client.latest_ledger()
                        - self.settings.soroban_lookback_ledgers,
                    )
            events, next_ledger = self.client.fetch_range(start)
            for raw in events:
                self.ingest(raw)
            self._set_cursor(next_ledger)
            self._mark_synced()
            return len(events)
