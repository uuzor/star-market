# Polymarket → Stellar result relay

Prediction markets live on Polymarket (Polygon). This repo settles them on
Stellar. Users stake Stellar USDC against a Polymarket `conditionId`, a small
Polygon contract reads the final result from Polymarket's own CTF contracts, and
sends it to Stellar over **Axelar GMP**. Money never leaves Stellar.

No liquidations, no leverage, no price-speed bots. The main market is an
escrowed CLOB with no designated market maker; an empty book shows "secondary
market not started". The original parimutuel path remains as legacy.

> Status: **testnet-stage prototype, not audited.** EVM: 37 unit + 8 fork.
> Soroban: 46 settlement + 26 CLOB. Mercury indexer: 31 Python tests. The
> settlement relay is verified on Amoy + Stellar testnet; the CLOB and indexer
> are local/test-only. Do not take real money yet.

## Layout

```
src/                                  Polygon (Foundry)
  PolymarketResultRelay.sol           reads CTF payout, relays via Axelar
  ResultPayload.sol                   43-byte wire format (encode)
  interfaces/                         Axelar gateway + gas service + CTF
test/
  PolymarketResultRelay.t.sol         37 unit tests (incl. cross-language golden vector)
  RelayFork.t.sol                     8 fork tests vs real CTF + PositionManager (binary, void, V2 payout)
  mocks/                              mock CTF / gateway / gas service
script/Deploy.s.sol                   deploy relay (and a mock CTF for Amoy)
stellar/contracts/market-settlement/  Stellar (Soroban, Rust) — legacy parimutuel
  src/lib.rs                          Axelar receiver + stake/claim/refund + creator fee + pools
  src/test.rs                         46 tests (settlement, edge cases, pools, policies)
stellar/contracts/prediction-market/  Stellar (Soroban, Rust) — main market CLOB
  src/lib.rs                          outcome ledger + split/merge + escrowed orders + matching + resolve/redeem
  src/test.rs                         26 tests (orders, fractional amounts, complete sets, close, resolution, Axelar)
indexer/                              Mercury indexer + order-book API
  pm_indexer/                         XDR decoder, projections, FastAPI, CLI
  tests/                              31 tests (decode, projections, API, reconciler, lock, ledger, matcher)
  README.md                           setup, API, webhook, limits
docs/relay.md                         design, verified addresses, testnet runbook, risks
docs/audit.md                         review: fund-loss findings, fixes, residual risks
docs/roadmap.md                       phases, off-chain services, decisions
docs/contracts-backlog.md             contract milestone status
docs/polymarket-v2-analysis.md        V1 vs V2 market census and V2 decision
docs/prediction-market-clob.md        CLOB model, matching cases, invariants, MVP limits
```

## Main market: CLOB

`stellar/contracts/prediction-market` implements the Polymarket-style venue:

- YES/NO outcome ledger; 1 winning share redeems 1 USDC, void 0.5.
- Split 1 USDC into YES+NO, merge back.
- Escrowed limit orders; buy escrows USDC, sell escrows shares.
- Anyone can match; there is no designated market maker and no operator key.
- Buy YES + buy NO at prices summing to 1 mints a complete set; sell YES + sell
  NO at prices summing to 1 merges.
- Trading stops at `close_at`; the resolver sets the outcome; holders redeem.
- Axelar path: `execute` validates the gateway message and trusted relay, decodes
  the 43-byte Polymarket result, and resolves after close. Manual resolver stays.
- No orders means no secondary market; the UI can show "not started".

No creator fee, no AMM, optional off-chain matcher, fractional orders, binary only.
The read-only book/trades/positions API is in `indexer/` and uses Mercury
Classic; an empty book returns `not_started`.
See [prediction-market-clob.md](docs/prediction-market-clob.md) and
[indexer/README.md](indexer/README.md).

## How it works (legacy parimutuel)

1. `MarketSettlement.create_market(creator, conditionId, close_at, refund_after, fee_bps)` on Stellar.
2. Users `stake` USDC on outcome 0/1 before `close_at`.
3. On Polygon, curator `registerMarket(conditionId, CTF, 2)`.
4. After Polymarket resolves, **anyone** calls `relayResult(conditionId)` and pays Axelar gas.
5. Axelar delivers the payload; `execute` checks the trusted relay and stores the result.
6. Winners `claim`; if no result ever arrives, `refund` after `refund_after`.
7. Creators can open a **creator-hosted pool** (`create_pool(pool_id, market_id, fee_bps)`);
   friends `join_pool` into one shared pot, winners split it, and the creator takes
   the fee. One relayed result settles every pool on that market.

Scope: **binary markets only, read-only.** V1 reads CTF; V2 derives position IDs
from the conditionId and reads `PositionManager.getPayout`. No trading/CLOB
integration. The settlement contract rejects markets ending sooner than 72h.

## Quick start

```bash
# One-time: vendor the Foundry test library if lib/forge-std is missing
forge install foundry-rs/forge-std --no-commit 2>/dev/null || true

# Polygon side
forge test

# Stellar side (needs Rust 1.84+ and rustup target: wasm32v1-none)
cd stellar && cargo test
cargo build --release --target wasm32v1-none
```

