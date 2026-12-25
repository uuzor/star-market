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

4. Run one sync, a continuous worker, the API, or a reconciliation pass:

```bash
# backfill from cursor 0, then stop
python -m pm_indexer sync

# continuous ingestion
python -m pm_indexer sync --follow

# API; the default process also polls Mercury
python -m pm_indexer serve --port 8080

# compare projections with the contract and repair drift
python -m pm_indexer reconcile --market-id <market_id> --dry-run
python -m pm_indexer reconcile --all

# backfill ledger metadata for events ingested before enrichment was enabled
python -m pm_indexer enrich --limit 100
```

For production, run **one** sync writer and any number of API-only readers with
`START_POLLER=false`. The writer can be `sync --follow`; the API can be
`serve` with the poller disabled. Postgres is recommended; SQLite is only for
local work and tests. On Postgres, `sync_once` takes
`pg_try_advisory_lock(SYNC_LOCK_KEY)` so a second writer skips the cycle instead
of advancing the same cursor.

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
| `SOROBAN_RPC_URL` | Soroban RPC for contract views and ledger enrichment |
| `STELLAR_NETWORK_PASSPHRASE` | Network passphrase matching the RPC |
| `SYNC_LOCK_KEY` | Postgres advisory-lock key |
| `LEDGER_ENRICHMENT` | Resolve tx hashes to ledger/time via `getTransaction` |
| `MATCHER_SECRET` | Optional funded key for the off-chain matcher; never commit |
| `MATCHER_INTERVAL_SECONDS` | Matcher follow-loop idle interval |
| `POLYGON_RPC_URL` | Polygon RPC for the relay, CTF reads, and keeper writes |
| `RELAY_ADDRESS` | Deployed `PolymarketResultRelay` |
| `CTF_ADDRESS` | Conditional Tokens contract |
| `KEEPER_EVM_PRIVATE_KEY` | Dedicated Polygon keeper account |
| `KEEPER_STELLAR_SECRET` | Dedicated Stellar CLOB owner account |
| `KEEPER_CONDITION_IDS` | Comma-separated Polymarket condition IDs |
| `GAMMA_API_URL` | Polymarket Gamma API base |
| `KEEPER_CLOSE_BUFFER_SECONDS` | Close this long before Gamma `endDate` |
| `KEEPER_REFUND_GRACE_SECONDS` | Refund delay; minimum 7 days |
| `KEEPER_MIN_CLOSE_DELAY_SECONDS` | Minimum lead; minimum 24 hours |
| `KEEPER_RELAY_GAS_WEI` | Native gas value sent with `relayResult` |
| `KEEPER_STATE_PATH` | Retry/audit JSON file |
| `KEEPER_ALERT_WEBHOOK` | Generic JSON alert webhook |
| `KEEPER_INTERVAL_SECONDS` | Follow-loop idle interval |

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
`complete_set_merged`, `market_resolved`, `redeemed`, `refunded`, `paused_set`,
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
- `redeemed` / `refunded`: zero the owner's balances and reduce
  supply/collateral by the payout.

`raw_events.id` is the Mercury cursor/id and the idempotency key. Ingestion is
single-transaction per event: raw row + projection + processed timestamp. A
replayed event is skipped.

Mercury Classic does not include a ledger in its documented event response.
When `LEDGER_ENRICHMENT=true`, the service calls Soroban RPC `getTransaction`
for each new tx hash, caches the result, and stores `ledger` and
`ledger_closed_at`. If RPC is unavailable the event still ingests with null
ledger metadata; trade history falls back to Mercury event ID and ingestion
time. Set `LEDGER_ENRICHMENT=false` for a pure Mercury backfill when RPC calls
would be too expensive. Use `enrich` to backfill existing rows later.

## Reconciliation

The indexer is event-sourced, but the contract is the source of truth. Run:

```bash
python -m pm_indexer reconcile --market-id <hex_market_id> --dry-run
python -m pm_indexer reconcile --market-id <hex_market_id>
python -m pm_indexer reconcile --all
```

The reconciler calls `market(market_id)`, `order(order_id)`, and
`balance(market_id, outcome, owner)` through Soroban RPC
`simulateTransaction`, compares them with Postgres, and repairs close time,
resolution, supplies, collateral, order remaining/status, and position
balances. `--dry-run` prints the diff without writing. It checks indexed
orders/positions; it does not discover orders that never produced an event.

## Optional off-chain matcher

