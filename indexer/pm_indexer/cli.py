from __future__ import annotations

import argparse
import json
import logging
import time
from dataclasses import asdict

from .api import create_app
from .config import Settings
from .curator import CuratorQueue
from .db import build_engine, init_db, session_factory
from .keeper import build_keeper
from .matcher import OrderBookMatcher, SorobanMatcher
from .mercury import MercuryClient
from .projector import Ingestor
from .reconcile import Reconciler
from .soroban import SorobanLedgerResolver, SorobanViewClient
from .soroban_events import SorobanEventClient, SorobanIngestor


def _ingestor(settings: Settings) -> tuple:
    engine = build_engine(settings.database_url)
    init_db(engine)
    sessions = session_factory(engine)
    resolver = (
        SorobanLedgerResolver(settings.soroban_rpc_url)
        if settings.enable_ledger_enrichment
        else None
    )
    if settings.event_source == "soroban":
        client = SorobanEventClient(
            settings.soroban_rpc_url,
            settings.clob_contract_id,
            settings.page_limit,
            settings.soroban_max_pages,
        )
        return engine, SorobanIngestor(
            settings, client, sessions, engine, resolver
        )
    client = MercuryClient(
        settings.mercury_base_url,
        settings.mercury_auth,
        settings.clob_contract_id,
        settings.page_limit,
    )
    return engine, Ingestor(settings, client, sessions, engine, resolver)


def main() -> None:
    parser = argparse.ArgumentParser(description="Stellar CLOB indexer")
    parser.add_argument(
        "command",
        choices=[
            "init-db",
            "sync",
            "serve",
            "reconcile",
            "enrich",
            "match",
            "keeper",
        ],
        nargs="?",
        default="serve",
    )
    parser.add_argument("--follow", action="store_true", help="sync continuously")
    parser.add_argument("--market-id", help="market to reconcile or match")
    parser.add_argument(
        "--condition-id",
        action="append",
        help="Polymarket condition id to curate (repeatable)",
    )
    parser.add_argument("--all", action="store_true", help="reconcile every indexed market")
    parser.add_argument(
        "--dry-run", action="store_true", help="report only; do not submit keeper actions"
    )
    parser.add_argument(
        "--from-queue",
        action="store_true",
        help="also curate requests queued by the public frontend",
    )
    parser.add_argument("--limit", type=int, default=100, help="ledger enrichment batch")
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

    if args.command == "keeper":
        settings.require_keeper_config()
        condition_ids = args.condition_id or list(settings.keeper_condition_ids)
        if not condition_ids and not args.from_queue:
            parser.error("keeper requires --condition-id, KEEPER_CONDITION_IDS, or --from-queue")
        keeper = build_keeper(settings, dry_run=args.dry_run)
        # Persist every keeper-managed condition as an audit row, not only
        # requests created through the public curator form.
        engine = build_engine(settings.database_url)
        init_db(engine)
        queue = CuratorQueue(session_factory(engine))
        while True:
            ids = list(condition_ids)
            if args.from_queue:
                ids.extend(queue.active_ids())
            results = keeper.run_once(ids)
            queue.apply(results, keeper.store)
            print(json.dumps([asdict(r) for r in results], indent=2))
            if not args.follow:
                break
            time.sleep(settings.keeper_interval)
        return

    engine, ingestor = _ingestor(settings)
    if args.command == "match":
        settings.require_match_config()
        matcher = OrderBookMatcher(session_factory(engine))
        submitter = SorobanMatcher(
            settings.clob_contract_id,
            settings.soroban_rpc_url,
            settings.stellar_network_passphrase,
            settings.matcher_secret,
        )
        while True:
            results = matcher.run_once(
                submitter.submit,
                [args.market_id] if args.market_id else None,
            )
            print(json.dumps([asdict(r) for r in results], indent=2))
            if not args.follow:
                break
            time.sleep(settings.matcher_interval)
        return

    if args.command == "sync":
        while True:
            count = ingestor.sync_once()
            print(f"indexed {count} events; cursor={ingestor.cursor()}")
            if not args.follow:
                break
            time.sleep(settings.poll_interval)
        return

    if args.command == "enrich":
        print(f"enriched {ingestor.enrich_pending_ledgers(max(1, args.limit))} events")
        return

    if args.command == "reconcile":
        settings.require_reconcile_config()
        if not args.all and not args.market_id:
            parser.error("reconcile requires --market-id or --all")
        view = SorobanViewClient(
            settings.clob_contract_id,
            settings.soroban_rpc_url,
            settings.stellar_network_passphrase,
        )
        reconciler = Reconciler(
            session_factory(engine), view, dry_run=args.dry_run
        )
        report = (
            reconciler.reconcile_market(args.market_id)
            if args.market_id
            else reconciler.reconcile_all()
        )
        print(json.dumps(report.as_dict(), indent=2))
        return

    app = create_app(settings, engine, run_poller=settings.start_poller)
    import uvicorn

    uvicorn.run(app, host=args.host, port=args.port)


if __name__ == "__main__":
    main()
