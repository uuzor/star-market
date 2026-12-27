# Frontend implementation: real data first, documented preview data otherwise

This document turns the frontend data review into an implementation plan for
`polymarket-clone/`.

The rule is:

- Wire every value that already has a real source: Stellar CLOB, Polygon relay,
  Axelar settlement API, Gamma, and the connected Stellar wallet.
- Keep a small, explicitly isolated preview layer only for data with no real
  source yet.
- Every preview value must have a documented fix, a visible `Preview` label,
  and a clear removal path.
- Never invent a price, balance, position, transaction, or settlement state.
  If a real value is unavailable, show an empty state or a dash.

## Status at a glance

| Area | Now | Source or preview fix |
| - | - | - |
| Market lifecycle | Wire | Stellar CLOB + indexer |
| Market title, image, tags, description | Wire | Gamma, then backend metadata cache |
| Outcome labels and reference prices | Wire | Gamma outcomes/outcomePrices |
| CLOB price, book, depth, spread | Wire | `/markets/{id}/book` |
| Trades and activity | Wire | `/activity`, `/markets/{id}/activity` |
| Positions and open orders | Wire | `/positions`, `/markets/{id}/orders` |
| Cash balance | Wire | USDC SAC via wallet |
| Order placement, matching, cancel, redeem, refund | Wire | CLOB + Freighter |
| Settlement ledger and create-market flow | Wire | `/settlements`, `/curator/*` |
| Average entry price, P&L, equity curve | Preview | Add cost-basis projection + snapshots |
| Comments, likes | Preview | Add comments service |
| Trader names and avatars | Preview | Add address profile registry |
| Leaderboard | Preview | Add indexer aggregation |
| Daily reward pool and estimated reward | Preview | Add reward source; use Gamma spread/min size where real |
| `breaking`, `cadence` | Preview | Add editorial source or remove |
| Deposit, withdraw | Preview | Implement CCTP path |

## 1. What is real today

### Stellar CLOB

The contract already exposes:

- market id, outcome count, close time, end time, refund time
- supplies, collateral, resolved flag, winning outcome
- resting orders with owner, outcome, side, price, remaining, escrow, active
- matched trades with order ids, outcome, price, amount
- per-owner outcome balances
- `redeem` and `refund` entrypoints
- `place_order`, `match_orders`, `cancel_order`
- `close_betting_early`
- result delivery through Axelar `execute`

### Polygon relay and Axelar

The settlement pipeline already exposes:

- `ResultRelayed` outcome and payload
- relay transaction hash
- Axelar message id, source chain, source address
- gateway `is_message_approved` / `is_message_executed`
- keeper `approval_pending`, `execution_pending`, `executed`
- Stellar `result_applied` and `market_resolved` events
- `/settlements` fields: `stage`, `creation_tx`, `relay_tx`, `message_id`,
  `execution_tx`, `delivery_tx`, `resolve_tx`, `settled_via`,
  `winning_outcome`

### Indexer API

Real endpoints:

```text
GET  /markets
GET  /markets/{market_id}
GET  /markets/{market_id}/book
GET  /markets/{market_id}/orders
GET  /markets/{market_id}/activity
GET  /markets/{market_id}/trades
GET  /markets/{market_id}/holders
GET  /markets/{market_id}/history
GET  /positions/{market_id}/{owner}
GET  /activity
GET  /trades/recent
GET  /settlements
POST /curator/preview
POST /curator/requests
GET  /curator/requests/{condition_id}
```

### Gamma

Gamma currently returns almost all discovery metadata the clone renders:

- question, description, slug
- outcomes and outcome prices
- image and icon
- tags
- volume and liquidity
- best bid, best ask, last trade price, spread
- one-day price change
- event-level 24h volume, open interest, comment count
- reward max spread and reward min size
- featured and new flags

The production fix is still a backend metadata cache. Until that exists, the
frontend may fetch Gamma directly as the old real frontend did.

