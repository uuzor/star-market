# Polymarket → Stellar result relay

> **Live on Vercel:** https://star-market-seven.vercel.app · [API health](https://star-market-seven.vercel.app/api/health) · [API docs](https://star-market-seven.vercel.app/api/docs)

Prediction markets live on Polymarket (Polygon). This repo settles them on
Stellar. Users stake Stellar USDC against a Polymarket `conditionId`, a small
Polygon contract reads the final result from Polymarket's own CTF contracts, and
sends it to Stellar over **Axelar GMP**. Money never leaves Stellar.

No liquidations, no leverage, no price-speed bots. The main market is an
escrowed CLOB with no designated market maker; an empty book shows "secondary
market not started". The original parimutuel path remains as legacy.

> Status: **testnet-stage prototype, not audited.** EVM: 53 tests (44 unit +
> 9 mainnet-fork) pass. Soroban: 51 CLOB tests. Indexer/keeper: 97 Python tests.
> Frontend build passes.
> The relay is deployed on Amoy and the Stellar CLOB trusts it. A real result
> was relayed through Axelar and approved by the Stellar gateway. A second
> relay with the time-relaxed clone as destination approved a message in about
> 40 seconds; that approved message was executed into the clone and 5 USDC was
> redeemed. Production CLOB execution is still time-gated by its `end_time`.
> The indexer defaults to direct Soroban RPC events (no
> Mercury JWT); the frontend reads live markets and signs CLOB trades with
> Freighter. Do not take real money yet.

## Live deployment

| Service | Link |
| - | - |
| Web app | https://star-market-seven.vercel.app |
| API markets | https://star-market-seven.vercel.app/api/markets |
| API health | https://star-market-seven.vercel.app/api/health |
| API docs | https://star-market-seven.vercel.app/api/docs |
| Keeper daemon project (no UI) | https://star-market-keeper.vercel.app |
| Main Vercel project | https://vercel.com/uuzors-projects/star-market |
| Keeper Vercel project | https://vercel.com/uuzors-projects/star-market-keeper |

Both Vercel projects are connected to `uuzor/star-market` on GitHub. Production
currently tracks `add-star-market-stack`; switch the production branch to `main`
after that branch is merged. `star-market` runs the web app, API, and
`indexer-sync` daemon. `star-market-keeper` runs the keeper daemon with its
signing keys isolated from the public app. Postgres is Neon `star-market-db`.

> Deployment note: this is a testnet deployment on Vercel Hobby. The two
> always-on 1 GiB daemons exceed Hobby's monthly runtime allowance; upgrade to
> Pro for continuous operation.

### VPS / Docker Compose

The VPS runtime is in `docker-compose.yml`; it runs Caddy, the API, the
indexer-sync worker, the keeper, and PostgreSQL. Setup, TLS, environment files,
and the Octopus SSH target are documented in [deploy/README.md](deploy/README.md).
Vercel remains live until the VPS cutover.

## Layout

```
src/                                  Polygon (Foundry)
  PolymarketResultRelay.sol           reads CTF payout, relays via Axelar
  ResultPayload.sol                   43-byte wire format (encode)
  interfaces/                         Axelar gateway + gas service + CTF
test/
  PolymarketResultRelay.t.sol         44 unit tests (incl. cross-language golden vector)
  RelayFork.t.sol                     9 fork tests vs real CTF + PositionManager (binary, multi, void, V2 payout)
  mocks/                              mock CTF / gateway / gas service
script/Deploy.s.sol                   deploy relay (and a mock CTF for Amoy)
stellar/contracts/prediction-market/  Stellar (Soroban, Rust) — main market CLOB
  src/lib.rs                          outcome ledger + split/merge + escrowed orders + matching + resolve/redeem
  src/test.rs                         51 tests (orders, fractional amounts, N-outcome complete sets, close, refund, resolution, Axelar)
indexer/                              event indexer + order-book API
  pm_indexer/                         XDR decoder, projections, FastAPI, CLI
  tests/                              97 tests (decode, RPC events, projections, API, reconciler, lock, ledger, matcher)
  README.md                           setup, API, webhook, limits
frontend/                             React + Vite prediction-market client
  src/pages/                          discovery, market detail, creation, settlements
  README.md                           design notes, routes, preview limits
docs/relay.md                         design, verified addresses, testnet runbook, risks
docs/audit.md                         review: fund-loss findings, fixes, residual risks
docs/roadmap.md                       phases, off-chain services, decisions
docs/contracts-backlog.md             contract milestone status
docs/polymarket-v2-analysis.md        V1 vs V2 market census and V2 decision
docs/prediction-market-clob.md        CLOB model, matching cases, invariants, MVP limits
docs/cctp-deposit.md                  CCTP route, official-USDC migration, deposit/trade flow
```

