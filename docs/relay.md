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
        └──────────────► Axelar validators ──────────────► MarketSettlement.execute(...)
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
in `set_trusted_relay`. Display names like `Polygon-Sepolia` do **not** match and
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


### v2: hardened + creator pools (verified 2026-12-25)

| Item | Address |
| - | - |
| Stellar settlement v2 | `CCQLPD7A52O7K2T2DAETLFMDMJWHV5TS6C5XORJQ4AIORIRJW2WGLW5P` |
| USDC SAC (reused) | `CDB3SJUMRT44476SBCSSWYTIWYOFOQW2SLBJMEABC5EHLHRR66IIWVOY` |
| Amoy relay (retargeted) | `0x7002Bd2060C8829d659ddE0d6254293624f3855C` |
| Demo market / pool | `0x5555…55` / `0x6666…66` |

Verified on-chain: `propose_trusted_relay` refused to execute early
(`Error(Contract, #23)`), applied after the 60s timelock; `set_market_end` +
`create_market` enforced `close_at <= end_time`; a pool of 200,000,000 stroops
was joined, the result auto-delivered by Axelar, and `claim_pool` paid
**196,000,000** stroops with a **4,000,000** stroop creator fee, draining the
contract to 0.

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
old relay. CLOB `set_trusted_relay` is an immediate owner call, and the switch
was verified by reading `trusted_relay("polygon-sepolia")` back as `0x0B08…`.

Live keeper run:

- condition: `0x010959a0dc02a26610038d024375095c9d5c9b6e5727333f2eb57020263007b3`
- CLOB close: `1798466400` (2026-12-28 14:00 UTC)
- refund: `1799071200`
- relay registration: confirmed (`markets(id)` → system 0, slots 2, registered)
- mock CTF result: seeded NO (`setPayout(0, 1)`) as a testnet fixture
- keeper currently skips with `CTF result is available before the Stellar close
  time`; after close it will call `relayResult` and Axelar will deliver to CLOB

## Message format

Fixed 43-byte big-endian, no ABI envelope. `src/ResultPayload.sol` encodes it;
`decode_payload` in the Soroban contract decodes it. A golden-vector test on each
side keeps them in lockstep.

| Offset | Size | Field | Notes |
| - | - | - | - |
| 0 | 1 | version | `1` |
| 1 | 32 | market_id | Polymarket CTF `conditionId` |
| 33 | 1 | outcome_count | `2` (binary only) |
| 34 | 1 | winning_outcome | `0`, `1`, or `0xFF` (void → refund) |
| 35 | 8 | resolved_at | unix seconds |

Result mapping on Polygon:

- `[1, 0]` payout → outcome `0`
- `[0, 1]` payout → outcome `1`
- equal numerators (`[1,1]` etc.) → void `0xFF` (refund)
- anything else → `AmbiguousPayout` revert (curator investigates)

## Trust model

- **Curator allowlist.** `registerMarket` is owner-only and accepts only CTF
  binary conditions that exist in Conditional Tokens. The Stellar side also only
  accepts results for markets it created, keyed by the same conditionId.
- **Permissionless relay.** `relayResult` can be called by anyone once
  `payoutDenominator != 0`. It is idempotent per conditionId.
- **No off-chain oracle.** The payout is read from CTF. UMA is Polymarket's
  oracle; you inherit its dispute risk, not a new one.
- **Stellar sender check.** Axelar proves a message came through the gateway, but
  not who sent it. `MarketSettlement` requires `source_chain`/`source_address` to
  match a configured trusted relay. Changes are timelocked:
  `propose_trusted_relay` -> wait `timelock_delay` -> `execute_trusted_relay_change`
  (owner can `cancel_trusted_relay_change`).

## Anti-drain and refunds

- **No short-ending markets.** `MIN_LEAD_TIME = 72h` rejects `end_time < now +
  72h` (`MarketEndsTooSoon`), and `MIN_BETTING_WINDOW = 24h` rejects `close_at <
  now + 24h` (`BettingWindowTooShort`).
- **Betting stops well before settlement.** `close_at + 24h <= end_time`, where
  `end_time` is the curator-set Polymarket end. A late bettor cannot trade
  against a result that is already knowable. Violations revert
  `CloseMarginTooSmall`.
- **Refunds wait out the result.** `refund_after >= end_time + 72h`, so a side
  that already knows it lost cannot refund at par. Violations revert
  `RefundGraceTooSmall`. Betting after `close_at` reverts `BettingClosed`.
- **Emergency stops.** The owner can `pause_staking` / `unpause_staking`
  globally; a market creator or the owner can `close_betting_early` (it only
  moves `close_at` earlier, never later).
- **Bounded horizon.** `end_time <= now + 30d`, keeping the `Market` entry inside
  its TTL. Anyone can call `bump_market` to refresh it.
- **Instance TTL.** Owner/config/trusted-relay state is bumped on every state
  change, so it cannot silently expire.
- `refund` is the no-result fallback after `refund_after`; a void result also
  refunds via `claim`.
- If a resolved market's winning side has zero stake, claims refund everyone
  instead of locking funds.
- Creator fee is capped at 5% (`MAX_FEE_BPS = 500`) and taken from winnings only.

## Deposits (CCTP) — not in this repo yet

The relay covers result settlement only. To let users deposit from other chains,
use CCTP, and be careful with decimals: **CCTP carries 6 decimals, Stellar USDC
has 7.** Multiply by 10 on the way in and divide on the way out, and decide
explicitly what happens to dust. This is a separate piece of work.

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
   # set_market_end(market_id, end_time)  — curator only; end_time <= now + 30d
   # create_market(creator, market_id, close_at, refund_after, fee_bps)
   #   requires end_time >= now + 72h, close_at >= now + 24h,
   #   close_at + 24h <= end_time and refund_after >= end_time + 72h
   # registerMarket(conditionId, 0 /*CTF*/, 2)  — owner only
   # MockConditionalTokens.setCondition(id, 2) then setPayout(id, 1, 0)
   cast send <relay> "relayResult(bytes32)" <id> --value 0.05ether \
     --rpc-url $AMOY_RPC --private-key $PRIVATE_KEY
   ```
5. Axelar's relayer calls `execute` on Stellar. Then `claim` winners or `refund`
   after the deadline.

Get the gas estimate for `payNativeGasForContractCall` from the Axelar SDK using
the Stellar testnet chain name as the destination.

## Creator-hosted pools

A creator opens a named pool for an existing market and shares `pool_id` as the
link; friends stake into one pot and winners split it; the creator takes
`fee_bps` (capped at 5%). No LP or order book.

```bash
stellar contract invoke --id <settlement> --source alice --network testnet -- \
  create_pool --creator <G...> --pool_id <32-byte hex> --market_id <conditionId hex> --fee_bps 200
stellar contract invoke --id <settlement> --source alice --network testnet -- \
  join_pool --staker <G...> --pool_id <hex> --outcome 0 --amount 100000000
stellar contract invoke --id <settlement> --source alice --network testnet -- \
  claim_pool --staker <G...> --pool_id <hex>
```

`refund_pool` mirrors the market-level refund. Pools reuse the market's close
time and resolved outcome, so one relayed result settles every pool on that
market. Pool staking also honours the global staking pause.

## Before real money

- Audit both contracts; the payout math and the Axelar receive path especially.
- Confirm Polymarket's terms allow derivative/off-chain settlement products in
  your jurisdiction. This repo takes no view on legality.
- Decide who the curator is and how markets are vetted (or how to decentralise
  registration).
- Add monitoring for stuck messages (Axelarscan shows `Error` for failed
  `execute`; the message can be retried).
