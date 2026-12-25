# Roadmap

Prediction markets live on Polymarket (Polygon); settlement and creator-hosted
pools live on Stellar. The result relay is built and verified on testnet. What is
left is mostly the services and decisions around the contracts.

Outcome integrity is the property to protect: results are read from Polymarket's
own CTF and keyed by `conditionId`. A curator can choose which markets to support
but cannot forge an outcome.

Contract work is tracked separately in [contracts-backlog.md](contracts-backlog.md).
The optional matcher is the only off-chain service built ahead of that list.

## Phase 0 - make it safe to run (before outsiders use it)

1. **Keeper/relayer bot.** Call `relayResult` as soon as CTF resolves, verify
   Axelar delivery, call `bump_market`, alert on failure. With a refund grace, a
   stalled relay lets the losing side refund at par.
2. **Refund grace vs UMA disputes.** Revisit the 72h grace: disputed resolutions
   can take longer. Raise it or make it per-market.
3. **Curator service.** Fetch Polymarket metadata (end date, outcomes) and set
   `end_time` + `registerMarket` automatically, with logs. Today this is manual.
4. **Limits.** Max stake per market/pool and total TVL caps before an audit.
5. **Keys.** Multisig owners on both chains; timelock sensitive owner actions.
6. **Fuzz/invariant tests + CI.** Payout sum <= pool, refund-then-result
   solvency, no double claim; run forge, cargo and fork tests in CI.

## Phase 0 - main market CLOB (foundation done)

`stellar/contracts/prediction-market`: outcome ledger, split/merge, escrowed
limit orders, permissionless matching (same-outcome, complete-set mint/merge),
close/resolve/redeem. 26 tests. No creator fee, no designated MM, no AMM.
Axelar `execute`, the Mercury indexer/order-book API, contract-view reconciliation,
Postgres writer locking, fractional amounts, and an optional matcher are wired;
next: trusted-relay timelock, SEP-41 custody design, fees, and neg-risk.

## Phase 1 - MVP product (creator pools with real friends, testnet)

1. **Indexer** for Stellar events (market/pool created, joined, resolved,
   claimed) into a small database.
2. **One client first: a Telegram bot** (create pool, share link, join, claim,
   announce result). It matches the "share in a group" behaviour.
3. **Wallet onboarding:** Wallets Kit (Freighter/xBull/Lobstr), USDC trustline,
   XLM for fees; consider fee sponsorship (fee-bump) so users need no XLM.
4. **Pool link scheme + metadata** (conditionId -> title/outcomes/image).
5. **Notifications:** pool open, betting closed, result in, claim reminder.
6. **Deposits:** start with Stellar-native USDC; add cross-chain deposits later.

## Phase 2 - differentiation and scale

- **Multi-outcome markets** (payload v2; binary-only today) and neg-risk checks.
- **Polymarket V2 adapter (done):** read-only PositionManager settlement; see
  [polymarket-v2-analysis.md](polymarket-v2-analysis.md).
- **CCTP deposits** (verify a Stellar route exists; 6 -> 7 decimals).
- **Agents as pool participants** (key custody + spending policy).
- Platform fee/referrals, analytics, leaderboards.

## Contract work (current milestone)

See [contracts-backlog.md](contracts-backlog.md). Completed: EVM pause, gas
guard, timelocked destination, two-step ownership; Soroban owner rotation, stake
caps, pool guards and the read-only V2 adapter. Contract work is complete;
next is the keeper/curator layer. Deferred until a product decision: protocol
fee, upgradeability, multi-outcome payload, dust sweep.

## Decisions only you can make

- Refund grace length vs dispute window.
- Fee model: creator-only, or protocol cut too.
- Upgradeable vs immutable contracts.
- V2 is supported read-only; revisit if it adds multi-outcome or changes `getPayout`.
- Jurisdiction, KYC/AML, geo-blocking, Polymarket terms.
- Custody/keys and who operates the keeper and curator.

## Definition of a finished MVP

A creator pastes a Polymarket market, gets a Telegram link, friends join a pool,
resolution lands automatically, winners and the creator get paid, and a no-result
market refunds cleanly - with monitoring and caps.

## Suggested order

1. Contract milestone (contracts-backlog.md).
2. Keeper + curator + caps + multisig.
3. Indexer + Telegram bot.
4. 5-10 friend testnet pilot.
5. External audit + legal review, then mainnet, then CCTP and agents.
