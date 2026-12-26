# CCTP deposit and trade design

Status: **route verified, deferred.** The official-USDC CLOB migration is
complete; this note records the CCTP route and the sequence if cross-chain
deposits are added later.

## Verified route

CCTP V2 supports Polygon PoS (domain `7`) to Stellar (domain `27`) using a
**Standard Transfer** only. Stellar does not support Fast Transfer or Circle's
Forwarding Service, so the integration uses the permissionless
`CctpForwarder` contract on Stellar.

| Item | Testnet | Mainnet |
| - | - | - |
| Source chain | Polygon Amoy, chain ID `80002` | Polygon PoS, chain ID `137` |
| Source USDC | `0x41E94Eb019C0762f9Bfcf9Fb1E58725BfB0e7582` | `0x3c499c542cEF5E3811e1192ce70d8cC03d5c3359` |
| Source `TokenMessengerV2` | `0x8FE6B999Dc680CcFDD5Bf7EB0974218be2542DAA` | `0x28b5a0e9C621a5BadaA536219b3a228C8168cf5d` |
| Stellar `CctpForwarder` | `CA66Q2WFBND6V4UEB7RD4SAXSVIWMD6RA4X3U32ELVFGXV5PJK4T4VSZ` | `CBZL2IH7F6BIDAA3WBNXYKIXSATJGMSW7K5P5MJ6STX5RXN47TZJDF5T` |
| Stellar official USDC SAC | `CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA` | `CCW67TSZV3SSS2HXMBQ5JFGCKJNXKZM7UQUWUZPUTHXSTZLEO7SJMI75` |
| Iris API | `https://iris-api-sandbox.circle.com` | `https://iris-api.circle.com` |

The official Circle docs list the Stellar contracts at
`https://developers.circle.com/cctp/references/stellar-contracts` and the
Polygon testnet messenger at
`https://developers.circle.com/cctp/references/contract-addresses`.

## Collateral status

The CLOB was migrated to Circle's official testnet USDC SAC
`CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA`, so CCTP deposits
could be traded if the rail is added later. The old custom test USDC
`CDB3SJUMRT44476SBCSSWYTIWYOFOQW2SLBJMEABC5EHLHRR66IIWVOY` is historical.

The migration options considered were:

1. **Recommended: redeploy the CLOB with official USDC.** Deploy
   `prediction-market` with the official testnet SAC, point the indexer at the
   new contract, recreate the market IDs, and use the existing relay's
   two-day destination timelock to point the Amoy relay at the new CLOB.
   Existing positions and volume stay on the old contract and should be shown
   as legacy/read-only. This is the only production-shaped path.
2. **Testnet-only wrapper.** A contract holds official USDC and issues the
   custom test USDC one-for-one. This keeps the old CLOB alive but adds a second
   money token, a reserve, and a redemption promise. It is not a production
   design and should not be used for real funds.

Do not build the deposit UI against the custom test USDC. CCTP cannot mint it.

## Deposit sequence

1. **Preflight on Stellar.** Check that the user's `G...` account exists and has
   a trustline for `USDC:GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5`
   on testnet. The CCTP forward transfer fails without it. If missing, submit a
   `changeTrust` operation before burning on Polygon.
2. **Connect an EVM wallet** on Polygon Amoy. Switch/add the Amoy chain, read the
   official USDC balance and allowance.
3. **Approve** the source `TokenMessengerV2` for the burn amount.
4. **Burn with hook** by calling `depositForBurnWithHook`:
   - `amount`: 6-decimal USDC units.
   - `destinationDomain`: `27`.
   - `mintRecipient`: `bytes32(CctpForwarder)`.
   - `burnToken`: Polygon USDC.
   - `destinationCaller`: `bytes32(CctpForwarder)`.
   - `maxFee`: `0` for a standard transfer.
   - `minFinalityThreshold`: `2000`.
   - `hookData`: `0x00..00 || uint32(0) || uint32(len(strkey)) || strkeyUTF8`.
   Both address fields must be the forwarder. A wrong `mintRecipient` or
   `destinationCaller` makes the funds unrecoverable.
5. **Poll Iris** at
   `/v2/messages/7?transactionHash=<burn tx>` until `messages[0].status` is
   `complete`. Store the raw `message` and `attestation` bytes.
6. **Mint and forward on Stellar** by invoking
   `mint_and_forward(message: Bytes, attestation: Bytes)` on the Stellar
   `CctpForwarder`, signed by the user's Freighter account. The forwarder
   reads the `G...` recipient from the hook and pays the user atomically.
7. **Refresh balance** and let the user trade.

The message `amount` is always 6-decimal USDC. Stellar mints seven-decimal USDC
by multiplying by 10. A source amount of `123456` becomes `1234560` on Stellar;
there is no extra user-visible rounding on inbound transfers.

## Failure and retry rules

- Persist the source tx hash, destination Stellar address, amount, raw message,
  and attestation locally. Do not persist secret keys.
- If the Stellar mint/forward fails, keep the attestation and offer a retry after
  fixing the trustline or XLM balance. The forwarder invocation is atomic; a
  reverted invocation does not consume the message nonce.
- Poll Iris at roughly 5-second intervals. It is public but rate-limited.
- Stellar standard attestation is typically about 5 seconds; Polygon standard
  attestation is typically about 8 seconds.
- Standard CCTP transfers are free. Users still pay Polygon gas and Stellar XLM
  fees. A USDC trustline also requires the Stellar account's reserve.

## Trade side

Once the CLOB uses the official USDC SAC, the current trade functions are
already the right ones:

- `split`: move USDC into the market and mint one YES + one NO.
- `merge`: burn one YES + one NO and return USDC.
- `place_order`: escrow USDC for buys or shares for sells.
- `match_orders`, `match_buy_orders`, `match_sell_orders`: permissionless
  crossing of indexed orders.
- `cancel_order`, `redeem`, `refund`: exit and settlement paths.

The CLOB transfers USDC directly from the owner with the owner's authorization;
there is no separate CLOB deposit or approval step. The frontend only needs the
right USDC SAC and CLOB contract addresses in `VITE_USDC_CONTRACT_ID` and
`VITE_CLOB_CONTRACT_ID`.

## Client state machine

`idle -> evm_connected -> approved -> burned -> attested -> minted -> tradable`

Keep the flow resumable after a reload. A deposit is not complete until the
`mint_and_forward` transaction succeeds, not when the Polygon burn confirms.

## Testnet runbook

1. Redeploy the CLOB with official testnet USDC. Deploy with the existing
   Axelar gateway and resolver, then update the indexer and frontend addresses.
2. Trust the existing Amoy relay on the new CLOB, then propose the new CLOB as
   the relay's destination. The destination change has a two-day timelock.
3. Recreate the desired Polymarket market IDs on the new CLOB. The market ID is
   the 32-byte condition ID, so links can stay stable.
4. Fund the test EVM account with Amoy USDC and POL; fund the Stellar account
   with testnet XLM and open the official USDC trustline.
5. Run a small standard transfer: 1 USDC, `maxFee=0`, finality `2000`.
6. Confirm the USDC arrived as the official SAC, then place a small CLOB order
   and match it from a second account.

## Status

The official-USDC CLOB is live. CCTP deposits are intentionally deferred; no
deposit UI or cross-chain flow is shipped yet.