### Wallet

Freighter connection is real in the clone. The missing wallet data is:

- USDC SAC balance
- owner balance display
- transaction signing for CLOB orders
- trustline state

The old real frontend already has working implementations in
`frontend/src/lib/stellar.ts` and `frontend/src/lib/clob.ts`. Port those instead
of rewriting them.

## 2. Current clone state

The clone is currently a preview UI:

- `App.tsx` seeds `markets`, `positions`, `openOrders`, and `activity` from
  `src/data/mockMarkets.ts`.
- `handleExecuteTrade` mutates local state; it does not call the CLOB.
- `OrderBookPanel` calls `buildOrderBook()` locally.
- `TradePanel` uses `outcome.probability` as the execution price.
- Portfolio balances and equity history are local.
- `RanksView` imports `LEADERBOARD_ENTRIES`.
- `RewardsView` relies on preview reward fields and a hard-coded estimated
  reward.
- Comments, holders, and activity are local data.
- There is no settlement page and no create-market flow.

This is the exact surface that must be split into `live`, `derived`, and
`preview`.

## 3. Data status contract

Add a small explicit status model to the frontend:

```ts
type DataStatus = 'live' | 'derived' | 'preview';
```

- `live`: directly from API, Gamma, contract, or wallet.
- `derived`: calculated from live data using a documented formula.
- `preview`: no real source yet. Must render a `Preview` badge.

Do not silently mix preview data into live market objects. Keep preview fields
in a separate adapter or a `preview` object so they can be removed cleanly.

## 4. Wire now: market discovery

### Source strategy

1. `GET /markets` supplies market identity and on-chain lifecycle.
2. Gamma supplies content: title, description, slug, outcomes, images, tags,
   resolution source, and reference prices.
3. If Gamma fails, show the condition id and an explicit metadata-unavailable
   state. Do not invent a title.

### Field mapping

| UI field | Source | Rule |
| - | - | - |
| `market.id` | API `market_id` | 64 lowercase hex, no `0x` required |
| `conditionId` | API `metadata.condition_id` or `0x` + market id | preserve for create/settlement links |
| `title` | Gamma `question`, then API `metadata.title`, then `CuratorRequest.question` | last fallback is truncated condition id, never fake prose |
| `slug` | Gamma `slug` or event slug | fallback to market id |
| `type` | API `outcome_count` | `binary` when 2, otherwise `multi` |
| `category` | Gamma tags | use the old `categoryFor` rule until backend category exists |
| `tags` | Gamma tags | labels and slugs, deduplicated |
| `imageUrl` | Gamma `image` | fallback to a generated monogram |
| `iconMonogram` / colors | UI derivation | deterministic from title/category; not market data |
| `endDate` | API `end_time` | Unix seconds to localized string |
| `closeAt` | API `close_at` | display separately from end time |
| `createdAt` | API `created_at` | ISO timestamp |
| `volumeTotal` | API `volume` | on-chain CLOB volume, not Gamma volume |
| `volume24h` | API `volume_24h` | on-chain trailing 24h |
| `liquidity` | API `liquidity` | derived from resting book |
| `rules` / description | Gamma `description` | keep source text; no rewrite |
| `resolutionSource` | Gamma `resolutionSource`, then description | label as source |
| `commentCount` | Gamma event `commentCount` | count is real; comment bodies may still be preview |
| `featured` | Gamma `featured` | real |
| `isNew` | API `created_at` / Gamma `new` | derived |
| `breaking` | no source | preview until editorial source exists |
| `cadence` | no source | omit |

### Outcome mapping

Gamma outcome order maps to contract outcome indexes for direct CTF markets.
Validate that `outcomes.length === outcome_count`; if not, show an
outcome-label-unavailable state instead of guessing.

For each outcome:

