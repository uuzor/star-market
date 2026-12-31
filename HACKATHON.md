# Star Market

**Polymarket markets, settled on Stellar.**

Star Market is a non-custodial prediction-market venue on Stellar that mirrors real Polymarket markets. Users trade USDC-settled outcome shares on a Soroban CLOB. Polymarket remains the resolution source. A small Polygon contract reads the final Polymarket result and sends it to Stellar over Axelar GMP.

**Money never leaves Stellar. Axelar moves the result, not the collateral.**

- **Live app:** https://star-market-seven.vercel.app
- **API health:** https://star-market-seven.vercel.app/api/health
- **API docs:** https://star-market-seven.vercel.app/api/docs
- **Settlement ledger:** https://star-market-seven.vercel.app/settlements
- **Repository:** https://github.com/uuzor/star-market
- **Network:** Polygon Amoy + Stellar testnet
- **Collateral:** Circle official testnet USDC on Stellar

> Testnet prototype. Not audited. Do not use real money.

## The problem

Prediction-market liquidity and settlement live on one chain. Users and capital live on another. The usual answer is to bridge the money, deploy a copy of the venue, and invent a new resolution process. That adds bridge risk, fragments liquidity, and gives users another oracle to trust.

Star Market takes a narrower path:

1. Keep the money on Stellar.
2. Read the result from Polymarket's own on-chain contracts.
3. Move only the result across chains.
4. Let Stellar users trade and redeem locally.

## What it does

### 1. Mirrors real Polymarket markets

A curator pastes a Polymarket market or event URL into `/create`.

- The API resolves the URL through Gamma.
- It extracts the direct CTF `conditionId` and outcome count.
- It verifies the condition on Polygon with `getOutcomeSlotCount`.
- It rejects unsupported markets instead of silently creating an unbacked one.
- The request is queued in Postgres.
- The keeper creates the matching Stellar CLOB market and registers it on the Polygon result relay.

The Stellar market ID is the 32-byte Polymarket condition ID, so the market keeps a stable link back to its source.

### 2. Provides a real order book, not a price bot

The Soroban CLOB supports:

- 2-32 outcomes.
- Splitting 1 USDC into one share per outcome.
- Merging one share of each outcome back into 1 USDC.
- Escrowed limit buys and sells.
- Permissionless matching by anyone.
- Complete-set crossing across outcomes, settled pro-rata.
- Fractional orders.
- Cancel, redeem, and refund paths.

There is no designated market maker, no AMM, and no operator key for matching. An empty book shows "secondary market not started."

### 3. Settles through Axelar without moving funds

After a market resolves:

1. Anyone calls `relayResult(conditionId)` on the Amoy relay.
2. The relay reads `payoutNumerators` / `payoutDenominator` from Polymarket's CTF contract.
3. It builds a 43-byte result payload.
4. It pays Axelar gas and calls the Axelar gateway in the **same transaction**.
5. Axelar delivers the message to the Stellar gateway.
6. The keeper, or anyone, calls `execute` on the Stellar CLOB.
7. The CLOB validates the Axelar gateway message and the trusted `(source_chain, source_address)` pair.
8. The winning outcome is stored after `end_time`.
9. Winners redeem 1 USDC per winning share.

The collateral stays in the Stellar CLOB the entire time. The cross-chain message contains a result, not a token transfer.

### 4. Makes every step auditable

The `/settlements` page is a public lifecycle ledger. For each market it shows:

- Curator request
- Stellar market creation
- Polygon relay registration
- Result relay transaction
- Axelar message ID
- Gateway approval
- Stellar execution
- Resolution
- Links to Stellar Expert and Amoy Polygonscan

## How it flows

### Market creation

```text
Polymarket URL
      |
      v
Gamma API -> direct CTF condition + outcome count
      |
      v
Polygon CTF getOutcomeSlotCount  (reject unsupported markets)
      |
      v
Postgres curator queue
      |
      v
Keeper
  |-- create Stellar CLOB market
  |-- register market on Amoy relay
  `-- record every transaction
      |
      v
/settlements lifecycle view
```

The keeper closes betting well before resolution. Stellar requires `close_at <= end_time - 24h`, and the keeper uses the same margin. A market cannot resolve before `end_time`.

### Trading

```text
Stellar USDC
      |
      +--> split 1 USDC -> one share per outcome
      |
      +--> place escrowed limit order
      |       |
      |       +--> anyone matches
      |       +--> complete-set buy/sell across outcomes
      |
      +--> merge a complete set -> 1 USDC
      |
      `--> cancel order -> escrow returns
```

