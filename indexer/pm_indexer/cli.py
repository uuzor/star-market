from __future__ import annotations

import argparse
import logging
import time

from .api import create_app
from .config import Settings
from .db import build_engine, init_db, session_factory
from .mercury import MercuryClient
from .projector import Ingestor


def _ingestor(settings: Settings) -> tuple:
    engine = build_engine(settings.database_url)
    init_db(engine)
    sessions = session_factory(engine)
    client = MercuryClient(
        settings.mercury_base_url,
        settings.mercury_auth,
        settings.clob_contract_id,
        settings.page_limit,
    )
    return engine, Ingestor(settings, client, sessions)


def main() -> None:
    parser = argparse.ArgumentParser(description="Stellar CLOB Mercury indexer")
    parser.add_argument(
        "command", choices=["init-db", "sync", "serve"], nargs="?", default="serve"
    )
    parser.add_argument("--follow", action="store_true", help="sync continuously")
    parser.add_argument("--host", default="0.0.0.0")
    parser.add_argument("--port", type=int, default=8080)
    args = parser.parse_args()
    logging.basicConfig(level=logging.INFO)

    settings = Settings.from_env()
    if args.command == "init-db":
        engine = build_engine(settings.database_url)
        init_db(engine)
        print("database initialized")
        return

    engine, ingestor = _ingestor(settings)
    if args.command == "sync":
        while True:
            count = ingestor.sync_once()
            print(f"indexed {count} events; cursor={ingestor.cursor()}")
            if not args.follow:
                break
            time.sleep(settings.poll_interval)
        return

    app = create_app(settings, engine, run_poller=True)
    import uvicorn

    uvicorn.run(app, host=args.host, port=args.port)


if __name__ == "__main__":
    main()
