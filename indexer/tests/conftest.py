from __future__ import annotations

import pytest
from sqlalchemy.engine import Engine

from pm_indexer.config import Settings
from pm_indexer.db import build_engine, init_db, session_factory
from pm_indexer.mercury import MercuryClient
from pm_indexer.projector import Ingestor
from tests.helpers import CONTRACT_ID


@pytest.fixture
def engine() -> Engine:
    eng = build_engine("sqlite://")
    init_db(eng)
    return eng


@pytest.fixture
def settings() -> Settings:
    return Settings(
        database_url="sqlite://",
        mercury_base_url="https://testnet.mercurydata.app/rest",
        mercury_auth="Bearer test-token",
        clob_contract_id=CONTRACT_ID,
        page_limit=100,
        poll_interval=1,
        start_cursor=0,
        start_poller=False,
    )


@pytest.fixture
def ingestor(settings: Settings, engine: Engine) -> Ingestor:
    client = MercuryClient(
        settings.mercury_base_url,
        settings.mercury_auth,
        settings.clob_contract_id,
        settings.page_limit,
    )
    return Ingestor(settings, client, session_factory(engine))