## Main market: CLOB

`stellar/contracts/prediction-market` implements the Polymarket-style venue:

- N-outcome ledger (2–32); one winning share redeems 1 USDC, void pays an equal share of collateral.
- Split 1 USDC into one share per outcome, merge one of each back.
- Escrowed limit orders; buy escrows USDC, sell escrows shares.
- Anyone can match; there is no designated market maker and no operator key.
- Buy one order per outcome at prices summing to at least 1 mints a complete
  set; sell one order per outcome at prices summing to at most 1 merges. The
  contract settles the crossing set pro-rata, so buyers pay at most their limits
  and sellers receive at least their floors. The frontend submits
  `match_complete_set_buy` / `match_complete_set_sell` when a new order plus
  resting same-side orders on the other outcomes cross; the optional matcher
  covers the binary case.
- Trading stops at `close_at`; the resolver or Axelar sets the outcome; holders redeem.
- Axelar path: `execute` validates the gateway message and trusted relay, decodes
  the 43-byte Polymarket result, and resolves after `end_time`. Manual resolver stays.
- No orders means no secondary market; the UI can show "not started".

No creator fee, no AMM, optional off-chain matcher, fractional orders, 2–32 outcomes.
The read-only book/trades/positions API is in `indexer/` and uses Soroban RPC
`getEvents` by default; Mercury Classic is optional. An empty book returns
`not_started`.
See [prediction-market-clob.md](docs/prediction-market-clob.md) and
[indexer/README.md](indexer/README.md).

### Testnet mirror mode

Amoy has no Polymarket CTF. Setting `TESTNET_MIRROR=true` in `indexer/.env`
lets the curator accept a direct CTF Gamma market whose condition is missing
from the Amoy mock, and lets the keeper create the matching Stellar market from
Gamma's outcome count. The keeper deliberately skips relay registration and
result relaying in this mode: the market is **refund-only** after its refund
deadline. The create page shows a testnet limitation banner and marks these
candidates as testnet mirrors. Never enable `TESTNET_MIRROR` on mainnet.

### V2 scope

Polymarket V2 PositionManager settlement is implemented in the EVM relay for
**binary markets only**, and it is **mainnet-only**. PositionManager exists on
Polygon mainnet (`0x006F54F7f9A22e0000CC2AB60031000000ae9fEF`), not on Amoy.
The Amoy relay is deployed with a zero PositionManager address, so V2
registration reverts with `V2NotConfigured`; the relay there supports direct CTF
only.

The curator, keeper, and create-market page currently expose direct CTF markets
only. V2 and neg-risk markets are filtered from the create picker, and neg-risk
remains unsupported at every layer. Exercise V2 against a Polygon mainnet relay
or the mainnet fork tests, not the Amoy deployment.

## Quick start