| UI field | Source |
| - | - |
| `id` | outcome index as string |
| `label` | Gamma outcomes[index] |
| `probability` | CLOB best bid/ask midpoint, then last trade, then Gamma `outcomePrices[index]` |
| `change24h` | Gamma one-day change where available; otherwise derived from trade history |
| `volume` | API `outcomes[index].volume` |
| `color` | UI derivation |

`probability` is a display value. It must not be used as an order price when a
book exists. Orders use best ask/bid.

### Probability fallback rule

Use this order:

1. CLOB book midpoint if both sides exist.
2. Last CLOB trade.
3. Gamma reference price, labeled `Polymarket reference`.
4. No value; disable trading and show `No book`.

Never default to 50 and call it real.

## 5. Wire now: order book and market detail

Replace `buildOrderBook()` with `GET /markets/{id}/book`.

### Unit conversion

```ts
const PRICE_SCALE = 10_000_000;
const RAW_PRICE_PER_CENT = 100_000;

priceCents = rawPrice / RAW_PRICE_PER_CENT;
shares = rawAmount / PRICE_SCALE;
usd = priceCents / 100 * shares;
```

### Book mapping

- `bids` and `asks` are returned raw.
- Convert every level to cents and shares.
- Compute cumulative `total` in USD client-side.
- Sort asks ascending for display, bids descending.
- Spread = best ask - best bid.
- Last price = API `last_trade.price` converted to cents.
- If a side is empty, render an empty side. Do not generate depth.

### Component changes

- `OrderBookPanel`: accept a real `OrderBook` prop or fetch hook. Remove
  `buildOrderBook` import.
- `MarketDetail`: derive active outcome probability from the real book.
- `TradePanel`: buy limit starts at best ask; sell limit starts at best bid;
  no book disables the buy/sell buttons.
- Quick trade: use best ask for a buy; never use the chart probability.

## 6. Wire now: trading

Port the old working CLOB module:

```text
frontend/src/lib/clob.ts   -> polymarket-clone/src/lib/clob.ts
frontend/src/lib/stellar.ts -> polymarket-clone/src/lib/stellar.ts
```

Required calls:

- `split` only if the product exposes minting complete sets
- `merge` only if the product exposes merging
- `place_order(owner, market, outcome, side, priceRaw, amountRaw)`
- `match_orders(buyOrderId, sellOrderId, amountRaw)`
- `cancel_order(owner, orderId)`
- `redeem(owner, market)`
- `refund(owner, market)`

After every successful transaction:

1. Refresh the market.
2. Refresh the book.
3. Refresh the owner position.
4. Refresh owner orders.
5. Refresh activity.

### Order-side terminology

Use separate names for two different concepts:

- `tradeSide`: `buy | sell` — maps to contract side 0/1.
- `outcome`: numeric index — maps to the market outcome.

The clone currently uses `side: 'Yes' | 'No'` for both. That is incorrect for
multi-outcome markets.

For binary markets:

- Yes = outcome 0
- No = outcome 1

For multi-outcome markets:

- Each row is one contract outcome.
- There is no separate "No" token for a given outcome.
- Show one Buy action per outcome, or define a deliberate complement strategy.
- Do not send "Buy No" as an outcome that does not exist.

This is a P0 correctness fix in `MarketDetail` and `TradePanel`.

### Expiration

The CLOB order struct has no expiration. Use GTC only. Remove `End of Day` from
`OpenOrder` and `TradePanel`, or mark it unsupported. Do not store a fake
expiration.

## 7. Wire now: positions, orders, and wallet balance

### Market-level data

- Position: `GET /positions/{market_id}/{owner}`.
- Owner orders: `GET /markets/{market_id}/orders?owner=...&status=open`.
- USDC balance: old `fetchUsdcBalance(address)` against the USDC SAC.
- Trustline: old `hasUsdcTrustline` / `addUsdcTrustline`.

### Portfolio data temporarily

Until aggregate endpoints exist, fetch per market:

