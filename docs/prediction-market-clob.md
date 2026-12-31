# Prediction market CLOB

Status: main-market foundation implemented in
`stellar/contracts/prediction-market`. No creator fees, no designated market
maker, no AMM, and an optional off-chain matcher.

Live testnet deployment (2026-12-27): current CLOB
`CCTWQIE2IK2BZ25N7UHW5ELZC4J26CZ2QV4MP2DHVESE3QE7O24UTDVA` (v7,
crossing/pro-rata complete sets), collateralized in Circle's official testnet
USDC SAC
`CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA`. The previous v6 CLOB
`CAYNISV7JNHHOLIWS25GLCIQSCU2DVGCT2SZM6LI6MVIZHYFSA2WO3BR` remains deployed
for old markets. The v5 CLOB
`CCJU27MHDRNIPP4I5PXRCVCRW5GHQ2JFQDUV7MGRJ3FTKLMKYOGXSJV4`, the v4 CLOB
`CDU2OJQMXWV3PG52AIWA25RURWM7AAMDLFXMTQCIPZZLS2AJ25XCFYIM`, and custom test
USDC are historical. See the root README for deployment and the full
matching/redeem runs.

## Model

- Direct CTF market: 2–32 outcomes, one share per outcome.
- 1 winning share redeems for 1 USDC from the market collateral; a losing share
  redeems for 0. Void redeems for 0.5 per share.
- 1 USDC can be split into 1 YES + 1 NO, and merged back.
- Share amounts use 7 decimals (1 share = 1 USDC payout = 10^7 stroops) and
  may be fractional, down to one stroop.
- Outcome balances are an internal multi-token ledger keyed by
  `(market_id, outcome, owner)`. They are transferable before `close_at`.
  They are not SEP-41 tokens yet.

## Market lifecycle

| State | Condition | Allowed |
| - | - | - |
| Open | `now < close_at` and not resolved | split, merge, transfer, place/cancel/match |
| Closed | `now >= close_at`, not resolved | cancel orders, merge complete sets |
| Refundable | `now >= refund_after`, not resolved | cancel orders, claim equal-share refunds |
| Resolved | resolver set 0/1/void | cancel orders, redeem |

- `create_market(market_id, outcome_count, close_at, end_time, refund_after,
  metadata_hash, metadata_uri)` is owner-only.
  - `close_at` must be at least 24 hours and at most 330 days after creation.
  - `end_time` must be at least 72 hours after creation, at most 330 days
    after creation, and at least 24 hours after `close_at`.
  - `refund_after` must be exactly 7 days after `end_time`.
- `resolve(market_id, outcome)` is resolver-only, after `close_at` and
  `end_time`, and before `refund_after`.
- `execute(source_chain, message_id, source_address, payload)` is the Axelar
  entry point: the gateway must have approved the message, `(source_chain,
  source_address)` must match the executed `trusted_relay` entry, and the 43-byte payload must
  be version 2 with an `outcome_count` matching the market, and arrive before
  `refund_after`. It then applies the outcome.
- `redeem(owner, market_id)` burns the caller's balances and pays:
  - YES wins: YES balance × 1 USDC.
  - NO wins: NO balance × 1 USDC.
  - Void: an equal share of collateral per outcome share.
- `refund(owner, market_id)` is available from `refund_after` while unresolved.
  It burns every free outcome share and pays an equal share of collateral per
  share, i.e. 1 USDC per complete set. Active orders must be cancelled first;
  buy escrow and sell escrow are returned by `cancel_order`.
- A global pause blocks split/place/match/transfer. Merge, cancel, resolve,
  redeem and refund stay available.

## Orders and matching

Orders are escrowed limit orders:

- Buy: escrows `ceil(price × amount / 10^7)` USDC, so fractional amounts are
  fully covered; unused escrow is refunded on fill or cancel.
- Sell: escrows the outcome shares.
- Anyone can call the match functions; no operator key and no signed-order
  gossip. A market with no active orders is simply an empty book, so the UI can
  show "secondary market not started".
- Order IDs start above the legacy per-deployment range and increase
  monotonically. A contract redeploy cannot collide with an old order row in the
  indexer.
