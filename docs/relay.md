# Result relay: Polygon → Stellar over Axelar GMP

This is the risky piece: getting a resolved Polymarket result from Polygon onto
Stellar without a trusted off-chain signer. Money never leaves Stellar. The
Polygon contract reads the result from Polymarket's own contracts, and Axelar
delivers the bytes to Stellar.

```
Polymarket (CTF on Polygon)        Axelar GMP                  Stellar (Soroban)
──────────────────────────         ──────────                  ─────────────────
payoutNumerators/Denominator
        │
        ▼
PolymarketResultRelay.relayResult(conditionId)   payload (43 bytes)
        │  gateway.callContract(destChain, destAddr, payload)
        │  gasService.payNativeGasForContractCall{value}
        └──────────────► Axelar validators ──────────────► PredictionMarket.execute(...)
                                                              │ validate via gateway
                                                              │ check trusted relay
                                                              ▼
                                                          result stored → claim/refund
```

Anyone can call `relayResult` once the market is resolved. The caller pays the
Axelar gas and receives the excess refund.

## What is verified vs assumed

Verified on 2026-12-25:

- Axelar supports GMP to Stellar (Soroban) via Amplifier. Crates
  `stellar-axelar-std`, `stellar-axelar-gateway` (v2.0.1) build against
  `soroban-sdk` 25 and are used here.
- Polymarket's Conditional Tokens contract has code on Polygon mainnet
  (`eth_getCode` returned ~15 KB at `0x4D97…6045`).
- Addresses below are copied from Axelar's deployment config and Polymarket's
  contracts docs.

Not verified here:

- A live end-to-end run through Axelar's relayer. The tests use Axelar's own
  gateway test harness (real gateway contract, real signed approvals), not the
  production relayer network.
- Anything about fees you can charge, or betting legality in your jurisdiction.

## Addresses

### Axelar

| Environment | Axelar chain name | Gateway | Gas service |
| - | - | - | - |
| Polygon mainnet (137) | `Polygon` | `0x6f015F16De9fC8791b234eF68D486d2bF203FBA8` | `0x2d5d7d31F671F86C782533cc367F14109a082712` |
| Polygon Amoy (80002) | `Polygon-Sepolia` | `0xe432150cce91c13a887f7D836923d5597adD8E31` | `0xbE406F0189A0B4cf3A05C286473D23791Dd44Cc6` |
| Stellar mainnet | `stellar` | `CD6VSKXB4HY2DWU7EP2PUIYTBJBJ36LDJXEZN4NSXFYF5YP37DDFX6NF` | `CDZNIEA5FLJY2L4BWFW3P6WPFYWQNZTNP6ED2K5UHD5PNYTIMNFZDD3W` |
| Stellar testnet | `stellar-2026-q1-2` | `CB2JYOOZPHO43R57TC5PXV22QICKIDC5NKRF62BZG2J6JYFUIQPIAYY3` | `CCLZOCGHHC6F6JCZHEUP53LDQHRBPPCNRYXOVFZFS3O63OGRC47CKCGV` |

Stellar testnet resets wipe contracts and change the chain name (e.g.
`stellar-2026-q1-1` → `stellar-2026-q1-2`). Re-check the Axelar config after a
reset and run `proposeDestination` then `executeDestination` after the 2-day
timelock (or deploy with the new values).

`source_chain` on Stellar is the Axelar **chain key**, not the display name, and
it is lowercase: `polygon-sepolia`, `polygon`, `ethereum`. Use that exact string
in `propose_trusted_relay` / `execute_trusted_relay_change`. Display names like
`Polygon-Sepolia` do **not** match and
cause `UntrustedSender` (`Error(Contract, #3)`).

### Polymarket (Polygon mainnet 137)

| Contract | Address |
| - | - |
| Conditional Tokens (CTF) | `0x4D97DCd97eC945f40cF65F87097ACe5EA0476045` |
| pUSD collateral | `0xC011a7E12a19f7B1f670d46F03B03f3342E82DFB` |
| UMA CTF Adapter v3.1.0 | `0x157Ce2d672854c848c9b79C49a8Cc6cc89176a49` |
| Neg Risk Adapter (CTF) | `0xd91E80cF2E7be2e162c6513ceD06f1dD0dA35296` |
| PositionManager (V2) | `0x006F54F7f9A22e0000CC2AB60031000000ae9fEF` |