```text
GET /markets
  -> for each market:
     GET /positions/{market_id}/{owner}
     GET /markets/{market_id}/orders?owner=...
```

This is acceptable for the current three testnet markets, but document the N+1
cost. The backend fix is:

```text
GET /positions?owner=...
GET /orders?owner=...
GET /portfolio/{owner}
```

### Position fields

| UI field | Status |
| - | - |
| `marketId`, `outcomeId`, `shares` | live from API |
| `currentPrice` | derived from best bid/ask or last trade |
| `marketTitle`, `marketImage` | live from market metadata join |
| `avgPrice` | preview until cost basis exists |
| `value` | derived from shares × current price |
| `pnl` | preview until cost basis exists |

Do not label a computed current value as P&L. P&L requires cost basis.

### Backend fix for cost basis

Add an indexer position-cost projection:

- consume `trade_matched`, `split`, `merge`, and transfer events
- maintain weighted-average cost per owner/market/outcome
- expose `avg_price`, `cost_basis`, `realized_pnl`, `unrealized_pnl`
- include resolution and redemption effects

Alternatively compute the same values from an owner-scoped fill ledger. Do not
approximate average price from the current book.

## 8. Wire now: activity

Use `/markets/{id}/activity` for the market lower tab and `/activity` for the
global activity view.

| UI field | Rule |
| - | - |
| `trader` | buyer or seller address, shortened |
| `initials` / `avatarBg` | deterministic from address |
| `action` | `bought` for buyer, `sold` for seller |
| `side` / `outcomeLabel` | outcome index mapped to Gamma label |
| `price` | raw price / 100000 |
| `shares` | raw amount / 1e7 |
| `amount` | price × shares |
| `timestamp` | API `at` |
| `isMine` | compare address to buyer/seller |

Trader profile names and avatars are a later profile service. Until then, show
a shortened address and a deterministic monogram. That is real identity data,
not fake identity data.

## 9. Wire now: settlement and create flows

### Settlement ledger

Port the old `frontend/src/pages/SettlementsPage.tsx` and update it for the new
bridge fields:

- `message_id`
- `execution_tx`
- `approval_pending`
- `execution_pending`
- `executed`

Update the old `ApiSettlement` interface, which currently stops at
`relay_tx`/`delivery_tx`.

Add a visual step for:

1. Created on Stellar
2. Betting closed
3. Result relayed on Polygon
4. Axelar approved
5. Executed on Stellar
6. Resolved/delivered
7. Refundable, if no result

Keep explorer links:

- Stellar: `https://stellar.expert/explorer/testnet/tx/...`
- Amoy: `https://amoy.polygonscan.com/tx/...`

### Create-market flow

Port `CreateMarketPage` and its API calls:

- `POST /curator/preview`
- `POST /curator/requests`
- `GET /curator/requests/{condition_id}`

Add the new pending statuses to the status copy. Poll until `created`, `ready`,
`relayed`, `approval_pending`, `execution_pending`, `executed`, or `error`.

### Settlement persistence gap

`/settlements` currently joins `CuratorRequest` rows. Keeper data for markets
created with `keeper --condition-id` stays in `keeper-state.json`. Those markets
will show `relay_tx`, `message_id`, and `execution_tx` as null.

Backend fix:

- persist keeper transitions in a database table, or
- upsert a `CuratorRequest` row for every keeper market, or
- expose a keeper-state read API and merge it into `/settlements`

Do this before presenting the settlement ledger as complete.

## 10. Preview data we are keeping for now

These are explicitly allowed to remain mock, but only behind a `Preview`
boundary.

