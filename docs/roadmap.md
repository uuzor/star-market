# Roadmap

Prediction markets live on Polymarket (Polygon); the order book and collateral
live on Stellar. The result relay is built and verified on testnet. What remains
is making the CLOB complete: multi-outcome markets, metadata, and analytics.

Outcome integrity is the property to protect: results are read from Polymarket's
own CTF and keyed by `conditionId`. A curator can choose which markets to support
but cannot forge an outcome.

Contract work is tracked separately in [contracts-backlog.md](contracts-backlog.md).
The optional matcher is the only off-chain service built ahead of that list.

## Phase 0 - make it safe to run

1. **Keeper/relayer bot.** Done for relay registration, CLOB creation, CTF
   resolution relay, EVM retries, and alert hooks. Axelar-delivery verification
   remains a follow-up; contract-level relay retry is done.
2. **Refund grace vs UMA disputes.** Revisit the grace period: disputed
   resolutions can take longer. Raise it or make it per-market.
3. **Curator service.** Done in `indexer/pm_indexer/keeper.py`: Gamma metadata,
   Stellar market creation, relay registration, resolution relay, retries and
   alerts.
4. **Limits.** Max order/stake limits and total TVL caps before an audit.
5. **Keys.** Multisig owners on both chains; timelock sensitive owner actions.
6. **Fuzz/invariant tests + CI.** Collateral solvency, refund-then-result
   solvency, no double claim; run forge, cargo and fork tests in CI.

## Phase 1 - complete CLOB (implemented)

`stellar/contracts/prediction-market`: direct CTF N-outcome market. Work items:

1. **Multi-outcome state:** `outcome_count`, per-outcome supplies, generic
   split/merge, and generic same-outcome matching. **Done.**
2. **Complete-set matching:** buy or sell one order per outcome at prices that
   sum to 1 USDC. **Done.**
3. **Resolution payload v2:** carry `outcome_count`; EVM relay reads every CTF
   payout numerator and rejects ambiguous payouts. **Done.**
4. **End-time guard:** store Polymarket's `end_time` and enforce
   `close_at + 24h <= end_time` and `refund_after == end_time + 7d`. **Done.**
5. **Metadata:** on-chain metadata hash/URI, off-chain JSON snapshot, and an
   indexer metadata table so the frontend never depends on a live Gamma call.
   **Anchor and indexer table done; Gamma snapshot enrichment remains.**
6. **Analytics:** 24h and total volume, per-outcome volume, resting liquidity,
   depth, open interest, holders, and price history. **Done.**
7. **Frontend:** metadata-driven cards, all-outcome scoreboards, per-outcome
   order books, and a trade ticket that can select any outcome. **Done.**

No creator fee, no AMM, and no designated market maker.

## Phase 2 - scale

- **Polymarket V2 adapter (read-only done):** keep V2 binary markets rejected by
  the CLOB until their payout model is verified for multi-outcome use.
- **Deposits:** Stellar-native USDC first; CCTP route is documented and remains
  deferred (see [cctp-deposit.md](cctp-deposit.md)).
- **Agents as market participants** (key custody + spending policy).
- Platform fee/referrals, analytics, leaderboards.

## Decisions only you can make

- Maximum outcome count per market.
- Void semantics for N outcomes: equal share of collateral, or a different rule.
- Refund grace length vs dispute window.
- Metadata storage: IPFS/Arweave vs API-hosted JSON with an on-chain hash.
- Upgradeable vs immutable contracts.
- V2 support scope.
- Jurisdiction, KYC/AML, geo-blocking, Polymarket terms.
- Custody/keys and who operates the keeper and curator.

## Definition of a finished MVP

A creator pastes a Polymarket market, the curator snapshots its metadata and
creates the matching N-outcome Stellar CLOB, users trade every outcome against
a real escrowed order book, the result arrives automatically through Axelar, and
a no-result market refunds cleanly - with monitoring, caps, and no mock data.