Deployment and the full testnet walkthrough are in [docs/relay.md](docs/relay.md).
Security review and residual risks are in [docs/audit.md](docs/audit.md).

## Verified transactions

Live Amoy + Stellar-testnet runs. Explorer bases:
`https://stellar.expert/explorer/testnet/tx/` and `https://amoy.polygonscan.com/tx/`.

### v2: hardened contract + creator pool (2026-12-25)

Stellar contract `CCQLPD7A52O7K2T2DAETLFMDMJWHV5TS6C5XORJQ4AIORIRJW2WGLW5P`
([lab.stellar.org](https://lab.stellar.org/r/testnet/contract/CCQLPD7A52O7K2T2DAETLFMDMJWHV5TS6C5XORJQ4AIORIRJW2WGLW5P)).

| Step | Transaction |
| - | - |
| Deploy settlement v2 (60s timelock) | [`529e3796…`](https://stellar.expert/explorer/testnet/tx/529e37964bab51c11b7f3fed71e62b6ddecdabe1760dc15370975041f21dd859) |
| Market created (end-time capped) | [`66b7fc8b…`](https://stellar.expert/explorer/testnet/tx/66b7fc8b4aa22893cadbb1d862cf094a3aeef32886e952e95df330f928dfbeef) |
| Pool created | [`25998d1f…`](https://stellar.expert/explorer/testnet/tx/25998d1f2ab25308dcfad92f9d771a3f3a23a3381c01e808bcccf238a3a3fb56) |
| Pool joined (200,000,000 stroops) | [`c0da5bcb…`](https://stellar.expert/explorer/testnet/tx/c0da5bcb0159ecf94c8e872a3526f5d2ddd269862a71fc3b5f0d311088c1dc94) |
| Trusted relay proposed (timelocked) | [`d36182cc…`](https://stellar.expert/explorer/testnet/tx/d36182cc2347881bb007a7d811634f0fa8d0191dc5ac2ef393f28c50837c1256) |
| Trusted relay applied (after 60s) | [`4f79597e…`](https://stellar.expert/explorer/testnet/tx/4f79597e5ea68b9be1949c2b4b2155e6b1281d612045a53ce92f83c06747d6ea) |
| `relayResult` on Amoy | [`0xf91ca048…`](https://amoy.polygonscan.com/tx/0xf91ca0487a2ac9c22c28b284f7fc4141aeda6048974e8412da54d2fbf0341e9d) |
| Axelar delivered (`ResultApplied`) | [`cc998ad7…`](https://stellar.expert/explorer/testnet/tx/cc998ad79e3be095739cacd5d7419d2025ad63da5222c5a61c25b69185faba97) |
| `claim_pool` (196,000,000 payout, 4,000,000 fee) | [`73a503d4…`](https://stellar.expert/explorer/testnet/tx/73a503d41d9500591c0f3ee73f2f7f64534e89ca1ae110cbdaaf50b7bece16e5) |

### v1: first round trip

| Step | Transaction |
| - | - |
| Deploy test USDC SAC | [`83cb6be0…`](https://stellar.expert/explorer/testnet/tx/83cb6be047902e823b84ed8678840125713a48fdaaccf1f9fb3355fbace7ee83) |
| Deploy settlement v1 | [`9bc90dfb…`](https://stellar.expert/explorer/testnet/tx/9bc90dfb52f099ca4bc597d55f59de4a3422fc5ec540b1a2087783237378b2ef) |
| Create market | [`44d590e4…`](https://stellar.expert/explorer/testnet/tx/44d590e4d01672c092a2c2e337741e9b12f7dac5595324192d937403da510fe6) |
| Set trusted relay | [`8a08a4a1…`](https://stellar.expert/explorer/testnet/tx/8a08a4a17e89b09ed36db19a0bce3e6acab20fd582604c2ff26a1f956f8a96da) |
| `relayResult` on Amoy | [`0x3e08468a…`](https://amoy.polygonscan.com/tx/0x3e08468a378e4afd1b91e59bceae920b702f80064f57c202bb68535466de947c) |
| `claim` (98,000,000 payout, 2,000,000 fee) | [`7478c867…`](https://stellar.expert/explorer/testnet/tx/7478c8670b7a24165803b1e21163905bb48ff2fa7f966eccae78b4b2b3cdaeeb) |

## Watch-outs

- **Two position systems, both read-only.** V1 reads CTF; V2 reads
  `PositionManager.getPayout` with position IDs derived from the conditionId
  ([analysis](docs/polymarket-v2-analysis.md)). No CLOB or order flow.
- **No short-ending markets.** `MIN_LEAD_TIME = 72h` and
  `MIN_BETTING_WINDOW = 24h` reject 5m/15m and same-day markets at creation.
- **Late betting.** `close_at` is capped by the curator-set Polymarket end time
  (`set_market_end`); betting after it reverts, so informed late stakers cannot
  drain early ones.
- **Refund path.** `refund_after` protects stakers if no result ever arrives.
- **CCTP decimals.** If you add cross-chain deposits, CCTP is 6 decimals and
  Stellar USDC is 7.
- **Legal.** Check betting rules where you launch and Polymarket's terms before
  real money.

## Not built yet

- A CCTP deposit/withdraw rail.
- Agents as another way to join pools.
- A UI.