| ID | Preview data | Current location | Fix |
| - | - | - | - |
| MOCK-1 | Comment bodies and likes | `MarketComment` in `mockMarkets.ts` / `App.tsx` handlers | Add comments API + storage; authenticate owner; add moderation; keep Gamma `commentCount` as the real count |
| MOCK-2 | Trader display names and avatars | `TopHolder`, `TradeActivity`, `MarketComment` | Add address profile registry or display only shortened addresses |
| MOCK-3 | Leaderboard profit, win rate, volume | `LEADERBOARD_ENTRIES` / `RanksView` | Add indexer leaderboard aggregation; needs cost basis + resolutions |
| MOCK-4 | Daily reward pool and “your estimated today” | `RewardsView` | Use Gamma `rewardsMaxSpread`/`rewardsMinSize` now; daily pool needs product/reward source; remove hard-coded `$42.80` |
| MOCK-5 | Average entry price, P&L, equity curve | `Position.avgPrice`, `PortfolioView.equityHistory` | Add cost-basis projection and portfolio snapshots |
| MOCK-6 | `breaking`, editorial `featured`, `cadence` | `MarketCard`, `MarketsHome` | Use Gamma `featured` and `new` where real; add editorial source for breaking/cadence or remove |
| MOCK-7 | Deposit / withdraw demo funds | `FundsModal`, `handleFundsConfirm` | Implement CCTP deposit flow; remember CCTP USDC is 6 decimals and Stellar USDC is 7 |
| MOCK-8 | Holder average price | `TopHolder.avgPrice` | Use the same cost-basis projection as portfolio |
| MOCK-9 | Demo email auth | `AuthModal` | Remove it; Freighter wallet is the real identity |

### Preview UI rules

- Every preview section gets a small `Preview` badge.
- Preview values never feed live orders, balances, or settlement decisions.
- Preview data is not persisted as if it were live.
- `mockMarkets.ts` must not be imported by live market, book, position, order,
  trade, or settlement components after the wiring phases.
- Keep `mockMarkets.ts` only for the undocumented preview IDs above, or move
  them to `src/data/preview.ts`.

## 11. Backend work required by this frontend

These are not frontend-only fixes.

1. **Metadata cache and backfill**
   - Populate `MarketMetadata` from Gamma.
   - Store title, slug, description, category, tags, outcomes, image, icon,
     source URL, resolution source, event-level 24h volume/liquidity, comment
     count, reward config.
   - Join it in `/markets` and `/markets/{id}`.
   - Make `metadata_uri` dereferenceable to a structured document, or document
     that Gamma remains the content source.

2. **Outcome labels in `/markets`**
   - `/markets` currently returns outcome index, price, volume, book, holders.
   - Add labels from Gamma / metadata.

3. **Early close projection**
   - `betting_closed_early` is decoded but ignored by the projector.
   - Update `Market.close_at` from `closed_at` and expose it in API.
   - Without this, the UI says a market is open after the owner closed it.

4. **Keeper settlement persistence**
   - Persist relay/message/execution state in DB.
   - `/settlements` must not depend on `CuratorRequest` existing.

5. **Portfolio aggregate and cost basis**
   - Add owner-scoped positions/orders endpoints.
   - Add weighted-average cost basis and realized/unrealized P&L.

6. **USDC balance endpoint or documented direct RPC access**
   - Direct wallet read is fine for a non-custodial app, but the frontend must
     handle RPC failure explicitly.

7. **Comments service**
   - Tables, API, auth, moderation, likes. Do not use a mock array once real
     money is involved.

8. **Leaderboard and reward source**
   - Neither is in the contract.
   - Add indexer aggregation or remove the views.

9. **CCTP deposit**
   - Not part of the current bridge.
   - Keep deposit mock/disabled until the 6-to-7 decimal deposit path is built.

## 12. Files and modules to add/change

### Add

```text
polymarket-clone/src/lib/api.ts
polymarket-clone/src/lib/clob.ts
polymarket-clone/src/lib/stellar.ts
polymarket-clone/src/lib/adapters.ts
polymarket-clone/src/hooks/useMarkets.ts
polymarket-clone/src/hooks/useMarketBook.ts
polymarket-clone/src/hooks/usePortfolio.ts
polymarket-clone/src/hooks/useSettlement.ts
polymarket-clone/src/components/PreviewBadge.tsx
polymarket-clone/src/pages/CreateMarketView.tsx
polymarket-clone/src/pages/SettlementsView.tsx
```

