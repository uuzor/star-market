# CLOB indexer

Stellar-native indexer for `stellar/contracts/prediction-market`, plus the
read-only order-book API.

## Event source: Soroban RPC by default

The default source is Soroban RPC `getEvents`, filtered by `CLOB_CONTRACT_ID`.
It needs no Mercury account and no JWT. The cursor is a ledger sequence, and
the source keeps paging until the current head so a page boundary cannot skip
an event.

Mercury Classic remains an optional source for teams that already have access.
It is not on the critical path: the decoder, projections, API, reconciler,
matcher, and keeper all work with either source. Mercury webhooks are likewise
optional; direct RPC polling is the default.

```text
prediction-market events
        │
        ├── Soroban RPC getEvents (default)
        └── Mercury Classic REST (optional)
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

1. Deploy the CLOB and set `CLOB_CONTRACT_ID`. No Mercury signup is required
   for the default source.
2. Copy `.env.example` to `.env` and set `CLOB_CONTRACT_ID` and
   `SOROBAN_RPC_URL`. Leave `EVENT_SOURCE=soroban` unless you deliberately want
   Mercury.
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
# backfill from SOROBAN_START_LEDGER (or the lookback window), then stop
python -m pm_indexer sync

# continuous ingestion
python -m pm_indexer sync --follow

# API; the default process also polls the configured event source
python -m pm_indexer serve --port 8080

# compare projections with the contract and repair drift
python -m pm_indexer reconcile --market-id <market_id> --dry-run
python -m pm_indexer reconcile --all

# backfill ledger metadata for events ingested before enrichment was enabled
python -m pm_indexer enrich --limit 100

# curator/keeper: plan, then create CLOB markets and relay resolved results
python -m pm_indexer keeper --condition-id 0x<condition-id> --dry-run
python -m pm_indexer keeper --condition-id 0x<condition-id> --follow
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
| `EVENT_SOURCE` | `soroban` (default) or optional `mercury` |
| `CLOB_CONTRACT_ID` | Deployed `prediction-market` contract |
| `DATABASE_URL` | `postgresql+psycopg://...`; default SQLite file |
| `SOROBAN_RPC_URL` | Soroban RPC for events, contract views, and enrichment |
| `SOROBAN_START_LEDGER` | Explicit first ledger; `0` uses the lookback window |
| `SOROBAN_LOOKBACK_LEDGERS` | Initial lookback when no ledger cursor exists; defaults to 9,000 because public RPC event windows are ~10,000 ledgers |
| `SOROBAN_MAX_PAGES` | Max RPC pages per sync (reprocesses the last ledger on cap) |
| `SOROBAN_PAGE_LIMIT` / `MERCURY_PAGE_LIMIT` | Events per request (max 1000) |
| `POLL_INTERVAL_SECONDS` | Poller idle interval |
| `START_POLLER` | Set `false` for API-only replicas |
| `CORS_ORIGINS` | Comma-separated UI origins |
| `STELLAR_NETWORK_PASSPHRASE` | Network passphrase matching the RPC |
| `SYNC_LOCK_KEY` | Postgres advisory-lock key |
| `LEDGER_ENRICHMENT` | Mercury only: resolve tx hash to ledger/time |
| `MERCURY_BASE_URL` | Optional Mercury base URL |
| `MERCURY_AUTH` | Optional Mercury JWT/header |
| `MERCURY_START_CURSOR` | Optional Mercury backfill cursor |
| `MERCURY_WEBHOOK_SECRET` | Optional HMAC secret for `/webhooks/mercury` |
| `MATCHER_SECRET` | Optional funded key for the off-chain matcher; never commit |
| `MATCHER_INTERVAL_SECONDS` | Matcher follow-loop idle interval |
| `POLYGON_RPC_URL` | Polygon RPC for the relay, CTF reads, and keeper writes |
| `RELAY_ADDRESS` | Deployed `PolymarketResultRelay` |
| `CTF_ADDRESS` | Conditional Tokens contract |
| `AXELAR_GATEWAY_ID` | Stellar Axelar gateway used to confirm `message_approved` |
| `AXELAR_SOURCE_CHAIN` | Axelar chain key for the EVM source (`polygon` or `polygon-sepolia`) |
| `RELAY_START_BLOCK` | First block scanned when recovering a relay receipt |
| `RELAY_LOG_RANGE` | Maximum recent block range scanned when recovering a relay receipt |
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
`complete_set_merged`, `market_resolved`, `redeemed`, `refunded`, `betting_closed_early`,
`paused_set`, `resolver_set`, `trusted_relay_set`, `result_applied`.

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

`raw_events.id` is the idempotency key. Soroban RPC events use
`ledger * 1_000_000 + ordinal-within-ledger`; Mercury events use Mercury's
event id. Ingestion is single-transaction per event: raw row + projection +
processed timestamp. A replayed event is skipped.

