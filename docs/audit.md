# Contract review: fund loss and Polymarket alignment

Scope: `stellar/contracts/market-settlement/src/lib.rs` (Soroban) and
`src/PolymarketResultRelay.sol` (Polygon). Internal review, not a substitute for
an external audit.

## Fixed in this pass

| # | Severity | Finding | Fix |
| - | - | - | - |
| 1 | High | Instance storage (owner, USDC, gateway, trusted relay, pause, timelock) was never TTL-bumped. Instance expiry would brick resolution and claims and strand USDC. | `touch_instance` on every state-changing entrypoint plus the constructor; test asserts instance TTL >= 30 days. |
| 2 | High | `close_at` only had to be `<= end_time`, so betting could run until the result was knowable and a late bettor could arbitrage. | `MIN_CLOSE_MARGIN = 24h`: `close_at + 24h <= end_time`, else `CloseMarginTooSmall`. |
| 3 | High | `refund_after` only had to be `> close_at`, so it could fall before the market end. A side that already knew it lost could refund at par. | `REFUND_GRACE = 72h`: `refund_after >= end_time + 72h`, else `RefundGraceTooSmall`. |
| 4 | Medium | No bound on how far `end_time` could be. A far-future market's `Market` entry could archive before the result, making `execute` fail with `MarketNotFound`. | `MAX_MARKET_HORIZON = 30d` enforced in `set_market_end` and `create_market`; permissionless `bump_market` refreshes TTL. |
| 5 | Medium | Only a global pause could stop betting; no per-market emergency stop. | `close_betting_early` (creator or owner) may only move `close_at` earlier. |
| 6 | Fixed earlier | `refund` paid out but did not decrement pool totals, so a late result over-counted refunded stakes and underfunded winners. | `refund` subtracts the refunded amounts from `staked_0/1` and `total_staked`. |
| 7 | Fixed earlier | Trust key used the display name, but Axelar delivers the lowercase chain key, causing `UntrustedSender`. | Register `polygon-sepolia`. |
| 8 | Medium | A zero-value `relayResult` set `relayed` without paying Axelar gas, which could stall a market until the refund path. | `relayResult` now requires nonzero gas plus optional `minGas`; `setPaused` added. |
| 9 | Medium | The EVM destination could change instantly and ownership could move in one step to a wrong address. | Destination is propose -> 2-day timelock -> execute; ownership is two-step with accept. |
| 10 | Medium | The Soroban owner could not be rotated, blocking multisig migration and key recovery. | `propose_owner` / `accept_owner` / `cancel_owner_proposal`. |
| 11 | Low | No pre-audit stake limits. | `set_caps` bounds total stake per market and per pool. |
| 12 | Medium | Short-ending markets (5m/15m, same-day) could be created with a tiny betting window. | `MIN_LEAD_TIME = 72h` and `MIN_BETTING_WINDOW = 24h` in `create_market`; `set_market_end` enforces the lead. |
| 13 | Medium | V2 support could have trusted curator-supplied position IDs and allowed a market/outcome mismatch. | Position IDs are derived from the conditionId (`pos0`, `pos0 | 1`), the low byte must be zero, and payouts come from `PositionManager.getPayout`. |

## Open risks and recommendations

1. **Low-gas relay can still stall a market (EVM).** The zero-value griefing path
   is closed, but an underfunded message may still not be delivered, and `relayed`
   blocks a retry. Funds recover through `refund`; add `addNativeGas`/re-relay
   later, plus relayer monitoring.
2. **Curator is trusted for `end_time`, registration and fees.** A wrong or
   malicious `end_time` re-opens late betting, and `end_time` is not timelocked
   (only trusted-relay changes are). Recommend deriving `end_time` from
   Polymarket metadata in the curator service, logging it, and considering an
   on-chain allowlist or timelock for registrations.
3. **Rounding dust.** Payout is `floor(winning_stake * pool / winning_total)`, so
   the contract can retain under one stroop per claim. Not profitable to exploit;
   dust accumulates. There is deliberately no sweep function, to avoid a
   privileged drain. Monitor it.
4. **Void semantics differ from Polymarket.** CTF `[1,1]` pays each share 0.5;
   here a void refunds each staker their stake. Sensible for a parimutuel pool,
   but not identical. Keep this stated in the UI.
5. **Parimutuel vs CLOB.** Odds come from pool composition, not Polymarket
   prices, and there is no early exit or sell (only `refund` after the grace
   period). This is the product difference, not a bug.
6. **UMA finality assumption.** We treat `payoutDenominator != 0` as final.
   Polymarket's adapter reports after the dispute window, so this should hold; if
   it changes, early-settlement risk returns.
7. **Storage longevity.** Persistent entries extend to ~60 days on write. Very
   late claims on old markets may need a keeper `bump_market` or a footprint
   restore. `bump_market` is permissionless.
8. **V2 void payout assumption.** We treat equal payouts summing to `1e6` as
   VOID. Sampled resolved V2 markets paid `1/0` or `0/1`; no void sample yet. If
   V2 encodes void as `0/0`, the relay reports unresolved and stakers fall back
   to refunds after the grace period (safe, slower). Verify a real void before
   scaling.

## Invariants checked

- Payouts never exceed a market's or pool's collected stake (floor division; fee
  taken from gross).
- `claim`, `refund`, `claim_pool`, `refund_pool` mark claimed before transfers
  (checks-effects-interactions).
- Result application is idempotent (`AlreadyResolved`) and sender-checked
  against a per-chain trusted relay.
- Staking is blocked after `close_at`, after resolution, and while paused.
- `refund` is allowed only before resolution and only after `refund_after`, and it
  removes the stake from pool totals so a later result stays solvent.