Polymarket has **two position systems**; both are supported **read-only**:

- CTF (V1): read `payoutDenominator` / `payoutNumerators`.
- PositionManager (V2): the conditionId is `bytes31` padded with a zero low
  byte; position IDs are `uint256(conditionId)` and `conditionId | 1`;
  resolution reads `getPayout(positionId, 1e6)`. Register with
  `registerMarket(id, PositionSystem.PositionManagerV2, 2)`.

No trading/CLOB integration is involved. Short-dated markets are filtered by
Stellar's `MIN_LEAD_TIME` (72h) and `MIN_BETTING_WINDOW` (24h).

## Live testnet deployment (verified 2026-12-25)

Amoy + Stellar testnet, full round trip with no manual steps:

| Contract | Address |
| - | - |
| Stellar settlement | `CDXIW2CXY5YJXPN5KJ74SDRALZKZW6PGBZ5LK6RZ5JXFYFWCPF4OHPRH` |
| Test USDC SAC (issuer = deployer) | `CDB3SJUMRT44476SBCSSWYTIWYOFOQW2SLBJMEABC5EHLHRR66IIWVOY` |
| Amoy mock CTF | `0x79e32C683087e7196aFC94283818deE4D5e5415d` |
| Amoy relay | `0x7002Bd2060C8829d659ddE0d6254293624f3855C` |

Observed: `relayResult` on Amoy → Axelar relayer delivered to Stellar in ~40s →
`ResultApplied` → `claim` paid 49 USDC and a 1 USDC fee on a 50 USDC pool at 2%.
The gateway's `source_address` was the checksummed EVM relay address; its
`source_chain` was `polygon-sepolia`.

The first attempt failed with `UntrustedSender` (`Error(Contract, #3)`) because
the trust key was stored as `Polygon-Sepolia` while Axelar sends `polygon-sepolia`.
Fixed by registering the lowercase chain key; no contract change needed.


### v5: CLOB v6 relay (legacy destination, 2026-12-26)

This relay targets CLOB v6. The relay reads the mock CTF on Amoy,
pays Axelar gas, and sends a 43-byte result payload to Stellar. The Stellar
gateway approved the message; execution is time-gated until the test market's
`end_time`, so no execution event is present yet.

| Item | Address |
| - | - |
| Stellar CLOB v6 | `CAYNISV7JNHHOLIWS25GLCIQSCU2DVGCT2SZM6LI6MVIZHYFSA2WO3BR` |
| Official testnet USDC SAC | `CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA` |
| Amoy relay (CLOB v6 destination) | `0xb1D720C25D9f16F184f936e1EF107343b72673AD` |
| Trusted relay key on CLOB | `polygon-sepolia` / `0xb1D720C25D9f16F184f936e1EF107343b72673AD` |
| Amoy mock CTF | `0x79e32C683087e7196aFC94283818deE4D5e5415d` |
| Axelar gateway (Stellar) | `CB2JYOOZPHO43R57TC5PXV22QICKIDC5NKRF62BZG2J6JYFUIQPIAYY3` |

