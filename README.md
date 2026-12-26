# Polymarket → Stellar result relay

Prediction markets live on Polymarket (Polygon). This repo settles them on
Stellar. Users stake Stellar USDC against a Polymarket `conditionId`, a small
Polygon contract reads the final result from Polymarket's own CTF contracts, and
sends it to Stellar over **Axelar GMP**. Money never leaves Stellar.

No liquidations, no leverage, no price-speed bots. The main market is an
escrowed CLOB with no designated market maker; an empty book shows "secondary
market not started". The original parimutuel path remains as legacy.

> Status: **testnet-stage prototype, not audited.** EVM: 37 unit + 8 fork.
> Soroban: 46 settlement + 29 CLOB. Indexer/keeper: 51 Python tests. The
> settlement relay is verified on Amoy + Stellar testnet. The CLOB is deployed
> and exercised live on Stellar testnet; the indexer defaults to direct Soroban
> RPC events (no Mercury JWT), the production frontend reads its live markets,
> and the keeper has created and registered a real Gamma market. Settlement is
> armed and time-gated by the CLOB close. Do not take real money yet.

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
  src/test.rs                         29 tests (orders, fractional amounts, complete sets, close, refund, resolution, Axelar)
indexer/                              event indexer + order-book API
  pm_indexer/                         XDR decoder, projections, FastAPI, CLI
  tests/                              50 tests (decode, RPC events, projections, API, reconciler, lock, ledger, matcher)
  README.md                           setup, API, webhook, limits
frontend/                             React + Vite prediction-market client
  src/pages/                          discovery, market detail, creator pools
  README.md                           design notes, routes, preview limits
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
The read-only book/trades/positions API is in `indexer/` and uses Soroban RPC
`getEvents` by default; Mercury Classic is optional. An empty book returns
`not_started`.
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

# Frontend (Vite dev server on port 12000)
cd frontend
npm install
npm run dev
```

The frontend includes a curator form at `/create`: paste a Polymarket market/event
URL, preview binary V1 candidates, and queue one for the keeper. The indexer
verifies each candidate against Polygon with `getOutcomeSlotCount`; conditions
absent from the CTF are shown as blocked, including Polymarket V2/PositionManager
markets. On the mock Amoy CTF, seed a test condition first with
`MockConditionalTokens.setCondition(conditionId, 2)`.

Deployment and the full testnet walkthrough are in [docs/relay.md](docs/relay.md).
Security review and residual risks are in [docs/audit.md](docs/audit.md).

## Verified transactions

Live Amoy + Stellar-testnet runs. Explorer bases:
`https://stellar.expert/explorer/testnet/tx/` and `https://amoy.polygonscan.com/tx/`.

### Deployed testnet contracts

Network: Stellar testnet (`Test SDF Network ; September 2015`).

