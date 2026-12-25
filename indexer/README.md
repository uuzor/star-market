# Mercury CLOB indexer

Stellar-native indexer for `stellar/contracts/prediction-market`, plus the
read-only order-book API.

## Why Mercury

Mercury is Stellar/Soroban-native. Its Classic REST API exposes contract events
by contract ID with cursor paging, and its testnet tier is free. That is a better
fit than a generic ETL pipeline for this service: no pipeline YAML, no staging
database, no second vendor SDK to maintain. Goldsky Turbo is still a reasonable
fallback if we later need full ledger metadata or a Postgres sink managed by the
provider.

Mercury gives us the **firehose**; this service owns the domain projection:

```text
prediction-market events
        │
        ▼
Mercury Classic: GET /events/by-contract/{id}?cursor=
        │  raw topic1..topic10 + data, XDR base64
        ▼
decoder (stellar-sdk SCVal)
        │
        ▼
raw_events → markets / orders / trades / positions
        │
        ▼
FastAPI order book + trade history + positions
```

## Setup

1. Get Mercury access. Testnet is free; see
   <https://docs.mercurydata.app/genaral-info/access> (Discord, Telegram, or
   email). Mainnet is the Builder plan ($79/mo) or Pro ($129/mo for Retroshades).
2. Copy `.env.example` to `.env` and fill in `MERCURY_AUTH` and
   `CLOB_CONTRACT_ID`. The contract ID must be the deployed CLOB, not the legacy
   settlement contract.
3. Install and initialize:

```bash
cd indexer
python -m venv .venv
. .venv/bin/activate
pip install -r requirements-dev.txt  # includes pytest
python -m pm_indexer init-db   # .env is loaded automatically
```

4. Run one sync, a continuous worker, or the API:

```bash
# backfill from cursor 0, then stop
python -m pm_indexer sync

# continuous ingestion
python -m pm_indexer sync --follow

# API; the default process also polls Mercury
python -m pm_indexer serve --port 8080
```

For production, run **one** sync writer and any number of API-only readers with
`START_POLLER=false`. The writer can be `sync --follow`; the API can be
`serve` with the poller disabled. Postgres is recommended; SQLite is only for
local work and tests.

## Environment

| Variable | Meaning |
| - | - |
| `MERCURY_BASE_URL` | `https://testnet.mercurydata.app/rest` or mainnet |
| `MERCURY_AUTH` | Full `Authorization` value, or bare JWT |
| `CLOB_CONTRACT_ID` | Deployed `prediction-market` contract |
| `DATABASE_URL` | `postgresql+psycopg://...`; default SQLite file |
| `MERCURY_START_CURSOR` | Backfill start when no cursor is stored |
| `MERCURY_PAGE_LIMIT` | Events per Mercury request (max 1000) |
| `POLL_INTERVAL_SECONDS` | Poller idle interval |
| `MERCURY_WEBHOOK_SECRET` | HMAC secret for `/webhooks/mercury` |
| `START_POLLER` | Set `false` for API-only replicas |
| `CORS_ORIGINS` | Comma-separated UI origins |

## Event decoding

Soroban `#[contractevent]` events use:

- `topics[0]` = snake_case event name (`order_placed`, `trade_matched`, …)
- `data` = a map of field names to ScVals

The decoder uses `stellar-sdk` `SCVal.from_xdr` + `to_native`, converts
`Address` objects to their public key, bytes32 market IDs to hex, and i128/u64
to Python integers. Unknown or malformed events are stored in `raw_events` and
marked processed rather than blocking the cursor.

For reference, the contract events are:

`market_created`, `split`, `merged`, `outcome_transferred`, `order_placed`,
`order_cancelled`, `trade_matched`, `complete_set_minted`,
`complete_set_merged`, `market_resolved`, `redeemed`, `paused_set`,
`resolver_set`, `trusted_relay_set`, `result_applied`.

## Projection rules

- `split`: owner +YES/+NO, market supply/collateral +amount.
- `merged`: the reverse.
- `order_placed` sell: the seller's free position is reduced immediately; shares
  are escrowed in the order.