### Change

```text
polymarket-clone/src/App.tsx
polymarket-clone/src/types.ts
polymarket-clone/src/components/Header.tsx
polymarket-clone/src/components/MarketsHome.tsx
polymarket-clone/src/components/MarketCard.tsx
polymarket-clone/src/components/MarketDetail.tsx
polymarket-clone/src/components/OrderBookPanel.tsx
polymarket-clone/src/components/TradePanel.tsx
polymarket-clone/src/components/PortfolioView.tsx
polymarket-clone/src/components/ActivityView.tsx
polymarket-clone/src/components/RewardsView.tsx
polymarket-clone/src/components/RanksView.tsx
polymarket-clone/src/components/AccountModals.tsx
polymarket-clone/src/wallet/StellarWallet.tsx
```

### Environment

Add to `polymarket-clone/.env.example`:

```text
VITE_API_BASE_URL=http://localhost:8080
VITE_GAMMA_API_URL=https://gamma-api.polymarket.com
VITE_SOROBAN_RPC_URL=https://soroban-testnet.stellar.org
VITE_CLOB_CONTRACT_ID=CCTWQIE2IK2BZ25N7UHW5ELZC4J26CZ2QV4MP2DHVESE3QE7O24UTDVA
VITE_USDC_CONTRACT_ID=CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA
```

Also add the clone origin to the indexer `CORS_ORIGINS`, for example
`http://localhost:3000`.

If the clone uses `/api` as its base, add a Vite dev proxy to the indexer.
Otherwise set `VITE_API_BASE_URL` to the indexer origin.

## 13. Implementation phases

### Phase 0: remove live data from mock imports

- Freeze the preview registry.
- Stop seeding markets, positions, orders, and activity from `mockMarkets.ts`.
- Add empty/loading/error states.
- Add `PreviewBadge`.

### Phase 1: discovery

- Port `api.ts`.
- Convert market and outcome fields.
- Fetch Gamma metadata.
- Render real title, image, tags, outcomes, lifecycle, volume, and liquidity.
- Add metadata-unavailable fallback.

### Phase 2: detail, book, trade

- Wire `/book`.
- Convert raw units.
- Replace mock order book.
- Port CLOB signing and matching.
- Wire positions, owner orders, balances, trustline, cancel, redeem, refund.
- Fix binary vs multi outcome semantics.

### Phase 3: portfolio and activity

- Wire per-market positions/orders first.
- Add aggregate endpoints.
- Wire cash balance and real activity.
- Keep avg price/P&L preview until cost basis exists.

### Phase 4: settlement and create

- Port settlements UI with new Axelar stages.
- Port create-market preview/queue/status flow.
- Link explorer transactions.
- Persist keeper state before claiming full ledger coverage.

### Phase 5: remaining previews

- Comments service or hide.
- Leaderboard backend or keep preview badge.
- Reward pool backend or keep preview badge.
- CCTP deposits or keep disabled.

## 14. Acceptance criteria

A frontend change is complete when:

- No live market, book, position, order, trade, or settlement value comes from
  `mockMarkets.ts`.
- Every raw unit is converted in one adapter layer and covered by tests.
- Empty books and missing metadata show honest empty states.
- A buy uses best ask and a sell uses best bid.
- A multi-outcome trade uses the selected outcome index, not a fake “No” token.
- A wallet balance comes from the USDC SAC.
- CLOB transactions are signed by Freighter and refreshed from the API.
- Settlement stages and transaction hashes match `/settlements`.
- Remaining preview fields carry a visible `Preview` badge and a documented
  fix in this file.
- TypeScript build and the indexer test suite pass.
