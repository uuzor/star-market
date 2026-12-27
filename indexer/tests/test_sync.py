from pm_indexer.projector import Ingestor
from tests.helpers import ALICE, market_created, split


class FakeClient:
    def __init__(self, pages: dict[int, list[dict]]) -> None:
        self.pages = pages

    def fetch_events(self, cursor: int | None = None):
        return self.pages.get(cursor or 0, [])


def test_sync_once_persists_cursor(ingestor: Ingestor) -> None:
    ingestor.client = FakeClient(
        {0: [market_created(1), split(2, ALICE)], 2: []}
    )
    assert ingestor.sync_once() == 2
    assert ingestor.cursor() == 2
    assert ingestor.sync_once() == 0
    assert ingestor.cursor() == 2
