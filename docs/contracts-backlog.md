# Contract backlog

Finish this before the keeper, curator, indexer or UI. Items that need a product
decision are explicitly deferred, not silently dropped.

Milestone status: the EVM relay is hardened, payload v2 is live, and the CLOB
supports direct CTF markets with 2–32 outcomes. End-time guards, metadata
anchors, and indexer analytics are implemented. The legacy parimutuel settlement
contract has been removed.

## EVM relay (`src/PolymarketResultRelay.sol`)

| Item | Why | Status |
| - | - | - |
| Pause / unpause | Emergency stop for new relays | Done |
| Require Axelar gas on `relayResult` | A 0-gas call sets `relayed=true` but may never deliver, stalling the market | Done |
| Timelocked destination changes | Moving where results go is as sensitive as the Stellar trusted relay | Done (2 days) |
| Two-step ownership | Prevent handing ownership to a wrong address | Done |
| Multisig owner | Operational; owner can already be a multisig address | Ops |
| Re-relay / add gas to a stuck message | Recovery if an underfunded message is not delivered | Done (retry after 1h; `addNativeGas` still later) |
| Polymarket V2 / PositionManager | 50% of addressable markets, ~47% of top-500 24h volume | Done (read-only; unit + fork) |
| V2 outcome binding | Avoid trusting curator-supplied position IDs | Done (positionId derived from conditionId) |
| Multi-outcome payload | Payload v2 carries `outcome_count` and any winner index | Done |
| Generic CTF payout read | Reads every numerator and rejects ambiguous splits | Done (2–32) |
| Batch `registerMarket` | Curator convenience | Deferred (nice to have) |

## Prediction market CLOB (`stellar/contracts/prediction-market`)

| Item | Why | Status |
| - | - | - |
| Outcome ledger + split/merge | 1 USDC ↔ one share per outcome, fixed 1 USDC redemption | Done (2–32) |
| Escrowed limit orders | Buy escrows USDC, sell escrows shares | Done |
| Same-outcome matching | Buyer/seller transfer, price improvement | Done |
| Complete-set mint/merge | Buy/sell one order per outcome; prices sum to 1 USDC | Done (2–32) |
| Generic N-outcome ledger | Split into one share per outcome; merge one of each | Done |
| Generic complete sets | One order per outcome, prices sum to 1 USDC | Done |
| Trading halt + resolution + redeem | `close_at`, resolver, equal-share void | Done (2–32) |
| Multi-outcome resolution | Winner index must be < outcome_count, or VOID | Done |
| End-time guard | `end_time` stored; `close_at <= end_time - 24h` | Done |
| Metadata hash/URI | Bind the market to an immutable metadata snapshot | Done |
| Axelar resolver adapter | Call `execute` from the trusted relay/executor | Done |
| Refund timeout | Equal collateral share after a 7-day post-end grace; terminal for resolution | Done (2–32) |
| Long-dated TTL | Markets must not expire while waiting for a result | Done (365-day TTL; permissionless `touch_*`) |
| Order ID reuse | A redeploy must not collide with prior order IDs | Done (timestamp-microsecond base) |
| Trusted-relay timelock / two-step owner | Owner-only relay change is a centralization risk | Done (2-day timelock) |
| Soroban RPC indexer + API | `getEvents` → Postgres projections → book/trades/positions; no vendor JWT | Done |
| Contract-view reconciler | Repair projection drift against Soroban RPC views | Done |
| Postgres advisory lock | Prevent multiple sync writers from sharing a cursor | Done |
| Optional Mercury source | Hosted event feed and webhook trigger beside the default RPC source | Done |
| Metadata + analytics projection | Hash/URI anchor, volume 24h, liquidity, holders, history | Done (Gamma enrichment optional) |
| Off-chain matcher | Can call the permissionless match functions | Done (optional keeper) |
| Keeper/curator | Gamma metadata, relay registration, Stellar market creation, retry, alerts | Done |
| SEP-41 outcome tokens | External composability; internal ledger today | Deferred (custody/auth design) |
| Fees / maker rewards | No creator or protocol fee in the MVP | Deferred (product decision) |
| Neg-risk markets | Mutually exclusive event markets are not the same as one CTF multi-market | Deferred (separate adapter) |

## Invariants to preserve

- Collateral equals the outstanding complete-set backing.
- Payouts never exceed collateral.
- Split/merge and complete-set operations preserve collateral accounting.
- Redeem/refund mark state before transfers.
- Result application is idempotent and sender-checked.
- Trading is blocked after `close_at`; resolution is blocked after
  `refund_after`.
- Owner-only actions are two-step or timelocked where they affect who gets paid.