- `order_placed` buy: no position change; USDC is escrowed on-chain.
- `trade_matched`: decrement both orders, credit the buyer's outcome balance.
  The seller already lost the escrowed shares at placement time.
- `order_cancelled`: return the cancelled remaining shares to the seller.
- `complete_set_minted` (buy YES + buy NO): decrement both orders; credit YES to
  the YES buyer and NO to the NO buyer; supply/collateral +amount.
- `complete_set_merged` (sell YES + sell NO): decrement both sell orders;
  supply/collateral −amount. The escrowed shares are burned; no free balance
  changes.
- `market_resolved` / `result_applied`: set `resolved` and `winning_outcome`.
- `redeemed`: zero the owner's balances and reduce supply/collateral by the
  payout.

`raw_events.id` is the Mercury cursor/id and the idempotency key. Ingestion is
single-transaction per event: raw row + projection + processed timestamp. A
replayed event is skipped.

## API

```text
GET  /health
GET  /markets
GET  /markets/{market_id}
GET  /markets/{market_id}/book?depth=20
GET  /markets/{market_id}/trades?limit=50
GET  /orders/{order_id}
GET  /positions/{market_id}/{owner}
POST /webhooks/mercury
```

Book status:

- `not_started` — market is open but there are no active orders
- `active` — at least one active order
- `closed` — `close_at` has passed
- `resolved` — result has arrived

Prices and share amounts are raw 7-decimal integers. `price_scale` is
`10_000_000`; divide by it for display.

Example:

```bash
curl "http://localhost:8080/markets/<market_id>/book"
```

## Webhooks

Create a Mercury webhook for the CLOB contract:

```bash
curl -X POST "$MERCURY_BASE_URL/webhooks/new" \
  -H "Authorization: Bearer <jwt>" \
  -H "Content-Type: application/json" \
  -d '{
    "webhook_endpoint": "https://your-host/webhooks/mercury",
    "contract_ids": ["<CLOB_CONTRACT_ID>"]
  }'
```

Store the returned secret in `MERCURY_WEBHOOK_SECRET`. The endpoint verifies
`X-Mercury-Signature` (HMAC-SHA256 hex over the raw body), then triggers a
**cursor pull**. It deliberately does not apply the webhook body directly, so
events stay ordered and idempotent. Polling remains the source of truth.

## Database

`init-db` creates:

- `raw_events` — Mercury event envelope, XDR, decoded name/payload
- `markets` — close time, resolution, supply/collateral
- `orders` — limit orders with remaining size and status
- `trades` — same-outcome executions
- `complete_sets` — buy/buy mint and sell/sell merge activity
- `positions` — free YES/NO balances per owner
- `sync_state` — Mercury cursor and last sync time

For production, add Alembic migrations before changing these tables. The current
schema is intentionally a first deployable projection, not a migration history.

## Tests

```bash
cd indexer
python -m pytest -q
```

16 tests cover:

- Soroban XDR decoding (map data, snake_case topics, malformed input)
- idempotent ingestion
- split/trade/cancel and complete-set mint projections
- resolve/redeem
- Mercury auth, cursor, and error handling
- cursor persistence across syncs
- book API (`not_started`, `active`, `resolved`)
- webhook HMAC

## Known limits

- Mercury Classic's documented event response does not include a ledger field.
  The schema accepts optional `ledger`/`ledger_closed_at` if Mercury supplies
  them; otherwise trades are ordered by Mercury event id and `created_at` is
  ingestion time. If exact ledger timestamps are required, enrich from
  `/txs/by-hash` or switch the raw source to Goldsky.
- No contract-view reconciler yet. Events are the source of truth; add a
  scheduled reconciliation job that reads `market()`, `order()` and
  `balance()` through Soroban RPC before going live with material money.
- One sync writer per database. The in-process lock is enough for a single
  process; use a Postgres advisory lock before running multiple writers.
- Whole-share CLOB only; the contract rejects non-whole-share orders.
