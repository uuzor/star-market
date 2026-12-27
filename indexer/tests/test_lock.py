from types import SimpleNamespace

from pm_indexer.mercury import MercuryClient
from pm_indexer.projector import Ingestor


class FakeDialect:
    name = "postgresql"


class FakeConnection:
    def __init__(self, acquired: bool):
        self.acquired = acquired
        self.queries = []

    def execute(self, statement, params=None):
        self.queries.append(str(statement))
        return SimpleNamespace(scalar=lambda: self.acquired)

    def commit(self):
        pass

    def close(self):
        pass


class FakeEngine:
    dialect = FakeDialect()

    def __init__(self, acquired: bool):
        self.conn = FakeConnection(acquired)

    def connect(self):
        return self.conn


def _ingestor(settings, engine):
    return Ingestor(
        settings,
        MercuryClient("http://test", "", settings.clob_contract_id),
        None,
        engine,
    )


def test_postgres_advisory_lock_acquired(settings) -> None:
    engine = FakeEngine(True)
    with _ingestor(settings, engine)._sync_guard() as acquired:
        assert acquired is True
    assert "pg_try_advisory_lock" in engine.conn.queries[0]
    assert "pg_advisory_unlock" in engine.conn.queries[-1]


def test_postgres_advisory_lock_contended(settings) -> None:
    engine = FakeEngine(False)
    with _ingestor(settings, engine)._sync_guard() as acquired:
        assert acquired is False
    assert not any("pg_advisory_unlock" in q for q in engine.conn.queries)