| Contract | Address | Notes |
| - | - | - |
| Test USDC SAC | [`CDB3SJUMRT44476SBCSSWYTIWYOFOQW2SLBJMEABC5EHLHRR66IIWVOY`](https://lab.stellar.org/r/testnet/contract/CDB3SJUMRT44476SBCSSWYTIWYOFOQW2SLBJMEABC5EHLHRR66IIWVOY) | 7 decimals; issuer = deployer |
| `market-settlement` v2 | [`CCQLPD7A52O7K2T2DAETLFMDMJWHV5TS6C5XORJQ4AIORIRJW2WGLW5P`](https://lab.stellar.org/r/testnet/contract/CCQLPD7A52O7K2T2DAETLFMDMJWHV5TS6C5XORJQ4AIORIRJW2WGLW5P) | Legacy parimutuel + creator pools; unchanged |
| `prediction-market` CLOB v4 | [`CDU2OJQMXWV3PG52AIWA25RURWM7AAMDLFXMTQCIPZZLS2AJ25XCFYIM`](https://lab.stellar.org/r/testnet/contract/CDU2OJQMXWV3PG52AIWA25RURWM7AAMDLFXMTQCIPZZLS2AJ25XCFYIM) | Current ABI: refund + close-time guards |
| Amoy result relay → CLOB v4 | [`0x0B08fb089cC8FE3deFd7A69df2DCd5c14FE8B7E8`](https://amoy.polygonscan.com/address/0x0B08fb089cC8FE3deFd7A69df2DCd5c14FE8B7E8) | Destination is CLOB v4; current trusted relay |
| Amoy result relay → legacy | [`0x7002Bd2060C8829d659ddE0d6254293624f3855C`](https://amoy.polygonscan.com/address/0x7002Bd2060C8829d659ddE0d6254293624f3855C) | Still targets the v2 settlement contract |
| Axelar gateway | `CB2JYOOZPHO43R57TC5PXV22QICKIDC5NKRF62BZG2J6JYFUIQPIAYY3` | External testnet dependency |
| Axelar gas service | `CCLZOCGHHC6F6JCZHEUP53LDQHRBPPCNRYXOVFZFS3O63OGRC47CKCGV` | External testnet dependency |

The v4 CLOB is the only contract redeployed for the refund/close-guard change.
Settlement and USDC remain the previously verified deployments. The v3 CLOB
below is kept as a historical deployment.

### v4: refund and close-time guards (2026-12-25)

Stellar contract `CDU2OJQMXWV3PG52AIWA25RURWM7AAMDLFXMTQCIPZZLS2AJ25XCFYIM`
([lab.stellar.org](https://lab.stellar.org/r/testnet/contract/CDU2OJQMXWV3PG52AIWA25RURWM7AAMDLFXMTQCIPZZLS2AJ25XCFYIM)).
This is the current ABI: `create_market(market_id, close_at, refund_after)` plus
`refund`.

Test market `cdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcd`
with `close_at=1798331137` and `refund_after=1798935937`.

| Step | Transaction |
| - | - |
| Upload refund/guard wasm | [`992de5d1…`](https://stellar.expert/explorer/testnet/tx/992de5d1cc203bf0eb5aad55c435aec93320d70b082adc444025a6c9359791c3) |
| Deploy CLOB v4 | [`c4fd7746…`](https://stellar.expert/explorer/testnet/tx/c4fd77467e9f4ba1730089b89473c0ae42724ee6a51fbe9bed664741d2eb4511) |
| Set trusted relay (`polygon-sepolia`, `0x7002Bd2060C8829d659ddE0d6254293624f3855C`) | [`be0cf38c…`](https://stellar.expert/explorer/testnet/tx/be0cf38ce631cc7f80efaec1a9cd08e605ae36b06e7fdf217722c955567e3098) |
| Set trusted relay (`polygon-sepolia`, `0x0B08fb089cC8FE3deFd7A69df2DCd5c14FE8B7E8`) | [`6055c082…`](https://stellar.expert/explorer/testnet/tx/6055c08257e51cd7a3e5870e5fbf38b583bda49eec719d5968eaf021beca0119) |
| Create market | [`bd6db258…`](https://stellar.expert/explorer/testnet/tx/bd6db258cdfb6bc561529fec83a5d644f90f801b79095fc2f2cda34619439436) |
| Split 100,000,000 stroops | [`2314464e…`](https://stellar.expert/explorer/testnet/tx/2314464e1fd034d62aabfbda06ea8f9b4898ace6b7830d12745953b2e36a945d) |
| Curator form → CLOB market (35 RT) | [`e8b44f7e…`](https://stellar.expert/explorer/testnet/tx/e8b44f7e82e9f498d5cc748993ca19d3d12629037550c2f596a4d46b1236dc0b) |
| Mock CTF seed for 35 RT | [`26f105cd…`](https://amoy.polygonscan.com/tx/26f105cdc8d9287083df3b5e92d9af34c9db2817535660579d2f7ab135143954) |
| Curator form → relay registration | [`a4868b42…`](https://amoy.polygonscan.com/tx/a4868b423d5d18b03ca5edd9d1525754199f44114349c50a35d6f2a78a911c3f) |

Observed `market()` after split: close `1798331137`, refund `1798935937`,
collateral `100000000`, YES/NO supply `100000000`. A live `create_market` with a
60-second close lead was rejected with `Contract(22)` (`InvalidClose`). The full
refund path is covered by the Rust tests; the live market is deliberately more
than 24 hours from close, so it cannot be resolved in this run.

The curator form test used condition
`0x7941feae613438e2f3ed251a8a92af6444c337c4a6d49443e60c91b21b30a8ff`
("Angry Birds Movie 3 ≥35 Rotten Tomatoes"). The indexer's Polygon
`getOutcomeSlotCount` preflight blocked the other event markets that are absent
from the mock CTF. After seeding the mock condition, the keeper recovered the
already-created Stellar market, registered it on the relay, and reported `ready`.

### CLOB v4 relay target + live keeper (2026-12-26)

The original Amoy relay still targets the legacy v2 settlement contract. Its
destination change has a 2-day timelock, so a fresh relay was deployed with
CLOB v4 as the immutable constructor destination. CLOB v4 then switched its
trusted relay, which is an immediate owner call.

| Step | Transaction / address |
| - | - |
| Deploy Amoy relay → CLOB v4 | [`0x0B08fb08…`](https://amoy.polygonscan.com/address/0x0B08fb089cC8FE3deFd7A69df2DCd5c14FE8B7E8) (tx [`7d356520…`](https://amoy.polygonscan.com/tx/7d3565201ca247ef0347f175f20c2d28c86aab20b454bad3ca6216871316e079)) |
| CLOB `set_trusted_relay("polygon-sepolia", 0x0B08…)` | [`6055c082…`](https://stellar.expert/explorer/testnet/tx/6055c08257e51cd7a3e5870e5fbf38b583bda49eec719d5968eaf021beca0119) |
| Mock CTF condition set (2 slots) | [`e3e6b3eb…`](https://amoy.polygonscan.com/tx/e3e6b3eb9144fe35f2aa4370097c934ea61f82fa1c3121c613581de7222f0d86) |
| Mock CTF result seeded NO | [`1713b45b…`](https://amoy.polygonscan.com/tx/1713b45bba42ec392cedf663a5cace00e3a6cb7ca178bcafdcf6711baef0489c) |
| Keeper created CLOB market | [`3b81e63a…`](https://stellar.expert/explorer/testnet/tx/3b81e63a2fd7a712111d009e8e61ee921176bc64eff4479909ffab5f0243a05d) |
| Keeper registered relay market | [`8f96bb1e…`](https://amoy.polygonscan.com/tx/8f96bb1e9dd4c1e68850a5aed6bacf6dea761f47aa7ac1988839df8239ed5d3c) |

Keeper condition: `0x010959a0dc02a26610038d024375095c9d5c9b6e5727333f2eb57020263007b3`
(real Gamma market, V1 CTF, non-neg-risk). CLOB market closes at
`1798466400` (2026-12-28 14:00 UTC) and refunds open at `1799071200`.
Registration on the relay is confirmed. The Amoy mock CTF result was seeded as
NO (`setPayout(0, 1)`) to exercise the time-gated settlement path; this is a
testnet fixture, not a claim about the real outcome. The keeper is running in
follow mode and currently reports
`CTF result is available before the Stellar close time`, so the first possible
Axelar delivery is after 2026-12-28 14:00 UTC.

### v3: fractional CLOB + matcher live test (2026-12-25)

Stellar contract `CAP4ICBWMWIYRCB2QQDDEA4BMM7EJRQKBKOIN66DHLCSR3XXQW2XIU72`
([lab.stellar.org](https://lab.stellar.org/r/testnet/contract/CAP4ICBWMWIYRCB2QQDDEA4BMM7EJRQKBKOIN66DHLCSR3XXQW2XIU72)).
Test market `e23a10fa307df45e1e7d6dc5f79308dc043f948829717acd78b007e73eb37a51`
resolved YES.

| Step | Transaction |
| - | - |
| Upload fractional CLOB wasm | [`48f332a3…`](https://stellar.expert/explorer/testnet/tx/48f332a3447bc2524cb53fd3877cb80cdc76e99b18f5fe58976ac09627aa4941) |
| Deploy CLOB | [`c66ff23d…`](https://stellar.expert/explorer/testnet/tx/c66ff23d1c65172b23256adb4968cdee5cba5e4ddcb275b7dac45af079cfbcc2) |
| Create market | [`42ee4ba1…`](https://stellar.expert/explorer/testnet/tx/42ee4ba17e7020c03ba407a6c0250668e6feb49479dd3064bcecc5d33c84709c) |
| Matcher `match_orders` (1.5 shares) | [`eb4876de…`](https://stellar.expert/explorer/testnet/tx/eb4876de84bda4b294ea4e4df3719ead9821504f341c7833ac01952112a68b31) |
| `match_buy_orders` complete-set mint | [`0904a745…`](https://stellar.expert/explorer/testnet/tx/0904a7450b28bb9c02828e1f03b74e27106c83e60682a85d78b38957a6433f73) |
| `match_sell_orders` complete-set merge | [`146ca7fc…`](https://stellar.expert/explorer/testnet/tx/146ca7fcf9837d8f5e235d67558d5f283a8a2126edb90d8aebae01c119b27465) |
| `transfer_outcome` (0.1 share) | [`6f313310…`](https://stellar.expert/explorer/testnet/tx/6f313310e1610772454e5a90f8ba828efd6b3364d285542737f02e254107bb1c) |
| `merge` (0.5 shares) | [`3c70f247…`](https://stellar.expert/explorer/testnet/tx/3c70f2473628862047ab234b36a1ab4c422bcc1cf7634d32b416555a0cc7a99d) |
| Resolve YES | [`fc5c9483…`](https://stellar.expert/explorer/testnet/tx/fc5c948337f013100c6cecfe3cde6e6f0cbb83784d143f1314e16bd661fb7e62) |
| Redeem Alice (34 shares) | [`74dce998…`](https://stellar.expert/explorer/testnet/tx/74dce998e42d75a9d587c8c6f1cb1624b4386086515e75f252a31fc8705c4c43) |
| Redeem Bob (31 shares) | [`9c7dbd73…`](https://stellar.expert/explorer/testnet/tx/9c7dbd73261594cb178e5ca54967548fbe6a1017971984b2bbeac073186a67eb) |

Observed: 1.5-share same-outcome match through the matcher produced
45,000,000 / 15,000,000 YES balances; fractional complete-set mint moved
collateral to 75,000,000, then sell/sell and free merge reduced it to
65,000,000. After YES resolution the two redeems paid 34,000,000 and
31,000,000, and the market ended with zero collateral and zero supplies.
The matcher read synthetic DB rows containing the live order IDs; the
submission and all contract calls were live. The current indexer no longer
needs a Mercury JWT because it reads Soroban RPC events directly.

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
  ([analysis](docs/polymarket-v2-analysis.md)). The CLOB keeper deliberately
  accepts only binary V1/CTF markets and rejects V2 markets, so it supports one
  position system first.
- **No short-ending markets.** `MIN_LEAD_TIME = 72h` and
  `MIN_BETTING_WINDOW = 24h` reject 5m/15m and same-day markets at creation.
- **Late betting.** The CLOB requires `close_at` to be at least 24 hours after
  creation and rejects markets ending more than 365 days out. The keeper sets
  `close_at` one hour before Polymarket's Gamma `endDate`; the contract cannot
  verify the off-chain result time by itself.
- **Refund path.** CLOB refunds open 7 days after close. Holders get 50% of
  every free YES/NO share, which returns 1 USDC per complete set. Active buy
  and sell orders must be cancelled first so escrow returns to the owner.
  Resolution is rejected once the refund window opens.
- **Keeper/curator.** The keeper can register the CTF market on Polygon, create
  the matching CLOB market on Stellar, watch CTF resolution, submit
  `relayResult`, retry failures, and POST alerts. It refuses to relay a result
  before the Stellar close time or after the refund window opens.
- **CCTP decimals.** If you add cross-chain deposits, CCTP is 6 decimals and
  Stellar USDC is 7.
- **Legal.** Check betting rules where you launch and Polymarket's terms before
  real money.

## Not built yet

- A CCTP deposit/withdraw rail.
- Agents as another way to join pools.
- Wallet-signed trading in the frontend; the current client is read-only plus the curator form.
- An on-chain timelock for CLOB resolver/relay changes.
- Mainnet audit, legal review, and production monitoring.
