# Contract review: CLOB and relay

Scope: `stellar/contracts/prediction-market/src/lib.rs` (Soroban),
`src/PolymarketResultRelay.sol` (Polygon), and `src/ResultPayload.sol`.
Internal review, not a substitute for an external audit.

## Fixed

| Area | Finding | Fix |
| - | - | - |
| EVM relay | A zero-value `relayResult` could mark a market relayed without paying Axelar gas. | `relayResult` requires nonzero gas; the constructor and `setMinGas` reject a zero `minGas`. |
| EVM relay | Destination and ownership changes were single-step. | Destination is propose -> 2-day timelock -> execute; ownership is two-step. |
| EVM relay | `payoutNumerators` were not bound to a known market. | Registration is owner-only and checks CTF arity. |
| CLOB | Buy orders under-escrowed fractional shares. | Buy escrow rounds up; unused escrow is returned. |
| CLOB | Refunds did not have a terminal resolution boundary. | `refund_after` opens a 7-day post-end refund window; resolution is rejected after it. |
| CLOB | State entries could expire. | Instance and persistent TTLs are extended on writes; a view-only reconciler can repair projections. |
| CLOB | A result that arrived before `close_at` left betting open until the scheduled close. | The keeper calls `close_betting_early`; the contract rejects `split` and `place_order` once `close_at` has passed. |
| CLOB | The owner could redirect the resolver or Axelar relay immediately. | Resolver and trusted-relay changes are propose -> 2-day timelock -> execute, with cancellation. |
| Indexer | A failed relay/execution retried forever. | Bounded exponential retry, then quarantine with `keeper_quarantined` alert; delete the state entry to retry. |
| Indexer | Replayed events could double-project. | `raw_events.id` is the idempotency key; projections are transactional. |
| Indexer | Multiple writers could share a cursor. | Postgres advisory lock. |

## Open issues

1. **End-time guard is implemented.** `create_market` stores `end_time` and
   requires `close_at <= end_time - 24h`; resolution requires `end_time` to have
   passed. Keep the keeper's close buffer at 24h or more.
2. **Multi-outcome is now covered.** Contract state, payload v2, the EVM relay,
   the indexer, and the frontend support direct CTF markets with 2–32 outcomes.
   V2 PositionManager markets remain intentionally binary-only.
3. **Metadata is anchored but not fully fetched.** The market stores
   `metadata_hash`/`metadata_uri` and the indexer persists both. Title/tags/
   images still depend on Gamma enrichment when available.
4. **Analytics are exposed.** The indexer returns total/24h volume (including
   complete sets), liquidity, depth, open interest, holders, per-outcome stats,
   and history. Treat them as indexer projections, not contract guarantees.
5. **UMA finality assumption.** `payoutDenominator != 0` is treated as final.
   Re-check after Polymarket changes its adapter or dispute model.
6. **V2 void payout assumption.** Equal payouts summing to `1e6` are treated as
   VOID. Verify a real V2 void before scaling.
7. **Creator pools are out of scope.** The legacy parimutuel contract was
   deleted; no pool claims or pool funds are supported.