The relay deployment is
[`0x5e98df26…`](https://amoy.polygonscan.com/tx/0x5e98df26566d819cca249f44d29ecf44a9aded945ab2bc04976f959db613ecda).
A result relay transaction
[`0xab09552e…`](https://amoy.polygonscan.com/tx/0xab09552ed7a4664336a0501bee7b3a7c686e2c6232a97e84c6afa71badaddc4b)
produced Axelar message `0xab09552e…-3`, which the Stellar gateway approved at
ledger 6459291. Its execution is time-gated until the market's `end_time`.

CLOB v7 (`CCTWQIE2IK2BZ25N7UHW5ELZC4J26CZ2QV4MP2DHVESE3QE7O24UTDVA`) uses a
separate relay at `0xAaf09aCEBB9bAa77A3B518D2f331438624D0EBC3`, deployed with v7 as its destination in tx
`4032597f20942006b373e6edbebc4aa6c49920e8adbf2b7d1954fac2702c0f06`. CLOB v7
trusts it for `polygon-sepolia`; the trusted-relay update is tx
`89b819626395f78d7f3bd68a11b56628c90fbfb9060f3c08b7b9fd1f7db5d58d`.

The v7 relay was deployed with `minGas = 0`. Before production, call
`setMinGas(0.01 ether)` as the relay owner or redeploy with `MIN_GAS`; the
source constructor now rejects zero.

### Gas payment and gateway call must be atomic

The first clone attempt paid gas and called the gateway in two separate EOA
transactions. Axelar never created a message for the gateway call, so the
Stellar gateway never approved it. `GasService.pay_native_gas_for_contract_call`
and `Gateway.call_contract` must execute in the same transaction; only a
contract can batch them. Axelarscan's GMP API does not index Stellar messages,
so an empty response there is not evidence that a message failed.

A clone-targeted relay at `0xb3CB8892eBb2b2A4B2049B8cc5d62601FD5beF99` makes
both calls atomically. Its message
`0xee7b932a92d004c7702a8d29c63dc9b1946b12138d996d9702520d94c2fa27a7-3` was
approved by the Stellar gateway at ledger 6461293, roughly 40 seconds after the
Amoy transaction. The approved message was then executed into the clone,
outcome 1 was applied, and 5 USDC was redeemed; collateral and supplies both
ended at zero.

Stellar testnet approved the message but did not submit the `execute`
transaction. The keeper now watches the gateway's `is_message_approved` view,
stores the Axelar message id and payload, and calls `execute` on the
destination after `end_time`. Approval alone does not settle a market; delivery
is the separate `execute` call. The keeper stops attempting delivery once
`refund_after` opens.

### v4: official-USDC CLOB v5 (2026-12-26)

The CLOB was redeployed with Circle's official testnet USDC SAC
`CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA`. A fresh Amoy relay
was deployed with CLOB v5 as its constructor destination; the old relay and
custom-USDC CLOB remain historical.

| Item | Address |
| - | - |
| Stellar CLOB v5 | `CCJU27MHDRNIPP4I5PXRCVCRW5GHQ2JFQDUV7MGRJ3FTKLMKYOGXSJV4` |
| Official testnet USDC SAC | `CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA` |
| Amoy relay (CLOB v5 destination) | `0x5ca0f5434d3Bb843FF080cD162A7cD2fB34b0428` |
| Trusted relay key on CLOB | `polygon-sepolia` / `0x5ca0f5434d3Bb843FF080cD162A7cD2fB34b0428` |
| Amoy mock CTF | `0x79e32C683087e7196aFC94283818deE4D5e5415d` |

Both live condition IDs were recreated on CLOB v5 and registered on the new
relay. The markets start with zero collateral and fresh order books; old v4
positions are not migrated.

### v3: relay destination updated to CLOB v4 (2026-12-26)

CLOB v4 is a different Stellar contract from settlement v2. The v2 relay's
destination is immutable without a 2-day timelock, so a new Amoy relay was
deployed with CLOB v4 as its constructor destination.

| Item | Address |
| - | - |
| Stellar CLOB v4 | `CDU2OJQMXWV3PG52AIWA25RURWM7AAMDLFXMTQCIPZZLS2AJ25XCFYIM` |
| Amoy relay (CLOB v4 destination) | `0x0B08fb089cC8FE3deFd7A69df2DCd5c14FE8B7E8` |
| Trusted relay key on CLOB | `polygon-sepolia` / `0x0B08fb089cC8FE3deFd7A69df2DCd5c14FE8B7E8` |
| Amoy mock CTF | `0x79e32C683087e7196aFC94283818deE4D5e5415d` |
| Legacy relay (v2 destination) | `0x7002Bd2060C8829d659ddE0d6254293624f3855C` |

The new relay was deployed with `destinationChain=stellar-2026-q1-2` and
`destinationAddress=CDU2…`; its `relayed`/`markets` state is separate from the
old relay. The CLOB trusted-relay setter is now propose -> 2-day timelock ->
execute; the switch was verified by reading `trusted_relay("polygon-sepolia")`
back as `0x0B08…`.

Live keeper run:

- condition: `0x010959a0dc02a26610038d024375095c9d5c9b6e5727333f2eb57020263007b3`
- CLOB close: `1798466400` (2026-12-28 14:00 UTC)
- refund: `1799071200`
- relay registration: confirmed (`markets(id)` → system 0, slots 2, registered)
- mock CTF result: seeded NO (`setPayout(0, 1)`) as a testnet fixture
- keeper skips with `CTF result is available before the Stellar end time` until
  the Polymarket end time; then it calls `relayResult` and Axelar delivers to CLOB

## Message format

Fixed 43-byte big-endian, no ABI envelope. `src/ResultPayload.sol` encodes it;
`decode_payload` in the Soroban contract decodes it. A golden-vector test on each
side keeps them in lockstep.

| Offset | Size | Field | Notes |
| - | - | - | - |
| 0 | 1 | version | `2` |
| 1 | 32 | market_id | Polymarket CTF `conditionId` |
| 33 | 1 | outcome_count | `2..32` |
| 34 | 1 | winning_outcome | `0..outcome_count-1`, or `0xFF` (void → refund) |
| 35 | 8 | resolved_at | unix seconds |

Result mapping on Polygon:

- one numerator equals `payoutDenominator` and every other numerator is `0`
  → that outcome index
- all numerators equal → void `0xFF` (refund)
- any partial split, or more than one full winner → `AmbiguousPayout` /
  `AmbiguousMultiPayout` revert (curator investigates)

The relay registers direct CTF conditions with 2–32 outcomes. Polymarket V2
PositionManager markets remain binary-only because their payout reader is
binary.

## Trust model

- **Curator allowlist.** `registerMarket` is owner-only and accepts only CTF
  conditions that exist in Conditional Tokens. The Stellar side only accepts
  results for markets it created, keyed by the same conditionId.
- **Permissionless relay.** `relayResult` can be called by anyone once
  `payoutDenominator != 0`. A successful gateway call is recorded, but a
  failed Axelar delivery can be retried by anyone after `RETRY_DELAY` (1 hour).
  The Stellar receiver rejects a duplicate once the first result lands.
- **No off-chain oracle.** The payout is read from CTF. UMA is Polymarket's
  oracle; you inherit its dispute risk, not a new one.
- **Stellar sender check.** Axelar proves a message came through the gateway, but
  not who sent it. `PredictionMarket` requires `source_chain`/`source_address` to
  match a configured trusted relay. The setter is owner-only and has a 2-day
  timelock; the previous immediate setter is retired.

## Anti-drain and refunds

The current CLOB is N-outcome (2–32) and enforces:

- `outcome_count` between 2 and 32; split mints one share per outcome.
- `close_at >= now + 24h`, `close_at <= now + 330d`,
  `end_time >= now + 72h`, `end_time <= now + 330d`, `close_at <= end_time - 24h`, and
  `refund_after == end_time + 7d`.
- Trading stops at `close_at`; resolution requires `end_time` to have passed
  and is rejected once `refund_after` opens.
- A global pause blocks split/place/match/transfer. Merge, cancel, resolve,
  redeem and refund stay available.
- `refund` pays an equal share of collateral per free outcome share after
  `refund_after`, returning 1 USDC per complete set. Active orders must be
  cancelled first.
- Instance and persistent TTLs are extended on state changes.

Remaining operational gaps:

- A trusted-relay change is propose -> 2-day timelock -> execute.
- Complete-set matching currently accepts one order per outcome, but there is
  no separate fee/rebate policy for creators yet.
- Polymarket V2 PositionManager markets are still binary-only.

## Deposits (CCTP) — designed, not in this app yet

The relay covers result settlement only. The Polygon Amoy -> Stellar testnet
CCTP V2 route is verified: Polygon domain 7, Stellar domain 27, Standard
Transfer only, and `CctpForwarder` for Stellar recipients. CCTP carries 6
decimals and Stellar USDC has 7; inbound mints scale by 10.

The collateral mismatch is resolved: the live CLOB now uses Circle's official
testnet USDC SAC (`CBIELTK6...`). The CCTP deposit itself remains deferred. The
exact contracts, hook encoding, retry rules, and trade flow are in
[cctp-deposit.md](cctp-deposit.md).

## Testnet runbook

Polymarket's CTF is **mainnet-only**, so an Amoy + Stellar-testnet end-to-end
run needs a CTF-compatible contract on Amoy. The repo includes a mock for that.

1. Build and deploy the Stellar contract (constructor: owner, gateway,
   gas_service, usdc SAC, timelock_delay seconds):
   ```bash
   cd stellar && cargo build --release --target wasm32v1-none
   stellar contract deploy \
     --wasm target/wasm32v1-none/release/market_settlement.wasm \
     --source alice --network testnet \
     -- --owner <G...> \
        --gateway CB2JYOOZPHO43R57TC5PXV22QICKIDC5NKRF62BZG2J6JYFUIQPIAYY3 \
        --gas_service CCLZOCGHHC6F6JCZHEUP53LDQHRBPPCNRYXOVFZFS3O63OGRC47CKCGV \
        --usdc <USDC SAC C...> \
        --timelock_delay 172800
   ```
2. On Amoy, deploy the mock CTF and the relay:
   ```bash
   forge script script/Deploy.s.sol:DeployMockCtf --rpc-url $AMOY_RPC --broadcast
   CTF=<mock address> \
   POSITION_MANAGER=0 \
   DEST_CHAIN=stellar-2026-q1-2 DEST_ADDRESS=<settlement C...> \
   MIN_GAS=10000000000000000 \
   forge script script/Deploy.s.sol:Deploy --rpc-url $AMOY_RPC --broadcast
   ```
   On mainnet (`chainid 137`) `POSITION_MANAGER` defaults to
   `0x006F54F7f9A22e0000CC2AB60031000000ae9fEF`. On Amoy set it to `0`; V2
   registration then reverts `V2NotConfigured`, while CTF still works.

3. Trust the relay on Stellar. The sender is the EVM address string exactly as
   Axelar delivers it (EIP-55 checksummed); the chain is the lowercase Axelar key
   (`polygon-sepolia`). This is timelocked:
   ```bash
   stellar contract invoke --id <settlement> --source alice --network testnet -- \
     propose_trusted_relay --chain polygon-sepolia --sender 0x<relay>
   # after timelock_delay seconds
   stellar contract invoke --id <settlement> --source alice --network testnet -- \
     execute_trusted_relay_change --chain polygon-sepolia
   ```
4. Set the market's Polymarket end time, create it, register it on Polygon, set a
   test payout, and trigger:
   ```bash
   # create_market(market_id, outcome_count, close_at, end_time, refund_after,
   #               metadata_hash, metadata_uri)
   #   requires end_time >= now + 72h, end_time <= now + 330d,
   #   close_at >= now + 24h, close_at + 24h <= end_time,
   #   and refund_after == end_time + 7d
   # registerMarket(conditionId, 0 /*CTF*/, outcomeCount)  — owner only
   # MockConditionalTokens.setCondition(id, 2) then setPayout(id, 1, 0)
   cast send <relay> "relayResult(bytes32)" <id> --value 0.05ether \
     --rpc-url $AMOY_RPC --private-key $PRIVATE_KEY
   ```
5. Axelar's relayer calls `execute` on Stellar. Then `claim` winners or `refund`
   after the deadline.

Get the gas estimate for `payNativeGasForContractCall` from the Axelar SDK using
the Stellar testnet chain name as the destination.

## Before real money

- Audit both contracts; the payout math and the Axelar receive path especially.
- Confirm Polymarket's terms allow derivative/off-chain settlement products in
  your jurisdiction. This repo takes no view on legality.
- Decide who the curator is and how markets are vetted (or how to decentralise
  registration).
- Add monitoring for stuck messages (Axelarscan shows `Error` for failed
  `execute`; the message can be retried).
