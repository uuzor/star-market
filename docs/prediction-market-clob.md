# Prediction market CLOB

Status: main-market foundation implemented in
`stellar/contracts/prediction-market`. No creator fees, no designated market
maker, no AMM, and an optional off-chain matcher.

Live testnet deployment (2026-12-25):
`CAP4ICBWMWIYRCB2QQDDEA4BMM7EJRQKBKOIN66DHLCSR3XXQW2XIU72`. The live smoke
test covered fractional split, matcher-driven same-outcome matching,
complete-set mint/merge, cancel, transfer, merge, resolve, and redeem. See the
root README for transaction hashes.

## Model

- Binary market: YES and NO shares.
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
| Resolved | resolver set 0/1/void | cancel orders, redeem |

- `create_market(market_id, close_at)` is owner-only.
- `resolve(market_id, outcome)` is resolver-only and only after `close_at`.
- `execute(source_chain, message_id, source_address, payload)` is the Axelar
  entry point: the gateway must have approved the message, `(source_chain,
  source_address)` must match `set_trusted_relay`, and the 43-byte payload must
  be version 1, binary, and after `close_at`. It then applies the outcome.
- `redeem(owner, market_id)` burns the caller's balances and pays:
  - YES wins: YES balance × 1 USDC.
  - NO wins: NO balance × 1 USDC.
  - Void: `(YES + NO) / 2`.
- A global pause blocks split/place/match/transfer. Merge, cancel, resolve and
  redeem stay available.

## Orders and matching

Orders are escrowed limit orders:

- Buy: escrows `ceil(price × amount / 10^7)` USDC, so fractional amounts are
  fully covered; unused escrow is refunded on fill or cancel.
- Sell: escrows the outcome shares.
- Anyone can call the match functions; no operator key and no signed-order
  gossip. A market with no active orders is simply an empty book, so the UI can
  show "secondary market not started".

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
  execution costs round down, and the excess returns to the buyer.
- An order's escrow always covers its remaining amount.
- Split/merge, complete-set mint/merge and transfers preserve supply/collateral.
- Redeem burns balances before paying and cannot be repeated.
- Matching cannot move funds outside the signed (placed) order terms.

## Deliberate MVP limits

- Internal ledger, not SEP-41. A wrapper can be added if external composability
  is required.
- Fractional amounts are supported; very small amounts whose cost rounds to
  zero are rejected.
- No creator fee, protocol fee, maker rebate, or liquidity rewards.
- No designated market maker: anyone can place orders; empty books stay empty.
- Resolver is a configured address for manual fallback. The Axelar executable is
  wired; the trusted relay setter is owner-only and has no timelock yet.
- No on-chain order-book index. The indexer builds bids/asks from
  `OrderPlaced`/`OrderCancelled`/`TradeMatched` events.
- The optional matcher is in `indexer/pm_indexer/matcher.py`; it calls the
  permissionless functions and holds no user funds.
- Binary only; no neg-risk/multi-outcome.
- Global pause only; no per-market pause.
- Markets are owner-created; no curator role or creation fee yet.

## Deploy

Constructor: `owner, usdc, resolver, gateway`.

After deploy:

1. `set_trusted_relay(chain, source_address)` with the Axelar chain key (for
   example `polygon-sepolia`) and the EVM relay address exactly as Axelar
   delivers it (EIP-55 string).
2. Point the EVM relay's destination at this contract and register markets there.
3. The keeper calls `relayResult` on Polygon; Axelar calls `execute` here.

## Tests

`cd stellar && cargo test -p prediction-market` — 26 tests covering split/merge,
order escrow/cancel, same-outcome match, complete-set mint/merge, partial fills,
close/trading halt, pause, resolve, redeem, void, transfer, failure paths and the
Axelar execute path (approved message, trusted relay, bad payload, early result).

Wasm: `target/wasm32v1-none/release/prediction_market.wasm` (~92K).

## Next

1. Trusted-relay timelock and two-step owner rotation (mirror the legacy contract).
2. Indexer: active order book per market, last trade, "not started" state.
3. SEP-41 wrapper if outcome tokens must be listed elsewhere; this needs a
   custody/authorization design before implementation.
4. Fees/maker rewards only after the market is validated.
5. Neg-risk/multi-outcome markets, which need a separate contract model.