The contract intentionally exposes permissionless match calls. If you want a
keeper to pair crossing orders, run the optional matcher with a dedicated
funded Stellar account:

```bash
# one pass over all open indexed markets
python -m pm_indexer match

# one market only
python -m pm_indexer match --market-id <hex_market_id>

# keep looking for new crossings
python -m pm_indexer match --follow
```

It reads open orders from Postgres, picks one best crossing per market, and
submits `match_orders`, `match_buy_orders`, or `match_sell_orders`. It never
holds user funds and needs no operator key in the contract. The submitter pays
network fees and must be funded. A transaction can fail if the book moved after
the plan was built; failures are returned per market and the next pass
re-plans. Use `MATCHER_SECRET`; do not reuse the contract owner key.

## Keeper/curator

`pm_indexer/keeper.py` closes the loop from Polymarket metadata to a Stellar
market and back to resolution:

```text
Gamma conditionId
   ├─ create CLOB market on Stellar (close_at, refund_after)
   ├─ register the CTF condition on the Polygon relay
   ├─ watch CTF payoutDenominator / payoutNumerators
   └─ relayResult on Polygon → Axelar → CLOB execute
```

Run one pass or follow:

```bash
# one or more Polymarket condition ids
python -m pm_indexer keeper --condition-id 0xabc... --dry-run
python -m pm_indexer keeper --condition-id 0xabc...

# all ids from KEEPER_CONDITION_IDS
python -m pm_indexer keeper --follow
```

Rules:

- Fetches `conditionId`, `question`, `outcomes`, and `endDate` from Gamma.
- Only binary CTF (V1) markets are accepted. V2/PositionManager markets and
  `negRisk` markets are rejected; ambiguous low-byte-zero ids without a Gamma
  `version` are also rejected.
- `close_at = endDate - KEEPER_CLOSE_BUFFER_SECONDS`, and the CLOB still
  enforces a 24-hour minimum close delay.
- `refund_after = close_at + KEEPER_REFUND_GRACE_SECONDS`; the CLOB requires at
  least 7 days.
- Creates the Stellar market first, then registers the Polygon relay market.
- Relays only after `close_at`, and never after the refund window opens.
- On-chain checks are idempotent even if `keeper-state.json` is lost.
- Failures use bounded exponential retry and POST to `KEEPER_ALERT_WEBHOOK`.
- Use dedicated funded keys. The config falls back to `EVM_PRIVATE_KEY` and
  `STELLAR_SECRET` only for local operation.

The keeper is not the UI and does not place orders. It also does not configure
the CLOB `set_trusted_relay`; that remains an owner setup step.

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
- `refundable` — `refund_after` has passed without a result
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
- `markets` — close time, refund deadline, resolution, supply/collateral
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

44 tests cover:

- Soroban XDR decoding (map data, snake_case topics, malformed input)
- idempotent ingestion
- split/trade/cancel and complete-set mint projections
- resolve/redeem
- Mercury auth, cursor, and error handling
- cursor persistence across syncs
- book API (`not_started`, `active`, `resolved`)
- webhook HMAC
- contract-view reconciler (market/order/position drift, dry-run)
- Postgres advisory lock acquisition and contention
- Soroban RPC view calls, `getTransaction` ledger enrichment, and backfill
- matcher planning for same-outcome, complete-set mint/merge, self-trade guards,
  and Soroban call construction
- keeper Gamma parsing, Stellar/relay sequencing, early/late-result guards,
  idempotence, on-chain recovery, retry backoff, and alerts

## Live status

The service is implemented and tested. The CLOB is deployed on Stellar testnet
and the indexer was exercised against it for fractional matching. Mercury is not
configured in this workspace, so live event ingestion and webhooks remain
unverified. A keeper `--dry-run` fetched a live Gamma market and planned
`close_at=1798775940`, `refund_after=1799380740` without writing. A live Polygon
relay/CTF run still needs funded keeper keys and a relay registration.

## Known limits

- Mercury Classic's documented event response does not include a ledger field.
  `LEDGER_ENRICHMENT=true` resolves it through Soroban RPC and caches the tx
  metadata; if RPC is unavailable, trades fall back to Mercury event ID and
  ingestion time.
- The reconciler repairs indexed markets, orders, and positions. It does not
  discover orders that never produced an event; use the deployment/backfill
  path for a complete initial state.
- One sync writer per database. Postgres uses a session advisory lock; SQLite
  relies on the process-local lock.
- Fractional CLOB amounts down to one stroop; costs use floor division.