Trades settle directly against the CLOB. There is no separate exchange custody step.

### Settlement

```text
Polymarket CTF result on Polygon
      |
      v
PolymarketResultRelay.relayResult(conditionId)
  |-- read payout
  |-- encode 43-byte payload
  |-- pay Axelar gas
  `-- gateway.callContract(...)          [atomic]
      |
      v
Axelar validators
      |
      v
Stellar Axelar gateway
      |
      v
PredictionMarket.execute(...)
  |-- verify gateway caller
  |-- verify trusted relay for polygon-sepolia
  |-- decode result
  `-- store outcome after end_time
      |
      v
Winners redeem 1 USDC per winning share
```

If no result ever arrives, refunds open 7 days after `end_time`. A complete set returns 1 USDC; free outcome shares split the remaining collateral equally. Active orders must be cancelled first so escrow returns to the owner.

## What is live now

| Component | Deployment |
| - | - |
| Web app | https://star-market-seven.vercel.app |
| API | https://star-market-seven.vercel.app/api |
| API docs | https://star-market-seven.vercel.app/api/docs |
| Settlement ledger | https://star-market-seven.vercel.app/settlements |
| Keeper daemon | https://star-market-keeper.vercel.app |
| Stellar CLOB v7 | [`CCTWQIE2IK2BZ25N7UHW5ELZC4J26CZ2QV4MP2DHVESE3QE7O24UTDVA`](https://lab.stellar.org/r/testnet/contract/CCTWQIE2IK2BZ25N7UHW5ELZC4J26CZ2QV4MP2DHVESE3QE7O24UTDVA) |
| Official testnet USDC SAC | [`CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA`](https://lab.stellar.org/r/testnet/contract/CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA) |
| Amoy result relay -> CLOB v7 | [`0xAaf09aCEBB9bAa77A3B518D2f331438624D0EBC3`](https://amoy.polygonscan.com/address/0xAaf09aCEBB9bAa77A3B518D2f331438624D0EBC3) |
| Axelar gateway on Stellar testnet | `CB2JYOOZPHO43R57TC5PXV22QICKIDC5NKRF62BZG2J6JYFUIQPIAYY3` |

The web app, API, indexer, and keeper are running on Vercel with Neon Postgres. The frontend signs CLOB trades with Freighter.

## Recent verified transactions

### Current CLOB v7 deployment and smoke market

| Step | Transaction |
| - | - |
| Deploy Amoy relay targeting CLOB v7 | [Polygonscan `4032597f...`](https://amoy.polygonscan.com/tx/4032597f20942006b373e6edbebc4aa6c49920e8adbf2b7d1954fac2702c0f06) |
| CLOB v7 trusts the relay for `polygon-sepolia` | [Stellar Expert `89b81962...`](https://stellar.expert/explorer/testnet/tx/89b819626395f78d7f3bd68a11b56628c90fbfb9060f3c08b7b9fd1f7db5d58d) |
| Create smoke market | [Stellar Expert `0cb1d91f...`](https://stellar.expert/explorer/testnet/tx/0cb1d91fa20d204dd65c26ea6ca4be64e375ce24c2d772b6f498cde0f2c657e2) |
| Split 1 USDC | [Stellar Expert `b47c0269...`](https://stellar.expert/explorer/testnet/tx/b47c02693251efb988e57aa3a28e558093959000a2f60234539de38e329e4e89) |
| Merge 1 USDC | [Stellar Expert `32d28eaa...`](https://stellar.expert/explorer/testnet/tx/32d28eaae40604f1e901101769614dcc4e7131bb4729c0afe10ecb32c93dbb19) |

### End-to-end Axelar execution proof

This run used a time-relaxed test clone so the Stellar `end_time` guard could be exercised without waiting for a real market's resolution time.

| Step | Transaction |
| - | - |
| Create market | [Stellar Expert `e127f704...`](https://stellar.expert/explorer/testnet/tx/e127f7046f67159cbd5b6a4d3d554e1cd438e7fbc8bf62c954ba2993bfbe37d8) |
| Split 5 USDC | [Stellar Expert `bc3b13dc...`](https://stellar.expert/explorer/testnet/tx/bc3b13dc51d2944dcfa4f18849126049b5e0531270a7154dadc3d2521db86012) |
| Relay result with atomic gas + gateway call | [Polygonscan `0xee7b932a...`](https://amoy.polygonscan.com/tx/0xee7b932a92d004c7702a8d29c63dc9b1946b12138d996d9702520d94c2fa27a7) |
| Axelar message | `0xee7b932a92d004c7702a8d29c63dc9b1946b12138d996d9702520d94c2fa27a7-3` |
| Stellar gateway approval | [ledger 6461293](https://stellar.expert/explorer/testnet/ledger/6461293) |
| Execute approved message | [Stellar Expert `bdf6ffd0...`](https://stellar.expert/explorer/testnet/tx/bdf6ffd0a3c5901568f7c299404ea7b4f48ff688f1ab33822f758681fd9be794) |
| Redeem 5 USDC | [Stellar Expert `747d273f...`](https://stellar.expert/explorer/testnet/tx/747d273f200b2ed75635f10abe4040cb6bb64b7673d98d9c3e48a04c51058fb3) |

The run proves the full path: Polymarket-style payout read on Polygon, Axelar delivery, gateway approval, Stellar execution, and redemption. Approval alone is not settlement; the separate Stellar `execute` transaction is what applies the result.

## Architecture

```text
Polygon Amoy                         Axelar GMP                 Stellar testnet
────────────                         ──────────                 ───────────────
Polymarket CTF / PositionManager
        |
        v
PolymarketResultRelay  ────────►  validators  ────────►  Axelar gateway
  reads payout                                               |
  encodes 43-byte result                                     v
  pays gas + calls gateway                           PredictionMarket CLOB
                                                       verifies sender
                                                       stores outcome
                                                       redeem / refund
```

| Layer | Stack |
| - | - |
| EVM relay | Solidity, Foundry, Axelar gateway + gas service, Polymarket CTF |
| Settlement | Soroban, Rust, Stellar USDC SAC, Axelar Soroban contracts |
| API | Python, FastAPI, SQLAlchemy, Postgres |
| Indexer | Soroban RPC `getEvents`, ledger enrichment |
| Keeper | Python daemon: create, register, relay, approve, execute, retry, alert |
| Frontend | React, Vite, Freighter, Stellar SDK |
| Hosting | Vercel + Neon Postgres |

## Safety and current limits

- **Testnet only.** No audit, no mainnet deployment, no real-money launch.
- **Polymarket V1 first.** The create flow supports direct CTF markets. V2 PositionManager is implemented for binary markets in the EVM relay, but it is Polygon-mainnet-only; the Amoy relay has no PositionManager configured. Neg-risk is unsupported.
- **Testnet mirror mode is refund-only.** When `TESTNET_MIRROR=true`, the keeper creates the Stellar market but deliberately skips relay registration and result relaying. Do not enable it on mainnet.
- **Late betting is blocked.** Trading closes at least 24 hours before `end_time`, and resolution cannot happen before `end_time`.
- **Refunds exist.** If no result arrives, refunds open 7 days after `end_time`.
- **CCTP is deferred.** The official-USDC CLOB is live, but the cross-chain deposit UI is not shipped. CCTP carries 6-decimal USDC; Stellar USDC uses 7 decimals.
- **Creator-hosted pools are not built yet.** The current product is the CLOB + curator + relay stack.
- **Legal review is required** before taking real money, including local betting rules and Polymarket's terms.

## Why this is different

- **No asset bridge in the settlement path.** Users keep trading against Stellar collateral. Axelar carries a 43-byte result message.
- **Polymarket is the source of truth.** The relay reads Polymarket's own payout contracts instead of introducing a new optimistic oracle or a trusted signer.
- **Permissionless settlement.** Anyone can call the relay; anyone can execute an approved Axelar message.
- **Real market structure.** The CLOB supports multi-outcome complete sets, escrowed orders, and permissionless matching. It is not a single-price clone.
- **The full lifecycle is visible.** The settlements page links the real transactions instead of showing a mock status.

## Run it locally

```bash
# Polygon contracts
forge test

# Soroban contracts
cd stellar && cargo test

# Indexer / API / keeper
cd indexer && pip install -r requirements.txt
python -m pm_indexer init-db
python -m pm_indexer serve

# Frontend
cd frontend && npm install && npm run dev
```

## More detail

- [Relay design, addresses, and runbook](docs/relay.md)
- [CLOB model and invariants](docs/prediction-market-clob.md)
- [Security review and residual risks](docs/audit.md)
- [Polymarket V1 vs V2 analysis](docs/polymarket-v2-analysis.md)
- [CCTP deposit design (deferred)](docs/cctp-deposit.md)