- Long-dated markets and their balances are extended on state changes. Anyone
  can also call `touch_market`, `touch_order`, or `touch_balance` to keep an
  entry alive while waiting for resolution.

Matching cases:

| Case | Function | Action |
| - | - | - |
| Buy YES vs sell YES | `match_orders` | Move escrowed YES to buyer; USDC to seller; refund price improvement to buyer |
| Buy NO vs sell NO | `match_orders` | Same, for NO |
| Buy YES vs buy NO | `match_buy_orders` | Prices must sum to 1; mint a complete set and deliver both legs |
| Sell YES vs sell NO | `match_sell_orders` | Prices must sum to 1; burn both legs and pay both sellers |

Self-trade is rejected, as are crossing orders where `buy.price < sell.price`.
Cancel refunds the remaining escrow. Orders do not auto-cancel at resolution;
the owner cancels and then redeems.

## Invariants

- Before resolution: `yes_supply == no_supply == collateral`.
- Contract USDC = `collateral` + remaining buy escrow. Buy escrow rounds up;
  execution costs are allocated pro-rata within that escrow, and the excess
  returns to the buyer.
- An order's escrow always covers its remaining amount.
- Split/merge, complete-set mint/merge and transfers preserve supply/collateral.
- Redeem and refund burn balances before paying and cannot be repeated.
- Refund payouts sum to at most collateral; a complete set returns exactly
  1 USDC. Once `refund_after` passes, resolution is rejected, so a market
  cannot both refund and pay winners.
- Crossing complete sets settle pro-rata: buys with prices summing at least 1
  pay at most their limit; sells with prices summing at most 1 receive at least
  their floor. Rounding is distributed by largest remainder.

## Deliberate MVP limits

- Internal ledger, not SEP-41. A wrapper can be added if external composability
  is required.
- Fractional amounts are supported; very small amounts whose cost rounds to
  zero are rejected.
- No creator fee, protocol fee, maker rebate, or liquidity rewards.
- No designated market maker: anyone can place orders; empty books stay empty.
- Resolver is a configured address for manual fallback. The Axelar executable is
  wired; the trusted relay setter is owner-only and has a 2-day timelock.
- The keeper/curator lives in `indexer/pm_indexer/keeper.py`; it handles Gamma
  metadata, relay registration, CLOB creation, CTF resolution, retries and
  alert webhooks. It is not a UI.
- No on-chain order-book index. The indexer builds bids/asks from
  `OrderPlaced`/`OrderCancelled`/`TradeMatched` events.
- The optional matcher is in `indexer/pm_indexer/matcher.py`; it calls the
  permissionless functions and holds no user funds.
- Direct CTF with 2–32 outcomes. The keeper accepts V1/CTF and rejects
  V2/PositionManager markets and neg-risk markets.
- Global pause only; no per-market pause.
- Markets are owner-created; no curator role or creation fee yet.

## Deploy

Constructor: `owner, usdc, resolver, gateway`.

After deploy:

1. `propose_trusted_relay(chain, source_address)` with the Axelar chain key (for
   example `polygon-sepolia`) and the EVM relay address exactly as Axelar
   delivers it (EIP-55 string); after the 2-day timelock call
   `execute_trusted_relay_change(chain)`.
2. Point the EVM relay's destination at this contract and register markets there.
3. The keeper calls `relayResult` on Polygon; Axelar calls `execute` here.

## Tests

`cd stellar && cargo test -p prediction-market` — 48 tests covering split/merge,
order escrow/cancel, same-outcome match, complete-set mint/merge, partial fills,
close/trading halt, pause, resolve, redeem, void, transfer, failure paths, the
close/end/refund windows, N-outcome accounting, and the Axelar execute path
(approved message, trusted relay, bad payload, early result).

Wasm: `target/wasm32v1-none/release/prediction_market.wasm` (~92K).

## Next

1. Two-step owner rotation (resolver/relay changes are already timelocked).
2. Gamma metadata snapshot enrichment in the indexer (the hash/URI anchor is
   already stored).
3. SEP-41 wrapper if outcome tokens must be listed elsewhere; this needs a
   custody/authorization design before implementation.
4. Fees/maker rewards only after the market is validated.
