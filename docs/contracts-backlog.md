# Contract backlog

Finish this before the keeper, curator, indexer or UI. Items that need a product
decision are explicitly deferred, not silently dropped.

Milestone status: pause, gas guard, destination timelock, two-step ownership,
owner rotation, caps, the pool guard, lead-time guards and the read-only V2
adapter are done. Follow-ups: `addNativeGas` recovery, plus the decision-gated
items.

## EVM relay (`src/PolymarketResultRelay.sol`)

| Item | Why | Status |
| - | - | - |
| Pause / unpause | Emergency stop for new relays | Done |
| Require Axelar gas on `relayResult` | A 0-gas call sets `relayed=true` but may never deliver, stalling the market | Done |
| Timelocked destination changes | Moving where results go is as sensitive as the Stellar trusted relay | Done (2 days) |
| Two-step ownership | Prevent handing ownership to a wrong address | Done |
| Multisig owner | Operational; owner can already be a multisig address | Ops |
| Re-relay / add gas to a stuck message | Recovery if a message is underfunded | Partial (gas guard now; `addNativeGas` later) |
| Polymarket V2 / PositionManager | 50% of addressable markets, ~47% of top-500 24h volume | Done (read-only; unit + fork) |
| V2 outcome binding | Avoid trusting curator-supplied position IDs | Done (positionId derived from conditionId) |
| Multi-outcome payload | Binary-only today | Deferred (payload v2) |
| Batch `registerMarket` | Curator convenience | Deferred (nice to have) |

## Prediction market CLOB (`stellar/contracts/prediction-market`)

| Item | Why | Status |
| - | - | - |
| Outcome ledger + split/merge | 1 USDC ↔ YES+NO, fixed 1 USDC redemption | Done |
| Escrowed limit orders | Buy escrows USDC, sell escrows shares | Done |
| Same-outcome matching | Buyer/seller transfer, price improvement | Done |
| Complete-set mint/merge | Buy YES + buy NO at sum 1; sell YES + sell NO at sum 1 | Done |
| Trading halt + resolution + redeem | `close_at`, resolver, void 0.5 | Done |
| Axelar resolver adapter | Call `execute` from the trusted relay/executor | Done |
| Refund timeout | 50% refund after a 7-day post-close grace; terminal for resolution | Done |
| Close-time guard | Minimum 24h lead, maximum 365d horizon | Done |
| Trusted-relay timelock / two-step owner | Owner-only relay change is a centralization risk | Next |
| Soroban RPC indexer + API | `getEvents` → Postgres projections → book/trades/positions; no vendor JWT | Done |
| Contract-view reconciler | Repair projection drift against Soroban RPC views | Done |
| Postgres advisory lock | Prevent multiple sync writers from sharing a cursor | Done |
| Optional Mercury source | Hosted event feed and webhook trigger beside the default RPC source | Done |
| Goldsky fallback source | Swap provider behind the same raw-event boundary | Deferred |
| Indexer order book | Bids/asks, last trade, "not started" state | Next |
| Off-chain matcher | Can call the permissionless match functions | Done (optional keeper) |
| Keeper/curator | Gamma metadata, relay registration, Stellar market creation, retry, alerts | Done |
| SEP-41 outcome tokens | External composability; internal ledger today | Deferred (custody/auth design) |
| Fractional shares | Allow 7-decimal partial amounts | Done |
| Fees / maker rewards | No creator or protocol fee in the MVP | Deferred (product decision) |
| Neg-risk / multi-outcome | Binary only | Deferred (separate contract model) |

## Soroban settlement (`stellar/contracts/market-settlement`)

| Item | Why | Status |
| - | - | - |
| Owner rotation (propose/accept) | Owner cannot be rotated today; blocks multisig migration and key recovery | Done |
| Stake caps (per market and per pool) | Limit blast radius before an audit | Done |
| `create_pool` rejects a resolved market | Pointless pool that can never be joined | Done |
| Minimum lead time and betting window | Keeps 5m/15m and same-day markets out | Done (72h / 24h) |
| Protocol fee | Business decision | Deferred |
| Upgradeability | Immutable today; decide before mainnet | Deferred |
| Payload v2 / multi-outcome | Binary-only today | Deferred |
| Per-market pause | `close_betting_early` already stops a market | Deferred |
| Dust sweep | Deliberately no privileged drain | Deferred |
| Bump archived positions | Persistent TTL + `bump_market` cover normal flows | Deferred (ops/restore) |

## Invariants to preserve

- Payouts never exceed a market's or pool's collected stake.
- Claim/refund mark claimed before transfers.
- Result application is idempotent and sender-checked.
- Staking is blocked after `close_at`, after resolution, and while paused.
- Refunds remove stake from totals so a later result stays solvent.
- Owner-only actions are two-step or timelocked where they affect who gets paid.
