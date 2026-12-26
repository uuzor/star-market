# Polymarket V2 vs V1: market census

Snapshot: 2026-12-25. Source: Gamma API (`/markets/keyset`, `active=true&closed=false`,
`version=v1|v2`, 100 per page, `after_cursor`).

"Addressable" means binary (2 outcomes) and `endDate >= now + 48h`. That matches
our `MIN_CLOSE_MARGIN = 24h` plus a buffer, so it is the set a creator could
actually open a pool on today.

## Counts

| Metric | V1 (CTF) | V2 (PositionManager) |
| - | - | - |
| Active markets | 33,007 | 48,985 |
| Binary markets | 33,007 | 48,985 |
| Addressable (binary, >=48h) | 27,236 | 26,887 |
| Lifetime volume | $4.86B | $50.7M |
| Addressable lifetime volume | $4.84B | $37.6M |
| Top-500 24h volume | $10.48M | $9.18M |

Shares: **59.7%** of active count, **49.7%** of addressable markets, **~1%** of
lifetime volume, **~47%** of top-500 24h volume are V2.

The lifetime-volume gap is mostly age: every V2 market was created after the
Nov 23 rollout. The 24h measure shows current activity is close to parity.

## V2 composition

| Category | Total | Addressable |
| - | - | - |
| Sports | 36,174 | 20,383 |
| Other (finance, tech, culture, politics, ...) | 7,028 | 6,455 |
| Crypto up/down (5m, 15m) | 3,379 | 43 |
| Weather | 2,404 | 6 |

V2 duration: `<=1h` 256, `1-24h` 15,140, `1-7d` 20,525, `>7d` 11,670,
past-end 1,394.

The 15k `1-24h` markets are mostly 5m/15m crypto and daily weather. They are
**not** addressable under a 24h close margin, which is why sports and "other"
dominate the addressable set. All 48,985 V2 markets are 2-outcome today
(`positionIds` length 2).

## On-chain verification

- PositionManager (Polygon): `0x006F54F7f9A22e0000CC2AB60031000000ae9fEF`
- `function getPayout(uint256 positionId, uint256 amount) view returns (uint256)`
- V2 `conditionId` is a `bytes31` padded with a zero low byte.
  **`positionId0 == uint256(conditionId)`** and `positionId1 == conditionId | 1`
  (the low byte is the outcome index).
- Checked a resolved Zcash 5m market:
  `getPayout(pos0, 1e6) = 1,000,000`, `getPayout(pos1, 1e6) = 0`, scaling to
  `100,000,000` at 100 shares.

This means the relay can **derive** the two position IDs from the conditionId
and read the outcome from PositionManager. There is no need to trust the curator
to map positions to a market, so outcome integrity is preserved as it is for CTF.

## Decision

**Add V2, scoped to read-only settlement.** Keep V1.

Reasons:

- V2 is ~60% of active markets and ~50% of addressable markets, and ~47% of
  top-of-book 24h volume. It is where new series are being created.
- Sports is the largest V2 category and a natural fit for group/creator pools.
- The binding is trustless (`positionId` encodes `conditionId`), and binary-only
  still holds.
- Cost is EVM-only: the Stellar contract and the 43-byte payload do not change.
  The Stellar market key stays the padded `bytes32` conditionId.

What not to do:

- Do not add V2 trading/CLOB integration; this is settlement only.
- Do not add multi-outcome support now (none in V2 today; reject arity != 2).
- Do not chase 5m/15m markets; they cannot satisfy the 24h close margin anyway.
- V2 is mid-rollout; pin the PositionManager address and monitor the docs.

## Status

Implemented 2026-12-25: the relay has a `PositionManager` read path, V2
registration (zero low byte, arity 2), derived position IDs, and
`getPayout(...,1e6)` resolution with winner/void/unresolved/ambiguous handling.
Unit tests cover all branches; a fork test reads a real resolved V2 market.

## Implementation plan (EVM relay only)

1. Add `IPositionManager.getPayout(uint256,uint256)`.
2. Constructor takes the PositionManager address (immutable).
3. `registerMarket` accepts `PositionSystem.CTF` and `PositionSystem.PositionManagerV2`.
   For V2: require `uint256(marketId) & 0xff == 0` and arity 2.
4. `_resolve` branches on system. V2 derives `pos0 = uint256(marketId)`,
   `pos1 = pos0 | 1`; reads both payouts at `1e6` and maps:
   - `(1e6, 0)` -> outcome 0
   - `(0, 1e6)` -> outcome 1
   - equal payouts summing to `1e6` -> VOID
   - `(0, 0)` or a revert -> `MarketNotResolved`
   - anything else -> `AmbiguousPayout`
5. Unit tests with a mock PositionManager, plus fork tests against real resolved
   V2 markets (one is already confirmed above).
6. Update the deploy script and `docs/relay.md`. No Stellar change.

Risks: V2 is in phased rollout and contracts/semantics may change; `getPayout`
reverts while unresolved (wrap in try/catch); pUSD is 6 decimals (we only use
ratios); a curator can still register a nonexistent V2 id, which resolves to
nothing and falls through to refunds, but cannot forge an outcome.
