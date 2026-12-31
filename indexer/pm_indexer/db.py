from __future__ import annotations

from sqlalchemy import create_engine, inspect, text
from sqlalchemy.engine import Engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from .models import Base


def build_engine(url: str) -> Engine:
    if url.startswith("postgres://"):
        url = "postgresql+psycopg://" + url[len("postgres://"):]
    elif url.startswith("postgresql://"):
        url = "postgresql+psycopg://" + url[len("postgresql://"):]
    kwargs: dict = {"future": True, "pool_pre_ping": True}
    if url.startswith("sqlite"):
        kwargs["connect_args"] = {"check_same_thread": False}
        if url in {"sqlite://", "sqlite:///:memory:"}:
            kwargs["poolclass"] = StaticPool
    return create_engine(url, **kwargs)


def init_db(engine: Engine) -> None:
    Base.metadata.create_all(engine)
    _add_missing_columns(engine)


def _add_missing_columns(engine: Engine) -> None:
    """Forward-only migration for the pre-N-outcome schema.

    `create_all` adds new tables but never alters existing ones. These additive
    columns are nullable/defaulted so an old indexer can be upgraded in place.
    """
    additions = {
        "markets": {
            "outcome_count": "INTEGER DEFAULT 2",
            "end_time": "BIGINT DEFAULT 0",
            "supplies": "JSON",
            "metadata_hash": "VARCHAR(64)",
            "metadata_uri": "TEXT",
            "paused": "BOOLEAN DEFAULT FALSE",
        },
        "complete_sets": {
            "order_ids": "JSON",
        },
        "curator_requests": {
            "message_id": "VARCHAR(128)",
            "execution_tx": "VARCHAR(64)",
        },
    }
    inspector = inspect(engine)
    tables = set(inspector.get_table_names())
    with engine.begin() as conn:
        for table, columns in additions.items():
            if table not in tables:
                continue
            existing = {column["name"] for column in inspector.get_columns(table)}
            for name, ddl in columns.items():
                if name not in existing:
                    conn.execute(text(f"ALTER TABLE {table} ADD COLUMN {name} {ddl}"))
        if "markets" in tables:
            conn.execute(text("UPDATE markets SET paused = FALSE WHERE paused IS NULL"))


def session_factory(engine: Engine) -> sessionmaker:
    return sessionmaker(bind=engine, expire_on_commit=False, future=True)