```bash
# One-time: vendor the Foundry test library if lib/forge-std is missing
forge install foundry-rs/forge-std --no-commit 2>/dev/null || true

# Polygon side: 53 tests (44 unit + 9 mainnet fork)
forge test

# Override the fork RPC if the default public endpoint is unavailable.
POLYGON_MAINNET_RPC_URL=https://polygon-bor-rpc.publicnode.com forge test --match-contract RelayFork

# Stellar side (needs Rust 1.84+ and rustup target: wasm32v1-none)
cd stellar && cargo test
cargo build --release --target wasm32v1-none

# Frontend (Vite dev server on port 12000)
cd frontend
npm install
npm run dev
```

The frontend includes a curator form at `/create`: paste a Polymarket market/event
URL, preview direct CTF candidates, and queue one for the keeper. The indexer
normally verifies each candidate against Polygon with `getOutcomeSlotCount`;
conditions absent from the CTF are shown as blocked, including Polymarket
V2/PositionManager markets. On Amoy with `TESTNET_MIRROR=true`, missing mock
conditions are accepted as refund-only testnet mirrors instead. Without mirror
mode, seed a test condition first with
`MockConditionalTokens.setCondition(conditionId, 2)`.

The `/settlements` page is the public lifecycle ledger: it lists every indexed
market (and pending curator request), tracks creation, close, Polygon relay,
Axelar delivery, and resolution, and links each available transaction hash to
Stellar Expert or Amoy Polygonscan.

Deployment and the full testnet walkthrough are in [docs/relay.md](docs/relay.md).
Security review and residual risks are in [docs/audit.md](docs/audit.md).

## Verified transactions

Live Amoy + Stellar-testnet runs. Explorer bases:
`https://stellar.expert/explorer/testnet/tx/` and `https://amoy.polygonscan.com/tx/`.

### Deployed testnet contracts

Network: Stellar testnet (`Test SDF Network ; September 2015`).