The Soroban RPC source includes `ledger` and `ledger_closed_at`, so it needs no
enrichment pass. Mercury Classic's documented event response does not include a
ledger field. When Mercury is selected and `LEDGER_ENRICHMENT=true`, the service
calls Soroban RPC `getTransaction` for each new tx hash, caches the result, and
stores the metadata. Use `enrich` to backfill existing rows later.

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
   ├─ relayResult on Polygon (Axelar GMP message)
   ├─ read the message id and 43-byte payload from the relay receipt
   ├─ poll the Axelar gateway for message_approved
   └─ call the CLOB execute automatically
```

Run one pass or follow:

```bash
# one or more Polymarket condition ids
python -m pm_indexer keeper --condition-id 0xabc... --dry-run
python -m pm_indexer keeper --condition-id 0xabc...

# all ids from KEEPER_CONDITION_IDS
python -m pm_indexer keeper --follow

# also consume requests queued by the /create frontend form
python -m pm_indexer keeper --follow --from-queue
```

Rules:

- Fetches `conditionId`, `question`, `outcomes`, and `endDate` from Gamma.
- Direct CTF (V1) markets with 2–32 outcomes are accepted. The keeper reads
  `getOutcomeSlotCount` on Polygon and refuses to create a Stellar market when
  the condition is absent from the CTF (the V2/PositionManager case). V2
  metadata, `negRisk` markets, and ambiguous low-byte-zero ids are also rejected.
- `close_at = endDate - max(KEEPER_CLOSE_BUFFER_SECONDS, 24h)`, so the CLOB's
  24-hour close rule and the on-chain end-time guard both hold.
- `refund_after = endDate + KEEPER_REFUND_GRACE_SECONDS`; the CLOB requires
  exactly 7 days. The CLOB also requires `end_time` at least 72 hours and at
  most 330 days after creation, and `close_at + 24h <= end_time`.
- Creates the Stellar market first, then registers the Polygon relay market.
- Relays only after the Stellar `end_time`, and never after the refund window
  opens.
- After relay, stores the Axelar message id, source chain/address, and payload in
  `keeper-state.json`. If state is lost, it recovers the `ResultRelayed` receipt
  from Polygon logs starting at `RELAY_START_BLOCK`.
- Polls the Stellar gateway `is_message_approved` view. It reports
  `approval_pending` until the message is approved, then `execution_pending`
  until `end_time`, then calls `execute` on the CLOB. If delivery is still not
  approved after `RELAY_RETRY_DELAY` (1 hour), it resends `relayResult` and
  replaces the stored message. `is_message_executed` prevents duplicate
  delivery after a restart.
- A result that is not delivered before `refund_after` is reported as skipped;
  refunds remain the fallback.
- On-chain checks are idempotent even if `keeper-state.json` is lost.
- Failures use bounded exponential retry and POST to `KEEPER_ALERT_WEBHOOK`.
- Use dedicated funded keys. The config falls back to `EVM_PRIVATE_KEY` and
  `STELLAR_SECRET` only for local operation.

The keeper is not the UI and does not place orders. It also does not configure
the CLOB `propose_trusted_relay` / `execute_trusted_relay_change`; that remains
an owner setup step.

## API

```text
GET  /health
GET  /settlements?limit=100&offset=0
GET  /markets
GET  /markets/{market_id}
GET  /markets/{market_id}/book?depth=20
GET  /markets/{market_id}/trades?limit=50
GET  /markets/{market_id}/orders?owner=&status=open&limit=100
GET  /markets/{market_id}/activity?limit=50
GET  /trades/recent?limit=50
GET  /orders/{order_id}
GET  /positions/{market_id}/{owner}
POST /curator/preview
POST /curator/requests
GET  /curator/requests/{condition_id}
POST /webhooks/mercury
```

`/settlements` is the public lifecycle ledger. It returns one row per indexed
market plus any curator request that has not been indexed yet, newest first.
Rows carry `stage` (`queued`, `created`, `open`, `closed`, `relayed`,
`approval_pending`, `execution_pending`, `executed`, `delivered`, `resolved`,
`refundable`, or `error`) and the transaction hashes that are actually stored:
Stellar `creation_tx`, Polygon `relay_tx`, the Axelar `message_id`, Stellar
`execution_tx` from the keeper's `execute`, Stellar `delivery_tx` from
`result_applied`, and `resolve_tx` from `market_resolved`. Relay registration on
Polygon is not indexed and is intentionally omitted.

The curator endpoints back the `/create` form. `preview` resolves a Polymarket
URL or condition id through Gamma, applies the direct-CTF/close-lead/refund
policy, and verifies `2 <= getOutcomeSlotCount <= 32` on Polygon. `POST
/curator/requests` queues an eligible condition for
`pm_indexer keeper --from-queue`; the status endpoint reports `queued`,
`created`, `ready`, `relayed`, `relay_retried`, `approval_pending`,
`execution_pending`, `executed`, or `error`.

Book status:

- `not_started` — market is open but there are no active orders
- `active` — at least one active order
- `paused` — the contract is globally paused
- `closed` — `close_at` has passed
- `refundable` — `refund_after` has passed without a result
- `resolved` — result has arrived

`/markets` includes `outcome_count`, `supplies`, `paused`, metadata, total/24h volume,
`trade_count`, `traders`, `holders`, liquidity/depth, open interest,
per-outcome stats, `last_price`, `last_outcome`, and a compact YES-price
`history`. `last_outcome` lets a binary client convert a NO trade back to a YES
price. Prices and share amounts are raw 7-decimal integers. `price_scale` is
`10_000_000`; divide by it for display.

Example:

```bash
curl "http://localhost:8080/markets/<market_id>/book"
```

## Optional Mercury webhooks

With `EVENT_SOURCE=soroban`, skip this section. If using Mercury, create a
webhook for the CLOB contract:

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
- `markets` — outcome count, close/end/refund times, supplies/collateral, metadata anchor
- `orders` — limit orders with remaining size and status
- `trades` — same-outcome executions
- `complete_sets` — buy/buy mint and sell/sell merge activity
- `positions` — free per-outcome balances per owner
- `market_metadata` — metadata hash/URI plus optional Gamma title/tags/images
- `sync_state` — event-source cursor and last sync time

For production, add Alembic migrations before changing these tables. The current
schema is intentionally a first deployable projection, not a migration history.

## Tests

```bash
cd indexer
python -m pytest -q
```

67 tests cover:

- Soroban XDR decoding (map data, snake_case topics, malformed input)
- idempotent ingestion
- split/trade/cancel and complete-set mint projections
- resolve/redeem
- direct Soroban `getEvents` mapping, ledger cursor, pagination, and empty-head handling
- optional Mercury auth, cursor, and error handling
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

The service is implemented and tested. CLOB v7 is deployed on Stellar testnet at
`CCTWQIE2IK2BZ25N7UHW5ELZC4J26CZ2QV4MP2DHVESE3QE7O24UTDVA` with Circle's official
testnet USDC as collateral. The v6 CLOB remains deployed for old markets. Direct
Soroban RPC ingestion is verified live: it decoded the v7 `market_created`,
`split`, `merge`, and `trusted_relay_set` events without a Mercury JWT. The older
v4, v5, and v6 contracts remain historical. Mercury remains optional and
unconfigured here, so Mercury webhooks remain unverified.

The earlier v4 keeper run fetched a real Gamma market, created the matching
CLOB market, and registered the condition on the Amoy relay. For the v6
migration, both Gamma conditions were recreated and registered directly on the
new CLOB and relay. Both v6 markets close on 2026-12-28 14:00 UTC. The Amoy mock
CTF result is pre-seeded as NO to exercise the time-gated settlement path; the
real Gamma outcome is not known yet. The keeper's early-result guard still
rejects delivery before `end_time`, so the first possible Axelar relay is after
the market ends and before the refund window. Once Axelar approves the message,
the same keeper process calls the CLOB `execute`; no manual step is needed.

Current live testnet wiring:

| Item | Address |
| - | - |
| CLOB v7 | `CCTWQIE2IK2BZ25N7UHW5ELZC4J26CZ2QV4MP2DHVESE3QE7O24UTDVA` |
| CLOB trusted relay (`polygon-sepolia`) | `0xAaf09aCEBB9bAa77A3B518D2f331438624D0EBC3` |
| Amoy relay (v7 destination) | `0xAaf09aCEBB9bAa77A3B518D2f331438624D0EBC3` |
| Amoy mock CTF | `0x79e32C683087e7196aFC94283818deE4D5e5415d` |
| v6 keeper condition (legacy) | `0x010959a0dc02a26610038d024375095c9d5c9b6e5727333f2eb57020263007b3` |

The v7 relay targets CLOB v7 directly. The old relay remains for v6 markets.
No v7 Gamma condition is registered in the local keeper config yet; the smoke
market above is the only v7 market.

The older relays `0x7002Bd2060C8829d659ddE0d6254293624f3855C`,
`0x0B08fb089cC8FE3deFd7A69df2DCd5c14FE8B7E8`, and
`0x5ca0f5434d3Bb843FF080cD162A7cD2fB34b0428` target the legacy settlement and
earlier CLOBs. Do not use them for CLOB v7 markets.

## Known limits

- Soroban RPC event retention is provider-dependent. Set `SOROBAN_START_LEDGER`
  within the provider's retained range; for older history run your own Soroban
  RPC or use Mercury.
- Mercury Classic's event response does not include a ledger field when that
  optional source is used. `LEDGER_ENRICHMENT=true` resolves it through RPC.
- The reconciler repairs indexed markets, orders, and positions. It does not
  discover orders that never produced an event; use the deployment/backfill
  path for a complete initial state.
- One sync writer per database. Postgres uses a session advisory lock; SQLite
  relies on the process-local lock.
- Fractional CLOB amounts down to one stroop; costs use floor division.
