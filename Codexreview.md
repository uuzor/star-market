# **Star Market — Smart contract, prediction logic and Axelar relayer analysis**

I located the `add-star-market-stack` branch and confirmed that it contains a complete cross-chain prediction-market architecture, rather than just an isolated smart contract.

**The central design is interesting:** Polymarket acts as the source of truth for prediction outcomes on Polygon, while Star Market runs its own prediction-market settlement and trading system on Stellar. Axelar GMP connects the two.

This means Star Market does not need to independently determine whether a real-world event happened. It can consume the finalized outcome from Polymarket and use that result to settle its own positions.

Repository: [uuzor/star-market](https://github.com/uuzor/star-market?utm_source=chatgpt.com)

Branch: [add-star-market-stack](https://github.com/uuzor/star-market/tree/add-star-market-stack?utm_source=chatgpt.com)

**Architecture discovered**

**Polymarket — Polygon**

Conditional Tokens (CTF) / PositionManager

Authoritative market payout and winning outcome

Solidity result relay

Read payout → encode result → pay Axelar gas

**Axelar GMP**

Cross-chain message verification and delivery

Polygon → Stellar

**Stellar — Star Market**

Prediction-market contract / CLOB

Verify trusted relay → resolve market → redeem winning positions

There are three distinct mechanisms worth understanding:

1. **Prediction logic:** How a market's final outcome is determined.
2. **Settlement logic:** How that outcome translates into payouts for users.
3. **Relayer logic:** How the outcome is transported and authenticated between chains.

I'll distinguish what the Solidity implementation actually does from what the surrounding keeper and Stellar contracts do.

## **1. The Polygon smart contract: how prediction results are determined**

The main contract is:

[`src/PolymarketResultRelay.sol`](https://github.com/uuzor/star-market/blob/add-star-market-stack/src/PolymarketResultRelay.sol?utm_source=chatgpt.com)

It is important to understand that this contract does **not** calculate predictions, odds, or probabilities.

It reads an already-resolved market from Polymarket's on-chain settlement contracts and translates the payout into an outcome that Star Market understands.

There are two supported Polymarket position systems.

### **A. Polymarket V1 — Conditional Token Framework (CTF)**

For a normal binary market:

- Outcome 0 = YES.
- Outcome 1 = NO.

The relay reads two values from Conditional Tokens:

```solidity
payoutDenominator(marketId)
payoutNumerators(marketId, 0)
payoutNumerators(marketId, 1)
```

The denominator is effectively the total payout weight. The numerators determine how that weight is distributed.

For example:

| Result     | Numerator 0 | Numerator 1 | Interpretation  |
| ---------- | ----------- | ----------- | --------------- |
| YES wins   | 1           | 0           | Outcome 0       |
| NO wins    | 0           | 1           | Outcome 1       |
| Void       | 1           | 1           | Refund          |
| Unresolved | —           | —           | Denominator = 0 |
| Ambiguous  | 1           | 2           | Reject          |

The actual implementation uses the denominator rather than assuming it is always 1.

The important part is this:

```solidity
uint256 denominator =
    conditionalTokens.payoutDenominator(marketId);

if (denominator == 0)
    revert MarketNotResolved(marketId);
```

It then checks the payout numerators.

This is a good architectural decision because the relay doesn't need to trust a backend API, an administrator's declaration, or a keeper's interpretation of the result.

It reads the payout directly from the source contract.

### **B. Polymarket V2 — PositionManager**

The repository also implements support for Polymarket V2.

This is particularly interesting because V2 uses a different position system.

The contract derives the two position IDs directly from the market ID:

```solidity
uint256 position0 = uint256(marketId);
uint256 position1 = position0 | 1;
```

It then calls:

```solidity
positionManager.getPayout(
    position0,
    1e6
);

positionManager.getPayout(
    position1,
    1e6
);
```

The interpretation is:

| Position 0 payout  | Position 1 payout | Result     |
| ------------------ | ----------------- | ---------- |
| 1,000,000          | 0                 | Outcome 0  |
| 0                  | 1,000,000         | Outcome 1  |
| 500,000            | 500,000           | Void       |
| 0                  | 0                 | Unresolved |
| Other combinations |                   | Rejected   |

The implementation uses `try/catch` around the payout reads, treating failed reads as unresolved markets.

This is a useful feature because it avoids having to rely on an off-chain mapping between the condition ID and the outcome position IDs.

See [Polymarket V2 analysis](https://github.com/uuzor/star-market/blob/add-star-market-stack/docs/polymarket-v2-analysis.md?utm_source=chatgpt.com).

### **C. Multi-outcome prediction markets**

The relay also supports direct CTF markets with between 2 and 32 outcomes.

For example:

- Candidate A
- Candidate B
- Candidate C
- Candidate D

If Candidate C wins, the relay returns outcome index `2`.

It rejects partial payout distributions rather than arbitrarily selecting a winner.

The sentinel `0xFF` represents a void market.

This is important because the Stellar contract supports the same outcome count.

Good design decision

**My assessment:** The result-reading mechanism is well structured. The contract separates the source market's resolution mechanism from Star Market's own settlement mechanism. This makes it possible to add more source-market adapters without rewriting the destination settlement contract.

One limitation is that V2 support exists in the Solidity relay, but the current keeper has an explicit V2 exclusion. I'll explain that discrepancy below.

## **2. How the Axelar relayer actually works**

This is arguably the most important part of the architecture.

The relay contract uses two Axelar contracts:

- `IAxelarGateway`
- `IAxelarGasService`

The relevant function is:

```solidity
function relayResult(bytes32 marketId)
    external
    payable
    returns (uint8 outcome)
```

Let's break down the execution.

### **Step 1 — Market registration**

Before a market can be relayed, the owner must register it.

```solidity
registerMarket(
    bytes32 marketId,
    PositionSystem system,
    uint8 outcomeSlotCount
)
```

Registration checks that:

- The caller is the owner.
- The market has between 2 and 32 outcomes.
- For CTF, the condition exists in Conditional Tokens and its outcome count matches.
- For V2, the market is binary and has the expected condition ID format.

This is an allowlist mechanism.

Anyone can subsequently relay a registered market, but they cannot arbitrarily register their own market.

### **Step 2 — Someone triggers settlement**

Once Polymarket resolves the market, anyone can call:

```solidity
relayResult(marketId)
```

The caller provides native gas funding through `msg.value`.

The contract checks:

```solidity
if (paused) revert Paused();

if (!markets[marketId].registered)
    revert MarketNotRegistered(marketId);

if (relayed[marketId])
    revert AlreadyRelayed(marketId);

if (msg.value == 0)
    revert GasRequired();
```

It also checks the configured minimum gas.

Then:

```solidity
outcome = _resolve(
    marketId,
    outcomeCount
);
```

The result is obtained from Polymarket's contracts.

### **Step 3 — Encode the result**

This is where the architecture becomes particularly interesting.

Instead of sending a large ABI-encoded Solidity structure, the contract uses a custom binary payload.

The implementation is in:

[`src/ResultPayload.sol`](https://github.com/uuzor/star-market/blob/add-star-market-stack/src/ResultPayload.sol?utm_source=chatgpt.com)

**The 43-byte Axelar payload**

# **1**

Version

# **32**

Market ID

# **1**

Count

# **1**

Winner

# **8**

Timestamp

Byte sizes. Total: 43 bytes. Version 2.

| Field           | Meaning                          |
| --------------- | -------------------------------- |
| Version         | Payload format version           |
| Market ID       | Original Polymarket condition ID |
| Outcome count   | Number of possible outcomes      |
| Winning outcome | Winning index or 255 for void    |
| Resolved at     | Unix timestamp                   |

The encoding is:

```solidity
abi.encodePacked(
    VERSION,
    marketId,
    outcomeCount,
    winningOutcome,
    resolvedAt
);
```

This is deliberately compact and has a corresponding decoder in the Stellar contract.

Both sides must agree on the exact format. Changing the payload requires updating both implementations.

### **Step 4 — Pay Axelar gas and call the gateway**

This is the most important implementation detail.

```solidity
relayed[marketId] = true;
relayedOutcome[marketId] = outcome;

gasService.payNativeGasForContractCall{
    value: msg.value
}(
    address(this),
    destinationChain,
    destinationAddress,
    payload,
    msg.sender
);

gateway.callContract(
    destinationChain,
    destinationAddress,
    payload
);
```

Notice something important:

**Both Axelar operations happen inside the same EVM transaction.**

This is not just a convenience.

The repository documents an actual integration failure where someone tried to pay Axelar gas and call the gateway in two separate EOA transactions.

The gateway call succeeded on Polygon, but Axelar did not create the expected GMP message.

The fix was to put both operations inside `relayResult()`.

This is the correct approach.

Also, because EVM transactions are atomic, if either external operation reverts, the earlier `relayed` state updates revert too. The market isn't permanently marked as relayed by a failed message submission.

### **Step 5 — Axelar validates and delivers**

The flow then becomes:

1. Polygon gateway receives the contract call.
2. Axelar's verification infrastructure processes the GMP message.
3. The destination Stellar gateway verifies the message.
4. The destination contract receives the authenticated execution.

The Stellar contract uses Axelar's Soroban integration, specifically:

```rust
#[contract]
#[derive(AxelarExecutable)]
pub struct PredictionMarket;
```

And implements:

```rust
impl CustomAxelarExecutable for PredictionMarket {
    type Error = ContractError;

    fn __gateway(env: &Env) -> Address {
        env.storage()
            .instance()
            .get(&DataKey::Gateway)
            .unwrap()
    }
}
```

The macro provides the gateway execution integration. The contract implements the custom execution handler.

This is preferable to accepting arbitrary HTTP requests from a backend and trusting their claimed Axelar message.

## **3. How Stellar verifies the result before settlement**

The important destination-side code is in:

[`stellar/contracts/prediction-market/src/lib.rs`](https://github.com/uuzor/star-market/blob/add-star-market-stack/stellar/contracts/prediction-market/src/lib.rs?utm_source=chatgpt.com)

Inside `__execute`, the contract checks the sender.

```rust
let trusted: Option<String> = env
    .storage()
    .instance()
    .get(&DataKey::TrustedRelay(source_chain.clone()));

match trusted {
    Some(expected) if expected == source_address => {}
    _ => return Err(ContractError::UntrustedSender),
}
```

This check is extremely important.

Axelar verifies that the message passed through its gateway. Star Market additionally checks that the message came from its configured Polygon relay.

It checks two things:

- `source_chain`
- `source_address`

For example:

```plaintext
source_chain:
polygon-sepolia

source_address:
0x...PolygonRelayAddress
```

The exact chain identifier matters. The repository documents an actual failed attempt caused by registering `Polygon-Sepolia` instead of Axelar's lowercase `polygon-sepolia` key.

After authentication, the contract decodes the payload and checks:

```rust
if decoded.outcome_count as u32 != market.outcome_count {
    return Err(ContractError::UnsupportedOutcomeCount);
}
```

It also checks that the market exists.

Finally:

```rust
apply_resolution(
    env,
    decoded.market_id.clone(),
    decoded.winning_outcome as u32,
)?;
```

This updates the market's state on Stellar.

The result is that the user doesn't need to trust the keeper to tell them who won.

The keeper transports the message; the destination contract independently enforces the trusted sender and market rules.

## **4. The keeper: the off-chain automation that makes everything work**

The Solidity contract doesn't continuously monitor Polymarket.

Someone or something must detect resolved markets and trigger `relayResult()`.

That responsibility belongs to the Python keeper.

Main file:

[`indexer/pm_indexer/keeper.py`](https://github.com/uuzor/star-market/blob/add-star-market-stack/indexer/pm_indexer/keeper.py?utm_source=chatgpt.com)

This is separate from Axelar's own network relayers.

There are actually two different actors:

| Component          | Responsibility                                                           |
| ------------------ | ------------------------------------------------------------------------ |
| Star Market keeper | Finds markets, registers them, triggers Polygon relay, monitors delivery |
| Axelar network     | Verifies and delivers the cross-chain GMP message                        |

### **Keeper execution flow**

1. **Discover market**

   Keeper fetches market metadata from Polymarket Gamma API using the condition ID.
2. **Validate market**

   Checks outcome count, market version, end date, neg-risk status and whether the source condition exists on Polygon.
3. **Create Stellar market**

   Calls `create_market()` with the same condition ID and outcome count.
4. **Register Polygon market**

   Calls `registerMarket()` on `PolymarketResultRelay`.
5. **Monitor resolution**

   Reads Polymarket's CTF payout state.
6. **Submit result**

   Once the market is resolved and the Stellar timing requirements are satisfied, it calls `relayResult()`.
7. **Recover Axelar message**

   Reads the EVM transaction receipt and extracts the `ResultRelayed` and Axelar `ContractCall` events.
8. **Check Axelar approval**

   Queries the Stellar gateway's `is_message_approved` view.
9. **Execute on Stellar**

   Calls the Stellar contract's Axelar execution entry point with the original message information and payload.
10. **Record settlement**

    Stores execution transaction details and sends an alert.

### **How does it recover the Axelar message ID?**

This is a good implementation detail.

The keeper doesn't simply assume that the transaction hash is the Axelar message ID.

It reads the Polygon transaction receipt.

It extracts:

- The `ResultRelayed` event from the Star Market relay.
- The `ContractCall` event from the Axelar gateway.

It then constructs the message ID:

```python
message_id = f"{tx_hash}-{gateway_log_index}"
```

It also validates that:

- The market ID matches.
- The payload has the correct version.
- The payload is exactly 43 bytes.
- The outcome count is valid.
- The outcome in the payload matches the emitted outcome.

This is a useful approach because the keeper can reconstruct the message from the transaction receipt if it restarts or loses its local state.

### **How does it handle failed delivery?**

The keeper has persistent state for each market.

It tracks:

- `relay_tx`
- `relay_message_id`
- `relay_payload`
- `relay_outcome`
- `executed`
- `execution_tx`
- `attempts`
- `next_attempt_at`
- `last_error`

It also uses exponential retry delays, capped at 300 seconds.

Most importantly, it distinguishes between:

- `approval_pending`: Axelar hasn't approved the message yet.
- `execution_pending`: Axelar approved it, but Stellar's end-time requirement hasn't been met.
- `executed`: Destination execution succeeded.

This separation is important.

**An Axelar-approved message is not necessarily a settled prediction market.**

The destination contract must still execute the message and update its own state.

### **A particularly interesting operational detail**

The repository documents a test where Axelar approved a message but did not automatically submit the destination execution transaction.

The keeper was extended to:

1. Monitor Axelar gateway approval.
2. Wait until the Stellar market's `end_time`.
3. Submit the execution itself.
4. Record the transaction.

This is a sensible recovery mechanism.

However, I would strengthen it further by checking the actual destination contract state and transaction status before marking `executed = True`. The keeper currently sets this local flag immediately after its submission method returns.

## **5. How prediction-market settlement works on Stellar**

Now let's examine what actually happens to users' money.

The Stellar contract is more than a simple result receiver. It contains a fully collateralized prediction market with a central limit order book.

It supports:

- Multiple outcomes.
- USDC collateral.
- YES/NO-style outcome positions.
- Buy and sell orders.
- Order matching.
- Complete-set minting and merging.
- Redemption after resolution.
- Refunds if a market cannot be resolved.

### **A. How users obtain prediction positions**

The contract implements a `split()` function.

Suppose Alice deposits 100 USDC into a three-outcome market.

The contract creates:

| Position  | Shares |
| --------- | ------ |
| Outcome A | 100    |
| Outcome B | 100    |
| Outcome C | 100    |

The contract holds 100 USDC as collateral.

Why issue 300 shares against 100 USDC?

Because each complete set consists of one share of every possible outcome.

A complete set is redeemable for 1 USDC.

Therefore:

- Alice holds 100 complete sets.
- Her collateral is 100 USDC.
- The market has 100 shares of each outcome.

This is the foundation of the collateral accounting.

### **B. How the order book works**

The contract implements:

```rust
place_order(...)
cancel_order(...)
match_orders(...)
match_buy_orders(...)
match_sell_orders(...)
```

There are two types of orders.

**Buy orders**

The buyer deposits USDC into contract escrow.

**Sell orders**

The seller transfers their outcome shares into contract escrow.

The matcher can then match compatible orders.

For example:

| Participant | Action   | Price     |
| ----------- | -------- | --------- |
| Alice       | Buy YES  | 0.65 USDC |
| Bob         | Sell YES | 0.60 USDC |

The buyer is willing to pay more than the seller requires.

The contract executes the match, transfers shares to Alice and pays Bob.

The unused portion of the buyer's escrow is returned.

One important architectural distinction: the Python matcher can identify matching orders, but the actual asset transfers and accounting happen in the Stellar smart contract.

This means the matcher is not the custodian of user funds.

### **C. How the winning positions are paid**

Suppose the market resolves:

```plaintext
YES = winner
NO = loser
```

Alice holds:

- 70 YES shares.
- 30 NO shares.

Her redemption is:

\\[ Payout = WinningShares \\]

Therefore:

\\[ Payout = 70\ USDC \\]

The contract burns her outstanding positions and transfers 70 USDC to her.

The losing 30 shares have no redemption value.

For a void market, the implementation instead calculates:

\\[ Payout = \frac{TotalShares}{NumberOfOutcomes} \\]

For a three-outcome market, someone holding 90 shares distributed across outcomes receives 30 USDC.

The refund mechanism is separate. It becomes available after the configured refund deadline if the market remains unresolved.

See the `redeem()` and `refund()` implementations in the [Stellar contract](https://github.com/uuzor/star-market/blob/add-star-market-stack/stellar/contracts/prediction-market/src/lib.rs?utm_source=chatgpt.com).

## **6. The timing and refund protection**

I particul