| Contract | Address | Notes |
| - | - | - |
| Official testnet USDC SAC | [`CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA`](https://lab.stellar.org/r/testnet/contract/CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA) | Current quote asset; Circle-issued, 7 decimals |
| `prediction-market` CLOB v7 | [`CCTWQIE2IK2BZ25N7UHW5ELZC4J26CZ2QV4MP2DHVESE3QE7O24UTDVA`](https://lab.stellar.org/r/testnet/contract/CCTWQIE2IK2BZ25N7UHW5ELZC4J26CZ2QV4MP2DHVESE3QE7O24UTDVA) | Current CLOB; crossing/pro-rata complete sets; official USDC; 2–32 outcomes |
| `prediction-market` CLOB v6 (legacy) | [`CAYNISV7JNHHOLIWS25GLCIQSCU2DVGCT2SZM6LI6MVIZHYFSA2WO3BR`](https://lab.stellar.org/r/testnet/contract/CAYNISV7JNHHOLIWS25GLCIQSCU2DVGCT2SZM6LI6MVIZHYFSA2WO3BR) | Historical exact-complement CLOB; old markets only |
| Amoy result relay → CLOB v7 | [`0xAaf09aCEBB9bAa77A3B518D2f331438624D0EBC3`](https://amoy.polygonscan.com/address/0xAaf09aCEBB9bAa77A3B518D2f331438624D0EBC3) | Current v7 relay; deployed 2026-12-27 |
| Amoy result relay → CLOB v6 (legacy) | [`0xb1D720C25D9f16F184f936e1EF107343b72673AD`](https://amoy.polygonscan.com/address/0xb1D720C25D9f16F184f936e1EF107343b72673AD) | Legacy relay for v6 markets |
| `prediction-market` CLOB v5 (legacy) | [`CCJU27MHDRNIPP4I5PXRCVCRW5GHQ2JFQDUV7MGRJ3FTKLMKYOGXSJV4`](https://lab.stellar.org/r/testnet/contract/CCJU27MHDRNIPP4I5PXRCVCRW5GHQ2JFQDUV7MGRJ3FTKLMKYOGXSJV4) | Historical; official USDC collateral |
| Amoy result relay → CLOB v5 (legacy) | [`0x5ca0f5434d3Bb843FF080cD162A7cD2fB34b0428`](https://amoy.polygonscan.com/address/0x5ca0f5434d3Bb843FF080cD162A7cD2fB34b0428) | Historical |
| Test USDC SAC (legacy) | [`CDB3SJUMRT44476SBCSSWYTIWYOFOQW2SLBJMEABC5EHLHRR66IIWVOY`](https://lab.stellar.org/r/testnet/contract/CDB3SJUMRT44476SBCSSWYTIWYOFOQW2SLBJMEABC5EHLHRR66IIWVOY) | Historical custom asset; issuer = deployer |
| `prediction-market` CLOB v4 (legacy) | [`CDU2OJQMXWV3PG52AIWA25RURWM7AAMDLFXMTQCIPZZLS2AJ25XCFYIM`](https://lab.stellar.org/r/testnet/contract/CDU2OJQMXWV3PG52AIWA25RURWM7AAMDLFXMTQCIPZZLS2AJ25XCFYIM) | Historical; custom USDC collateral |
| Amoy result relay → CLOB v4 (legacy) | [`0x0B08fb089cC8FE3deFd7A69df2DCd5c14FE8B7E8`](https://amoy.polygonscan.com/address/0x0B08fb089cC8FE3deFd7A69df2DCd5c14FE8B7E8) | Historical |
| Axelar gateway | `CB2JYOOZPHO43R57TC5PXV22QICKIDC5NKRF62BZG2J6JYFUIQPIAYY3` | External testnet dependency |
| Axelar gas service | `CCLZOCGHHC6F6JCZHEUP53LDQHRBPPCNRYXOVFZFS3O63OGRC47CKCGV` | External testnet dependency |

The v7 CLOB is collateralized in Circle's official testnet USDC. Users need
an official USDC trustline before they can receive, split, or trade. The v4 and
v6 CLOBs and custom test USDC below are kept as historical deployments.

The deployed v7 relay predates the nonzero `minGas` constructor guard
(`minGas()` returns 0). Before production, call `setMinGas(0.01 ether)` as the
relay owner or redeploy with `MIN_GAS`; the source now rejects zero.

The v7 CLOB wasm also predates the timelocked resolver/relay setters in this
tree. Redeploy the contract before relying on the timelock; the v7 wasm hash
above is historical.

### CLOB v7: crossing/pro-rata complete sets (2026-12-27)

CLOB v7 adds pro-rata settlement for crossing complete sets. It keeps official
USDC, the same owner/resolver/gateway, and trusts the new Amoy relay for
`polygon-sepolia`. The old relay remains available for v6 markets.

| Step | Transaction / address |
| - | - |
| CLOB v7 | [`CCTWQIE2IK2BZ25N7UHW5ELZC4J26CZ2QV4MP2DHVESE3QE7O24UTDVA`](https://lab.stellar.org/r/testnet/contract/CCTWQIE2IK2BZ25N7UHW5ELZC4J26CZ2QV4MP2DHVESE3QE7O24UTDVA) |
| Wasm hash | `4486a02b5877b898f3277701a96f3bfd8abad9a5e7a816f241975228069ca571` |
| Deploy Amoy relay → v7 | [`0xAaf09aCEBB9bAa77A3B518D2f331438624D0EBC3`](https://amoy.polygonscan.com/address/0xAaf09aCEBB9bAa77A3B518D2f331438624D0EBC3) (tx [`4032597f…`](https://amoy.polygonscan.com/tx/4032597f20942006b373e6edbebc4aa6c49920e8adbf2b7d1954fac2702c0f06)) |
| Trusted relay set | [`89b81962…`](https://stellar.expert/explorer/testnet/tx/89b819626395f78d7f3bd68a11b56628c90fbfb9060f3c08b7b9fd1f7db5d58d), `polygon-sepolia` / `0xAaf09aCE…` |
| Smoke market created | [`0cb1d91f…`](https://stellar.expert/explorer/testnet/tx/0cb1d91fa20d204dd65c26ea6ca4be64e375ce24c2d772b6f498cde0f2c657e2) |
| Split 1 USDC | [`b47c0269…`](https://stellar.expert/explorer/testnet/tx/b47c02693251efb988e57aa3a28e558093959000a2f60234539de38e329e4e89) |
| Merge 1 USDC | [`32d28eaa…`](https://stellar.expert/explorer/testnet/tx/32d28eaae40604f1e901101769614dcc4e7131bb4729c0afe10ecb32c93dbb19) |

The smoke run conserved USDC: the owner balance moved from `36.6444473` to
`35.6444473` on split and back to `36.6444473` on merge.

### CLOB v6: relay and settlement test (historical, 2026-12-26)

CLOB v6 kept the same official-USDC collateral and added the then-current
`PolymarketResultRelay` destination. The relay was deployed to Amoy and the
Stellar CLOB trusts it for `polygon-sepolia`. Only direct CTF markets are
enabled on this relay: `positionManager()` is the zero address, so the V2
position-system path reverts.

| Step | Transaction / address |
| - | - |
| CLOB v6 | [`CAYNISV7JNHHOLIWS25GLCIQSCU2DVGCT2SZM6LI6MVIZHYFSA2WO3BR`](https://lab.stellar.org/r/testnet/contract/CAYNISV7JNHHOLIWS25GLCIQSCU2DVGCT2SZM6LI6MVIZHYFSA2WO3BR) |
| Trusted relay set on CLOB | ledger [`6459252`](https://stellar.expert/explorer/testnet/ledger/6459252), `polygon-sepolia` / `0xb1D720C2…` |
| 3-outcome market `0109…` created | ledger [`6459262`](https://stellar.expert/explorer/testnet/ledger/6459262); split 20 USDC at ledger [`6459263`](https://stellar.expert/explorer/testnet/ledger/6459263) |
| 2-outcome market `cdcd…` created | ledger [`6459275`](https://stellar.expert/explorer/testnet/ledger/6459275); split 5 USDC at ledger [`6459276`](https://stellar.expert/explorer/testnet/ledger/6459276) |
| Deploy Amoy relay → CLOB v6 | [`0xb1D720C25D9f16F184f936e1EF107343b72673AD`](https://amoy.polygonscan.com/address/0xb1D720C25D9f16F184f936e1EF107343b72673AD) (tx [`0x5e98df26…`](https://amoy.polygonscan.com/tx/0x5e98df26566d819cca249f44d29ecf44a9aded945ab2bc04976f959db613ecda)) |
| Relay destination | `stellar-2026-q1-2` / `CAYNISV7…` |
| Result relay tx (`cdcd…`, outcome 1) | [`0xab09552e…`](https://amoy.polygonscan.com/tx/0xab09552ed7a4664336a0501bee7b3a7c686e2c6232a97e84c6afa71badaddc4b) |
| Axelar message | `0xab09552ed7a4664336a0501bee7b3a7c686e2c6232a97e84c6afa71badaddc4b-3` |
| Gateway approval | ledger [`6459291`](https://stellar.expert/explorer/testnet/ledger/6459291) |
| Amoy deployer | `0xE78078e3385a478AbCfCf08C47d0adB9D5D505a6` |

The relay read the mock CTF payout, built the 43-byte payload, paid Axelar gas,
and emitted the GMP message. The Stellar gateway approved it. The production
`cdcd…` market has `end_time = 2026-12-29 22:20 UTC`; no `message_executed`
event is present yet because execution is time-gated by `end_time`.

### Time-relaxed Stellar settlement proof

A separate clone with zero close/end margins was used to exercise the full
Stellar payout path without waiting for the production schedule. It is a
test-only contract, not the production CLOB.

| Step | Transaction / address |
| - | - |
| Clone contract | `CDEHB7ZOS6SGTVOM3ZMAUD5EAQMTHEL7P3WHY2PSEL74PSZVLZBLSTPF` |
| Deploy clone | [`ef3456a3…`](https://stellar.expert/explorer/testnet/tx/ef3456a314f1673f3eeb51ebb4ac96f7b53cf91b55f865133397f2bc59b052c6) |
| Trust the test EOA as `polygon-sepolia` relay | [`15e60042…`](https://stellar.expert/explorer/testnet/tx/15e60042c3b5ef7bde7ff218650309dd687431f745e7ea606b47920987098c1e) |
| Create 2-outcome market `abab…` | [`0d4e4c39…`](https://stellar.expert/explorer/testnet/tx/0d4e4c3938e14ca100ec0bb0752cdddfa5aba9d7075932e6347977ee5b153ec1) |
| Split 5 USDC | [`04b8cf90…`](https://stellar.expert/explorer/testnet/tx/04b8cf90621448129fe3308c95bb23f9a2b6cf4bef1a41573d2dedfbd1429967) |
| Resolve outcome 1 | [`53e3fbaf…`](https://stellar.expert/explorer/testnet/tx/53e3fbafb952f0c99a3022d74cbf71a948fe6bd279556bb0c7bcfe153f84679c) |
| Redeem 5 USDC | [`4fb8f056…`](https://stellar.expert/explorer/testnet/tx/4fb8f0560db6ee74945f3e4fbbde23c4f254b12b0b57bdbd80b7a8c45e76d6f9) |

The redeem transferred exactly `50,000,000` stroops (5 USDC) from the clone to
the test account. This proves the Stellar resolve/redeem accounting live; it
does not replace a production Axelar execution run.

### Testnet USDC funding

For a browser user, the frontend wallet panel now walks through the same setup:

1. Fund the Stellar testnet account with XLM through
   [Friendbot](https://friendbot.stellar.org/).
2. Add the official USDC trustline (`GBBD47IF6…`) from the wallet panel.
3. Copy the address into the [Circle testnet faucet](https://faucet.circle.com/)
   and select **Stellar Testnet**.
4. Refresh the panel; the USDC balance is read from Horizon.

Do not introduce a mock USDC for the frontend: CLOB v7 hardcodes Circle's
official testnet USDC SAC. A mock would need its own SAC, trustline, and
contract deployment, and would make the UI diverge from the deployed market.

The protocol-level test account used a path payment instead:

| Step | Transaction / result |
| - | - |
| 30 XLM → 49.9833408 USDC | [`8b89468c…`](https://stellar.expert/explorer/testnet/tx/8b89468cdf3cdf9949fe609f955c39eb356130dad5136530006eab4d5af3f4ff) |
| Stellar test account | `GBBZBVXBGXLXTDXSRQRZDVNVNIAF3PSE5JHYG7W2MBCX5YKIDVJZZV5W` |
| Current USDC balance | `41.6444473` |

CCTP is still not used for settlement. If it is added for deposits later,
remember that CCTP delivers 6-decimal USDC while Stellar USDC uses 7 decimals.

### Axelar end-to-end execution proof

The earlier "underfunded gas" diagnosis was wrong. The failing clone attempt
paid Axelar gas and called the gateway from the EOA in two separate
transactions. The Stellar gateway only records a GMP message when
`GasService.pay_native_gas_for_contract_call` and `Gateway.call_contract` run
in the **same transaction**. A plain EOA cannot batch those calls, so the
gateway call alone produced no message ID. Axelarscan's GMP API also returns
no rows for Stellar messages, including the successful one, so it cannot be
used to judge Stellar delivery. Read the Stellar gateway's `message_approved`
events instead.

A new relay was deployed with the clone as its destination. Its
`relayResult` function makes both calls atomically. This produced message
`0xee7b932a…-3`; the Stellar gateway approved it at ledger `6461293`, about 40
seconds after the Amoy transaction. The approved message was then executed
into the clone with outcome 1. Redeeming the winner's 5 USDC left the market
with zero collateral and zero outstanding supplies.

| Step | Transaction / address |
| - | - |
| Clone-targeted relay | [`0xb3CB8892eBb2b2A4B2049B8cc5d62601FD5beF99`](https://amoy.polygonscan.com/address/0xb3CB8892eBb2b2A4B2049B8cc5d62601FD5beF99) |
| Deploy relay | [`0x8d2f92cb…`](https://amoy.polygonscan.com/tx/0x8d2f92cbd1e5816244ea89055d093baf142e41d00e8c7b13d6f4be54a3e40fc2) |
| Trust relay on clone | [`b66d1ffd…`](https://stellar.expert/explorer/testnet/tx/b66d1ffd6bad91e6d481897840de3e3e73e2d83a51c3998b2432d530248be1a5) |
| Create market `dddd…` | [`e127f704…`](https://stellar.expert/explorer/testnet/tx/e127f7046f67159cbd5b6a4d3d554e1cd438e7fbc8bf62c954ba2993bfbe37d8) |
| Split 5 USDC | [`bc3b13dc…`](https://stellar.expert/explorer/testnet/tx/bc3b13dc51d2944dcfa4f18849126049b5e0531270a7154dadc3d2521db86012) |
| Relay result (atomic gas + gateway call) | [`0xee7b932a…`](https://amoy.polygonscan.com/tx/0xee7b932a92d004c7702a8d29c63dc9b1946b12138d996d9702520d94c2fa27a7) |
| Axelar message | `0xee7b932a92d004c7702a8d29c63dc9b1946b12138d996d9702520d94c2fa27a7-3` |
| Gateway approval | ledger [`6461293`](https://stellar.expert/explorer/testnet/ledger/6461293) |
| Execute approved message | [`bdf6ffd0…`](https://stellar.expert/explorer/testnet/tx/bdf6ffd0a3c5901568f7c299404ea7b4f48ff688f1ab33822f758681fd9be794) |
| Redeem 5 USDC | [`747d273f…`](https://stellar.expert/explorer/testnet/tx/747d273f200b2ed75635f10abe4040cb6bb64b7673d98d9c3e48a04c51058fb3) |

The separate EOA gateway call that failed to produce a message is
[`0xa382b4c3…`](https://amoy.polygonscan.com/tx/0xa382b4c3a7c382be90096562fd3709dd845de0626cc969402c4a4107975d5afd).
It succeeded on Amoy and emitted the gateway event, but with no gas payment in
that same transaction Axelar never created or approved a GMP message.

Stellar testnet's relayer approved the message but did not submit an `execute`
transaction. The execution above was invoked manually against the approved
message. The keeper now closes that gap: after `relayResult` it records the
Axelar message id and payload, polls the gateway's `is_message_approved` view,
and calls `execute` on the destination after the market's `end_time`. Approval
alone does not move funds; the keeper skips `execute` after `refund_after` so
the refund path stays available.

### CLOB v5: official USDC migration (2026-12-26)

The previous CLOB used a deployer-issued test USDC. CCTP and Circle's testnet
faucet both mint Circle's official USDC, so the CLOB was redeployed with the
official SAC and a fresh Amoy relay.

| Step | Transaction / address |
| - | - |
| Official USDC trustline | [`2333fef0…`](https://stellar.expert/explorer/testnet/tx/2333fef09010e544d80dc572c1ac5a30d0dd6874690dde022c8ada71765a0e6e) |
| Upload CLOB wasm | [`35aa501c…`](https://stellar.expert/explorer/testnet/tx/35aa501c4f12456a12ee6978723f2b72e5b5fd25de24cce48605a6924fa2fed9) |
| Deploy CLOB v5 | [`ce8dc377…`](https://stellar.expert/explorer/testnet/tx/ce8dc3771412427b74457510083d12cf6e9b7a449cc388c808d0787a46402ad7) |
| CLOB v5 `set_trusted_relay("polygon-sepolia", 0x5ca0…)` | [`106242bb…`](https://stellar.expert/explorer/testnet/tx/106242bb2f66b72ac6836bc1d4e7b39bc598b57272e0acd3e352ce45ed9f8c6c) |
| Create market 35 RT | [`dc3718b6…`](https://stellar.expert/explorer/testnet/tx/dc3718b6d57960c3c10d99c887cccc384a2acf40120d999cb5aa76d3750c8627) |
| Create market 45 RT | [`379a6e47…`](https://stellar.expert/explorer/testnet/tx/379a6e47262ba349e2bdc5f639013f58b1b63c78deab592fe37688dbd041ee20) |
| Deploy Amoy relay → CLOB v5 | [`0x5ca0f543…`](https://amoy.polygonscan.com/address/0x5ca0f5434d3Bb843FF080cD162A7cD2fB34b0428) (tx [`162c54ee…`](https://amoy.polygonscan.com/tx/162c54ee1724f1f85c5ea7dd0d4ed470407a01b5353d97f269227a724ea183d1)) |
| Register 35 RT market on relay | [`f18c50c9…`](https://amoy.polygonscan.com/tx/f18c50c96ec0a9a5a5fb1e570c0fc3ba527a7c0d6237be6f2624deaf708a50bb) |
| Register 45 RT market on relay | [`b57f1750…`](https://amoy.polygonscan.com/tx/b57f17506d9552dc72fde4763f02cf8fe6987335d33501878661058e46846e51) |

The migration created fresh zero-liquidity markets with the same 32-byte condition
IDs. Existing v4 positions and volume remain on the old contract and are not
carried over.

### v4: refund and close-time guards (2026-12-25)

Stellar contract `CDU2OJQMXWV3PG52AIWA25RURWM7AAMDLFXMTQCIPZZLS2AJ25XCFYIM`
([lab.stellar.org](https://lab.stellar.org/r/testnet/contract/CDU2OJQMXWV3PG52AIWA25RURWM7AAMDLFXMTQCIPZZLS2AJ25XCFYIM)).
This was the custom-USDC deployment; the ABI is unchanged in v5.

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
trusted relay; the historical transaction used the retired immediate setter.
New changes use the 2-day timelock.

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

## Watch-outs

- **V2 is mainnet-only.** V1 reads CTF; V2 reads
  `PositionManager.getPayout` with position IDs derived from the conditionId
  ([analysis](docs/polymarket-v2-analysis.md)). The relay has a binary V2 path,
  but PositionManager is Polygon-mainnet-only. The Amoy relay has no
  PositionManager configured and rejects V2; the keeper and create page expose
  direct CTF markets only.
- **Late betting.** The CLOB stores Polymarket's `end_time`, requires
  `close_at <= end_time - 24h`, and rejects resolution before `end_time`. The
  keeper uses the same 24h margin.
- **Refund path.** CLOB refunds open 7 days after `end_time`. Holders get an
  equal share of collateral per free outcome share; a complete set returns
  1 USDC. Active buy and sell orders must be cancelled first so escrow returns
  to the owner.
  Resolution is rejected once the refund window opens.
- **Keeper/curator.** The keeper can register the CTF market on Polygon, create
  the matching CLOB market on Stellar, watch CTF resolution, submit
  `relayResult`, retry failures, and POST alerts. It refuses to relay a result
  before the Stellar end time or after the refund window opens.
- **CCTP decimals.** If you add cross-chain deposits, CCTP is 6 decimals and
  Stellar USDC is 7.
- **Legal.** Check betting rules where you launch and Polymarket's terms before
  real money.

## Not built yet

- A CCTP deposit/withdraw rail. The official-USDC CLOB is now deployed; the
  cross-chain deposit is deliberately deferred (see
  [docs/cctp-deposit.md](docs/cctp-deposit.md)).
- Creator-hosted pools and creator fee policy.
- Gamma metadata snapshots (the on-chain hash/URI anchor and indexer table are
  done; title/tags/images enrichment is still client-side).
- Owner rotation remains a multisig operational step.
- Mainnet audit, legal review, and production monitoring.
