// SPDX-License-Identifier: MIT
#![no_std]

use stellar_axelar_gateway::executable::{AxelarExecutableInterface, CustomAxelarExecutable};
use stellar_axelar_std::soroban_sdk::token::TokenClient;
use stellar_axelar_std::{
    contract, contracterror, contractevent, contractimpl, contracttype, soroban_sdk, Address,
    AxelarExecutable, Bytes, BytesN, Env, String, Vec,
};

/// 1 USDC = 10^7 stroops; prices are in the same 7-decimal scale.
const PRICE_SCALE: i128 = 10_000_000;
/// Share scale: 1 share = 1 USDC at resolution. Amounts may be fractional,
/// down to one stroop of a share.
const SHARE: i128 = 10_000_000;
#[cfg(test)]
const OUTCOME_YES: u32 = 0;
#[cfg(test)]
const OUTCOME_NO: u32 = 1;
const VOID_OUTCOME: u32 = 255;
const SIDE_BUY: u32 = 0;
const SIDE_SELL: u32 = 1;

/// Cap the number of outcomes so orders, storage, and the indexer stay bounded.
const MIN_OUTCOME_COUNT: u32 = 2;
const MAX_OUTCOME_COUNT: u32 = 32;
/// Maximum metadata URI length. Metadata itself is off-chain.
const MAX_METADATA_URI_LEN: u32 = 512;

/// Wire-format version, must match `src/ResultPayload.sol::VERSION`.
const PAYLOAD_VERSION: u8 = 2;
/// Fixed payload length, must match `src/ResultPayload.sol::LENGTH`.
const PAYLOAD_LEN: u32 = 43;

/// A market must remain open at least this long after creation. This keeps
/// same-day and already-decided markets out of the venue.
const MIN_CLOSE_DELAY: u64 = 24 * 60 * 60;
/// Keep the maximum market lifetime below the maximum Soroban persistent TTL.
/// The extra 35 days cover the refund grace and avoid an entry expiring while
/// a long-dated market is still waiting for resolution.
const MAX_CLOSE_DELAY: u64 = 330 * 24 * 60 * 60;
/// Keep the market lead time aligned with the legacy policy: a result cannot
/// become knowable before the market has had time to attract a real book.
const MIN_LEAD_TIME: u64 = 72 * 60 * 60;
/// Betting must stop at least this long before Polymarket's result time.
const MIN_CLOSE_MARGIN: u64 = 24 * 60 * 60;
/// Refunds cannot start until this long after the result time, giving the
/// keeper time to deliver a result. Once this passes, resolution is no longer
/// accepted.
const REFUND_GRACE: u64 = 7 * 24 * 60 * 60;
/// Owner changes that redirect settlement authority are delayed. The owner
/// can still pause immediately, but resolver/relay changes cannot be
/// executed in the same transaction as the proposal.
const ADMIN_DELAY: u64 = 2 * 24 * 60 * 60;

const DAY_LEDGERS: u32 = 17_280;
const INSTANCE_TTL_THRESHOLD: u32 = 300 * DAY_LEDGERS;
const INSTANCE_TTL_EXTEND_TO: u32 = 365 * DAY_LEDGERS;
const PERSISTENT_TTL_THRESHOLD: u32 = 300 * DAY_LEDGERS;
const PERSISTENT_TTL_EXTEND_TO: u32 = 365 * DAY_LEDGERS;

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Market {
    pub outcome_count: u32,
    pub close_at: u64,
    /// Polymarket's result time. Betting must close before this.
    pub end_time: u64,
    /// First timestamp at which holders can take the refund. Resolution is
    /// rejected from this timestamp onward.
    pub refund_after: u64,
    pub resolved: bool,
    pub winning_outcome: u32,
    /// Supply per outcome; before resolution every entry equals collateral.
    pub supplies: Vec<i128>,
    /// USDC backing complete sets.
    pub collateral: i128,
    pub metadata_hash: BytesN<32>,
    pub metadata_uri: String,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Order {
    pub market_id: BytesN<32>,
    pub owner: Address,
    pub outcome: u32,
    pub side: u32,
    /// USDC per share, 7 decimals (0 < price < 1e7).
    pub price: i128,
    pub remaining: i128,
    /// USDC for buys, outcome shares for sells.
    pub escrow: i128,
    pub active: bool,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PendingResolver {
    pub resolver: Address,
    pub eta: u64,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PendingTrustedRelay {
    pub address: String,
    pub eta: u64,
}

#[contracttype]
pub enum DataKey {
    Owner,
    Usdc,
    Resolver,
    Gateway,
    TrustedRelay(String),
    PendingResolver,
    PendingTrustedRelay(String),
    Paused,
    OrderIdBase,
    NextOrderId,
    Market(BytesN<32>),
    Order(u64),
    Balance(BytesN<32>, u32, Address),
}

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum ContractError {
    NotOwner = 1,
    NotResolver = 2,
    Paused = 3,
    MarketExists = 4,
    MarketNotFound = 5,
    MarketResolved = 6,
    MarketNotResolved = 7,
    MarketClosed = 8,
    InvalidOutcome = 9,
    InvalidSide = 10,
    InvalidPrice = 11,
    InvalidAmount = 12,
    InsufficientBalance = 13,
    OrderNotFound = 14,
    OrderInactive = 15,
    NotOrderOwner = 16,
    IncompatibleOrders = 17,
    PriceMismatch = 18,
    Overfill = 19,
    NothingToRedeem = 20,
    TooEarly = 21,
    InvalidClose = 22,
    Overflow = 23,
    InsufficientCollateral = 24,
    SameOrder = 25,
    SelfTrade = 26,
    UntrustedSender = 27,
    InvalidPayload = 28,
    UnsupportedOutcomeCount = 29,
    /// Required by the Axelar executable derive.
    NotApproved = 30,
    /// Required by the axelar contractimpl migration guard.
    MigrationInProgress = 31,
    RefundNotOpen = 32,
    NothingToRefund = 33,
    RefundWindowOpen = 34,
    InvalidMetadata = 35,
    InvalidOutcomeCount = 36,
    InvalidSchedule = 37,
    PendingChangeNotFound = 38,
    AdminChangeNotReady = 39,
}

#[contractevent]
pub struct MarketCreated {
    pub market_id: BytesN<32>,
    pub outcome_count: u32,
    pub close_at: u64,
    pub end_time: u64,
    pub refund_after: u64,
    pub metadata_hash: BytesN<32>,
    pub metadata_uri: String,
}

#[contractevent]
pub struct Split {
    pub market_id: BytesN<32>,
    pub owner: Address,
    pub amount: i128,
}

#[contractevent]
pub struct Merged {
    pub market_id: BytesN<32>,
    pub owner: Address,
    pub amount: i128,
}

#[contractevent]
pub struct OutcomeTransferred {
    pub market_id: BytesN<32>,
    pub outcome: u32,
    pub from: Address,
    pub to: Address,
    pub amount: i128,
}

#[contractevent]
pub struct OrderPlaced {
    pub order_id: u64,
    pub market_id: BytesN<32>,
    pub owner: Address,
    pub outcome: u32,
    pub side: u32,
    pub price: i128,
    pub amount: i128,
}

#[contractevent]
pub struct OrderCancelled {
    pub order_id: u64,
    pub owner: Address,
    pub remaining: i128,
}

#[contractevent]
pub struct TradeMatched {
    pub buy_order_id: u64,
    pub sell_order_id: u64,
    pub market_id: BytesN<32>,
    pub outcome: u32,
    pub amount: i128,
    pub price: i128,
}

#[contractevent]
pub struct CompleteSetMinted {
    pub order_ids: Vec<u64>,
    pub market_id: BytesN<32>,
    pub amount: i128,
}

#[contractevent]
pub struct CompleteSetMerged {
    pub order_ids: Vec<u64>,
    pub market_id: BytesN<32>,
    pub amount: i128,
}

#[contractevent]
pub struct MarketResolved {
    pub market_id: BytesN<32>,
    pub outcome: u32,
}

#[contractevent]
pub struct Redeemed {
    pub market_id: BytesN<32>,
    pub owner: Address,
    pub payout: i128,
}

#[contractevent]
pub struct Refunded {
    pub market_id: BytesN<32>,
    pub owner: Address,
    pub payout: i128,
}

#[contractevent]
pub struct PausedSet {
    pub paused: bool,
}

#[contractevent]
pub struct ResolverSet {
    pub resolver: Address,
}

#[contractevent]
pub struct ResolverProposed {
    pub resolver: Address,
    pub eta: u64,
}

#[contractevent]
pub struct ResolverChangeCancelled {
    pub resolver: Address,
}

#[contractevent]
pub struct TrustedRelaySet {
    pub chain: String,
    pub address: String,
}

#[contractevent]
pub struct TrustedRelayProposed {
    pub chain: String,
    pub address: String,
    pub eta: u64,
}

#[contractevent]
pub struct TrustedRelayChangeCancelled {
    pub chain: String,
}

#[contractevent]
pub struct BettingClosedEarly {
    pub market_id: BytesN<32>,
    pub closed_at: u64,
    pub by: Address,
}

#[contractevent]
pub struct ResultApplied {
    pub market_id: BytesN<32>,
    pub outcome: u32,
    pub resolved_at: u64,
    pub source_chain: String,
}

#[contract]
#[derive(AxelarExecutable)]
pub struct PredictionMarket;

impl CustomAxelarExecutable for PredictionMarket {
    type Error = ContractError;

    fn __gateway(env: &Env) -> Address {
        env.storage().instance().get(&DataKey::Gateway).unwrap()
    }

    fn __execute(
        env: &Env,
        source_chain: String,
        _message_id: String,
        source_address: String,
        payload: Bytes,
    ) -> Result<(), Self::Error> {
        touch_instance(env);
        let trusted: Option<String> = env
            .storage()
            .instance()
            .get(&DataKey::TrustedRelay(source_chain.clone()));
        match trusted {
            Some(expected) if expected == source_address => {}
            _ => return Err(ContractError::UntrustedSender),
        }
        let decoded = decode_payload(env, &payload)?;
        touch_persistent(env, &DataKey::Market(decoded.market_id.clone()));
        let market = read_market(env, &decoded.market_id).ok_or(ContractError::MarketNotFound)?;
        if decoded.outcome_count as u32 != market.outcome_count {
            return Err(ContractError::UnsupportedOutcomeCount);
        }
        apply_resolution(
            env,
            decoded.market_id.clone(),
            decoded.winning_outcome as u32,
        )?;
        ResultApplied {
            market_id: decoded.market_id,
            outcome: decoded.winning_outcome as u32,
            resolved_at: decoded.resolved_at,
            source_chain,
        }
        .publish(env);
        Ok(())
    }
}

#[contractimpl]
impl PredictionMarket {
    pub fn __constructor(
        env: &Env,
        owner: Address,
        usdc: Address,
        resolver: Address,
        gateway: Address,
    ) {
        let store = env.storage().instance();
        store.set(&DataKey::Owner, &owner);
        store.set(&DataKey::Usdc, &usdc);
        store.set(&DataKey::Resolver, &resolver);
        store.set(&DataKey::Gateway, &gateway);
        store.set(&DataKey::Paused, &false);
        // A redeployed contract must not reuse the previous deployment's
        // numeric order IDs. Timestamp microseconds keep new IDs far above
        // IDs issued by any earlier deployment while staying JS-safe.
        let order_id_base = env.ledger().timestamp().saturating_mul(1_000_000);
        store.set(&DataKey::OrderIdBase, &order_id_base);
        store.set(&DataKey::NextOrderId, &order_id_base);
        touch_instance(env);
    }

    // ---------------------------------------------------------------------
    // Admin
    // ---------------------------------------------------------------------

    pub fn create_market(
        env: &Env,
        market_id: BytesN<32>,
        outcome_count: u32,
        close_at: u64,
        end_time: u64,
        refund_after: u64,
        metadata_hash: BytesN<32>,
        metadata_uri: String,
    ) -> Result<(), ContractError> {
        read_owner(env).require_auth();
        touch_instance(env);
        if outcome_count < MIN_OUTCOME_COUNT || outcome_count > MAX_OUTCOME_COUNT {
            return Err(ContractError::InvalidOutcomeCount);
        }
        if metadata_uri.len() > MAX_METADATA_URI_LEN {
            return Err(ContractError::InvalidMetadata);
        }
        let now = env.ledger().timestamp();
        let earliest_close = now
            .checked_add(MIN_CLOSE_DELAY)
            .ok_or(ContractError::Overflow)?;
        let latest_close = now
            .checked_add(MAX_CLOSE_DELAY)
            .ok_or(ContractError::Overflow)?;
        if close_at < earliest_close || close_at > latest_close {
            return Err(ContractError::InvalidClose);
        }
        let earliest_end = now
            .checked_add(MIN_LEAD_TIME)
            .ok_or(ContractError::Overflow)?;
        if end_time < earliest_end || end_time > latest_close {
            return Err(ContractError::InvalidSchedule);
        }
        let latest_betting_close = end_time
            .checked_sub(MIN_CLOSE_MARGIN)
            .ok_or(ContractError::InvalidSchedule)?;
        if close_at > latest_betting_close {
            return Err(ContractError::InvalidSchedule);
        }
        let earliest_refund = end_time
            .checked_add(REFUND_GRACE)
            .ok_or(ContractError::Overflow)?;
        if refund_after != earliest_refund {
            return Err(ContractError::InvalidClose);
        }
        if read_market(env, &market_id).is_some() {
            return Err(ContractError::MarketExists);
        }
        let mut supplies = Vec::new(env);
        let mut i = 0u32;
        while i < outcome_count {
            supplies.push_back(0i128);
            i += 1;
        }
        let market = Market {
            outcome_count,
            close_at,
            end_time,
            refund_after,
            resolved: false,
            winning_outcome: VOID_OUTCOME,
            supplies,
            collateral: 0,
            metadata_hash: metadata_hash.clone(),
            metadata_uri: metadata_uri.clone(),
        };
        write_market(env, &market_id, &market);
        MarketCreated {
            market_id,
            outcome_count,
            close_at,
            end_time,
            refund_after,
            metadata_hash,
            metadata_uri,
        }
        .publish(env);
        Ok(())
    }

    pub fn set_paused(env: &Env, paused: bool) -> Result<(), ContractError> {
        read_owner(env).require_auth();
        touch_instance(env);
        env.storage().instance().set(&DataKey::Paused, &paused);
        PausedSet { paused }.publish(env);
        Ok(())
    }

    pub fn propose_resolver(env: &Env, resolver: Address) -> Result<(), ContractError> {
        read_owner(env).require_auth();
        touch_instance(env);
        let eta = env
            .ledger()
            .timestamp()
            .checked_add(ADMIN_DELAY)
            .ok_or(ContractError::Overflow)?;
        env.storage().instance().set(
            &DataKey::PendingResolver,
            &PendingResolver {
                resolver: resolver.clone(),
                eta,
            },
        );
        ResolverProposed { resolver, eta }.publish(env);
        Ok(())
    }

    pub fn execute_resolver_change(env: &Env) -> Result<(), ContractError> {
        read_owner(env).require_auth();
        touch_instance(env);
        let pending: PendingResolver = env
            .storage()
            .instance()
            .get(&DataKey::PendingResolver)
            .ok_or(ContractError::PendingChangeNotFound)?;
        if env.ledger().timestamp() < pending.eta {
            return Err(ContractError::AdminChangeNotReady);
        }
        env.storage()
            .instance()
            .set(&DataKey::Resolver, &pending.resolver);
        env.storage()
            .instance()
            .remove(&DataKey::PendingResolver);
        ResolverSet {
            resolver: pending.resolver,
        }
        .publish(env);
        Ok(())
    }

    pub fn cancel_resolver_change(env: &Env) -> Result<(), ContractError> {
        read_owner(env).require_auth();
        touch_instance(env);
        let pending: PendingResolver = env
            .storage()
            .instance()
            .get(&DataKey::PendingResolver)
            .ok_or(ContractError::PendingChangeNotFound)?;
        env.storage()
            .instance()
            .remove(&DataKey::PendingResolver);
        ResolverChangeCancelled {
            resolver: pending.resolver,
        }
        .publish(env);
        Ok(())
    }

    pub fn propose_trusted_relay(
        env: &Env,
        chain: String,
        address: String,
    ) -> Result<(), ContractError> {
        read_owner(env).require_auth();
        touch_instance(env);
        let eta = env
            .ledger()
            .timestamp()
            .checked_add(ADMIN_DELAY)
            .ok_or(ContractError::Overflow)?;
        env.storage().instance().set(
            &DataKey::PendingTrustedRelay(chain.clone()),
            &PendingTrustedRelay {
                address: address.clone(),
                eta,
            },
        );
        TrustedRelayProposed {
            chain,
            address,
            eta,
        }
        .publish(env);
        Ok(())
    }

    pub fn execute_trusted_relay_change(
        env: &Env,
        chain: String,
    ) -> Result<(), ContractError> {
        read_owner(env).require_auth();
        touch_instance(env);
        let key = DataKey::PendingTrustedRelay(chain.clone());
        let pending: PendingTrustedRelay = env
            .storage()
            .instance()
            .get(&key)
            .ok_or(ContractError::PendingChangeNotFound)?;
        if env.ledger().timestamp() < pending.eta {
            return Err(ContractError::AdminChangeNotReady);
        }
        env.storage()
            .instance()
            .set(&DataKey::TrustedRelay(chain.clone()), &pending.address);
        env.storage().instance().remove(&key);
        TrustedRelaySet {
            chain,
            address: pending.address,
        }
        .publish(env);
        Ok(())
    }

    pub fn cancel_trusted_relay_change(
        env: &Env,
        chain: String,
    ) -> Result<(), ContractError> {
        read_owner(env).require_auth();
        touch_instance(env);
        let key = DataKey::PendingTrustedRelay(chain.clone());
        let pending: Option<PendingTrustedRelay> = env.storage().instance().get(&key);
        if pending.is_none() {
            return Err(ContractError::PendingChangeNotFound);
        }
        env.storage().instance().remove(&key);
        TrustedRelayChangeCancelled { chain }.publish(env);
        Ok(())
    }

    /// Stop betting early. This only moves close_at earlier, never later.
    pub fn close_betting_early(
        env: &Env,
        caller: Address,
        market_id: BytesN<32>,
    ) -> Result<(), ContractError> {
        caller.require_auth();
        if caller != read_owner(env) {
            return Err(ContractError::NotOwner);
        }
        touch_instance(env);
        let mut market = read_market(env, &market_id).ok_or(ContractError::MarketNotFound)?;
        if market.resolved {
            return Err(ContractError::MarketResolved);
        }
        let now = env.ledger().timestamp();
        if now < market.close_at {
            market.close_at = now;
            write_market(env, &market_id, &market);
            BettingClosedEarly {
                market_id,
                closed_at: now,
                by: caller,
            }
            .publish(env);
        }
        Ok(())
    }

    /// Anchor a metadata document to the market. The metadata itself stays
    /// off-chain; only its hash and URI are stored here.
    pub fn set_metadata(
        env: &Env,
        market_id: BytesN<32>,
        metadata_hash: BytesN<32>,
        metadata_uri: String,
    ) -> Result<(), ContractError> {
        read_owner(env).require_auth();
        touch_instance(env);
        if metadata_uri.len() > MAX_METADATA_URI_LEN {
            return Err(ContractError::InvalidMetadata);
        }
        let mut market = read_market(env, &market_id).ok_or(ContractError::MarketNotFound)?;
        if market.resolved {
            return Err(ContractError::MarketResolved);
        }
        market.metadata_hash = metadata_hash;
        market.metadata_uri = metadata_uri;
        write_market(env, &market_id, &market);
        Ok(())
    }

    // ---------------------------------------------------------------------
    // Primary market: split / merge / transfer
    // ---------------------------------------------------------------------

    pub fn split(
        env: &Env,
        owner: Address,
        market_id: BytesN<32>,
        amount: i128,
    ) -> Result<(), ContractError> {
        owner.require_auth();
        touch_instance(env);
        require_not_paused(env)?;
        if amount <= 0 {
            return Err(ContractError::InvalidAmount);
        }
        let mut market = read_market(env, &market_id).ok_or(ContractError::MarketNotFound)?;
        require_open(env, &market)?;

        usdc(env).transfer(&owner, &env.current_contract_address(), &amount);
        market.collateral = add(market.collateral, amount)?;
        let mut i = 0u32;
        while i < market.outcome_count {
            let supply = add(supply_at(&market, i)?, amount)?;
            set_supply(&mut market, i, supply)?;
            credit(env, &market_id, i, &owner, amount)?;
            i += 1;
        }
        write_market(env, &market_id, &market);

        Split {
            market_id,
            owner,
            amount,
        }
        .publish(env);
        Ok(())
    }

    /// A complete set can be merged before resolution, including after the
    /// trading halt, because it is not a trade and cannot be informed.
    pub fn merge(
        env: &Env,
        owner: Address,
        market_id: BytesN<32>,
        amount: i128,
    ) -> Result<(), ContractError> {
        owner.require_auth();
        touch_instance(env);
        if amount <= 0 {
            return Err(ContractError::InvalidAmount);
        }
        let mut market = read_market(env, &market_id).ok_or(ContractError::MarketNotFound)?;
        if market.resolved {
            return Err(ContractError::MarketResolved);
        }
        let mut i = 0u32;
        while i < market.outcome_count {
            if read_balance(env, &market_id, i, &owner) < amount {
                return Err(ContractError::InsufficientBalance);
            }
            i += 1;
        }

        i = 0;
        while i < market.outcome_count {
            debit(env, &market_id, i, &owner, amount)?;
            let supply = sub(supply_at(&market, i)?, amount)?;
            set_supply(&mut market, i, supply)?;
            i += 1;
        }
        market.collateral = sub(market.collateral, amount)?;
        write_market(env, &market_id, &market);
        usdc(env).transfer(&env.current_contract_address(), &owner, &amount);

        Merged {
            market_id,
            owner,
            amount,
        }
        .publish(env);
        Ok(())
    }

    pub fn transfer_outcome(
        env: &Env,
        from: Address,
        market_id: BytesN<32>,
        outcome: u32,
        to: Address,
        amount: i128,
    ) -> Result<(), ContractError> {
        from.require_auth();
        touch_instance(env);
        require_not_paused(env)?;
        if amount <= 0 {
            return Err(ContractError::InvalidAmount);
        }
        if from == to {
            return Err(ContractError::InvalidAmount);
        }
        let market = read_market(env, &market_id).ok_or(ContractError::MarketNotFound)?;
        require_open(env, &market)?;
        require_outcome(outcome, market.outcome_count)?;
        move_balance(env, &market_id, outcome, &from, &to, amount)?;
        OutcomeTransferred {
            market_id,
            outcome,
            from,
            to,
            amount,
        }
        .publish(env);
        Ok(())
    }

    // ---------------------------------------------------------------------
    // Orders
    // ---------------------------------------------------------------------

    pub fn place_order(
        env: &Env,
        owner: Address,
        market_id: BytesN<32>,
        outcome: u32,
        side: u32,
        price: i128,
        amount: i128,
    ) -> Result<u64, ContractError> {
        owner.require_auth();
        touch_instance(env);
        require_not_paused(env)?;
        if side != SIDE_BUY && side != SIDE_SELL {
            return Err(ContractError::InvalidSide);
        }
        if price <= 0 || price >= PRICE_SCALE {
            return Err(ContractError::InvalidPrice);
        }
        if amount <= 0 {
            return Err(ContractError::InvalidAmount);
        }
        let market = read_market(env, &market_id).ok_or(ContractError::MarketNotFound)?;
        require_open(env, &market)?;
        require_outcome(outcome, market.outcome_count)?;

        let escrow = if side == SIDE_BUY {
            buy_cost(price, amount)?
        } else {
            move_balance(
                env,
                &market_id,
                outcome,
                &owner,
                &env.current_contract_address(),
                amount,
            )?;
            amount
        };

        if side == SIDE_BUY {
            usdc(env).transfer(&owner, &env.current_contract_address(), &escrow);
        }

        let order_id = read_next_order_id(env);
        env.storage()
            .instance()
            .set(&DataKey::NextOrderId, &(order_id + 1));
        let order = Order {
            market_id: market_id.clone(),
            owner: owner.clone(),
            outcome,
            side,
            price,
            remaining: amount,
            escrow,
            active: true,
        };
        write_order(env, order_id, &order);
        OrderPlaced {
            order_id,
            market_id,
            owner,
            outcome,
            side,
            price,
            amount,
        }
        .publish(env);
        Ok(order_id)
    }

    pub fn cancel_order(env: &Env, owner: Address, order_id: u64) -> Result<(), ContractError> {
        owner.require_auth();
        touch_instance(env);
        touch_persistent(env, &DataKey::Order(order_id));
        let mut order = read_order(env, order_id).ok_or(ContractError::OrderNotFound)?;
        if !order.active {
            return Err(ContractError::OrderInactive);
        }
        if order.owner != owner {
            return Err(ContractError::NotOrderOwner);
        }

        if order.escrow > 0 {
            if order.side == SIDE_BUY {
                usdc(env).transfer(&env.current_contract_address(), &order.owner, &order.escrow);
            } else {
                move_balance(
                    env,
                    &order.market_id,
                    order.outcome,
                    &env.current_contract_address(),
                    &order.owner,
                    order.escrow,
                )?;
            }
        }
        order.remaining = 0;
        order.escrow = 0;
        order.active = false;
        write_order(env, order_id, &order);
        OrderCancelled {
            order_id,
            owner,
            remaining: 0,
        }
        .publish(env);
        Ok(())
    }

    /// Same-outcome match: transfer escrowed shares from seller to buyer.
    pub fn match_orders(
        env: &Env,
        buy_order_id: u64,
        sell_order_id: u64,
        amount: i128,
    ) -> Result<(), ContractError> {
        touch_instance(env);
        require_not_paused(env)?;
        if buy_order_id == sell_order_id {
            return Err(ContractError::SameOrder);
        }
        let mut buy = read_order(env, buy_order_id).ok_or(ContractError::OrderNotFound)?;
        let mut sell = read_order(env, sell_order_id).ok_or(ContractError::OrderNotFound)?;
        if !buy.active || !sell.active {
            return Err(ContractError::OrderInactive);
        }
        if buy.side != SIDE_BUY || sell.side != SIDE_SELL {
            return Err(ContractError::IncompatibleOrders);
        }
        if buy.market_id != sell.market_id || buy.outcome != sell.outcome {
            return Err(ContractError::IncompatibleOrders);
        }
        if buy.owner == sell.owner {
            return Err(ContractError::SelfTrade);
        }
        if amount <= 0 {
            return Err(ContractError::InvalidAmount);
        }
        if amount > buy.remaining || amount > sell.remaining {
            return Err(ContractError::Overfill);
        }
        let market = read_market(env, &buy.market_id).ok_or(ContractError::MarketNotFound)?;
        require_open(env, &market)?;
        if buy.price < sell.price {
            return Err(ContractError::PriceMismatch);
        }

        let escrow_used = mul_div(buy.price, amount, SHARE)?;
        if escrow_used <= 0 || escrow_used > buy.escrow {
            return Err(ContractError::Overfill);
        }
        let payment = mul_div(sell.price, amount, SHARE)?;
        if payment <= 0 {
            return Err(ContractError::InvalidAmount);
        }
        let refund = sub(escrow_used, payment)?;

        move_balance(
            env,
            &buy.market_id,
            buy.outcome,
            &env.current_contract_address(),
            &buy.owner,
            amount,
        )?;
        let token = usdc(env);
        token.transfer(&env.current_contract_address(), &sell.owner, &payment);
        if refund > 0 {
            token.transfer(&env.current_contract_address(), &buy.owner, &refund);
        }

        buy.escrow = sub(buy.escrow, escrow_used)?;
        buy.remaining = sub(buy.remaining, amount)?;
        sell.escrow = sub(sell.escrow, amount)?;
        sell.remaining = sub(sell.remaining, amount)?;
        if buy.remaining == 0 {
            if buy.escrow > 0 {
                token.transfer(&env.current_contract_address(), &buy.owner, &buy.escrow);
                buy.escrow = 0;
            }
            buy.active = false;
        }
        if sell.remaining == 0 {
            sell.escrow = 0;
            sell.active = false;
        }
        write_order(env, buy_order_id, &buy);
        write_order(env, sell_order_id, &sell);
        TradeMatched {
            buy_order_id,
            sell_order_id,
            market_id: buy.market_id,
            outcome: buy.outcome,
            amount,
            price: sell.price,
        }
        .publish(env);
        Ok(())
    }

    /// Buy one order in every outcome at prices that sum to at least 1 USDC.
    /// The caller supplies order ids in outcome order: ids[0] is outcome 0.
    /// Buyers pay pro-rata; any excess escrow is refunded as price improvement.
    pub fn match_complete_set_buy(
        env: &Env,
        market_id: BytesN<32>,
        order_ids: Vec<u64>,
        amount: i128,
    ) -> Result<(), ContractError> {
        touch_instance(env);
        require_not_paused(env)?;
        if amount <= 0 {
            return Err(ContractError::InvalidAmount);
        }
        let mut market = read_market(env, &market_id).ok_or(ContractError::MarketNotFound)?;
        require_open(env, &market)?;
        if order_ids.len() != market.outcome_count {
            return Err(ContractError::IncompatibleOrders);
        }

        let mut orders: Vec<Order> = Vec::new(env);
        let mut price_sum = 0i128;
        let mut i = 0u32;
        while i < market.outcome_count {
            let order_id = order_ids.get(i).ok_or(ContractError::OrderNotFound)?;
            let order = read_order(env, order_id).ok_or(ContractError::OrderNotFound)?;
            if !order.active {
                return Err(ContractError::OrderInactive);
            }
            if order.market_id != market_id || order.side != SIDE_BUY || order.outcome != i {
                return Err(ContractError::IncompatibleOrders);
            }
            if amount > order.remaining {
                return Err(ContractError::Overfill);
            }
            let mut j = 0u32;
            while j < i {
                let other = orders.get(j).ok_or(ContractError::IncompatibleOrders)?;
                if other.owner == order.owner {
                    return Err(ContractError::SelfTrade);
                }
                j += 1;
            }
            price_sum = add(price_sum, order.price)?;
            orders.push_back(order);
            i += 1;
        }
        if price_sum < PRICE_SCALE {
            return Err(ContractError::PriceMismatch);
        }

        // Distribute the 1 USDC complete-set value across the legs. When the
        // bids sum above 1 USDC, every buyer pays a pro-rata discount and
        // keeps the rest of its escrow.
        let mut prices = Vec::new(env);
        i = 0;
        while i < market.outcome_count {
            let order = orders.get(i).ok_or(ContractError::OrderNotFound)?;
            prices.push_back(order.price);
            i += 1;
        }
        let costs = allocate_pro_rata(env, &prices, amount, price_sum)?;
        i = 0;
        while i < market.outcome_count {
            let order = orders.get(i).ok_or(ContractError::OrderNotFound)?;
            let cost = costs.get(i).ok_or(ContractError::InvalidAmount)?;
            if cost > order.escrow {
                return Err(ContractError::Overfill);
            }
            i += 1;
        }

        i = 0;
        while i < market.outcome_count {
            let mut order = orders.get(i).ok_or(ContractError::OrderNotFound)?;
            let cost = costs.get(i).ok_or(ContractError::InvalidAmount)?;
            order.escrow = sub(order.escrow, cost)?;
            order.remaining = sub(order.remaining, amount)?;
            let supply = add(supply_at(&market, i)?, amount)?;
            set_supply(&mut market, i, supply)?;
            credit(env, &market_id, i, &order.owner, amount)?;
            if order.remaining == 0 {
                if order.escrow > 0 {
                    usdc(env).transfer(
                        &env.current_contract_address(),
                        &order.owner,
                        &order.escrow,
                    );
                    order.escrow = 0;
                }
                order.active = false;
            }
            write_order(
                env,
                order_ids.get(i).ok_or(ContractError::OrderNotFound)?,
                &order,
            );
            orders.set(i, order);
            i += 1;
        }
        market.collateral = add(market.collateral, amount)?;
        write_market(env, &market_id, &market);
        CompleteSetMinted {
            order_ids,
            market_id,
            amount,
        }
        .publish(env);
        Ok(())
    }

    /// Sell one order in every outcome at prices that sum to at most 1 USDC.
    /// Sellers receive pro-rata; the merge premium is shared proportionally.
    pub fn match_complete_set_sell(
        env: &Env,
        market_id: BytesN<32>,
        order_ids: Vec<u64>,
        amount: i128,
    ) -> Result<(), ContractError> {
        touch_instance(env);
        require_not_paused(env)?;
        if amount <= 0 {
            return Err(ContractError::InvalidAmount);
        }
        let mut market = read_market(env, &market_id).ok_or(ContractError::MarketNotFound)?;
        require_open(env, &market)?;
        if order_ids.len() != market.outcome_count {
            return Err(ContractError::IncompatibleOrders);
        }

        let mut orders: Vec<Order> = Vec::new(env);
        let mut price_sum = 0i128;
        let mut i = 0u32;
        while i < market.outcome_count {
            let order_id = order_ids.get(i).ok_or(ContractError::OrderNotFound)?;
            let order = read_order(env, order_id).ok_or(ContractError::OrderNotFound)?;
            if !order.active {
                return Err(ContractError::OrderInactive);
            }
            if order.market_id != market_id || order.side != SIDE_SELL || order.outcome != i {
                return Err(ContractError::IncompatibleOrders);
            }
            if amount > order.remaining || amount > order.escrow {
                return Err(ContractError::Overfill);
            }
            let mut j = 0u32;
            while j < i {
                let other = orders.get(j).ok_or(ContractError::IncompatibleOrders)?;
                if other.owner == order.owner {
                    return Err(ContractError::SelfTrade);
                }
                j += 1;
            }
            price_sum = add(price_sum, order.price)?;
            orders.push_back(order);
            i += 1;
        }
        if price_sum > PRICE_SCALE {
            return Err(ContractError::PriceMismatch);
        }

        // When asks sum below 1 USDC, merging a complete set produces more
        // than the orders ask for. Every seller receives a pro-rata premium.
        let mut prices = Vec::new(env);
        i = 0;
        while i < market.outcome_count {
            let order = orders.get(i).ok_or(ContractError::OrderNotFound)?;
            prices.push_back(order.price);
            i += 1;
        }
        let payments = allocate_pro_rata(env, &prices, amount, price_sum)?;
        i = 0;
        while i < market.outcome_count {
            let mut order = orders.get(i).ok_or(ContractError::OrderNotFound)?;
            let payment = payments.get(i).ok_or(ContractError::InvalidAmount)?;
            debit(env, &market_id, i, &env.current_contract_address(), amount)?;
            let supply = sub(supply_at(&market, i)?, amount)?;
            set_supply(&mut market, i, supply)?;
            order.escrow = sub(order.escrow, amount)?;
            order.remaining = sub(order.remaining, amount)?;
            if order.remaining == 0 {
                order.escrow = 0;
                order.active = false;
            }
            usdc(env).transfer(&env.current_contract_address(), &order.owner, &payment);
            write_order(
                env,
                order_ids.get(i).ok_or(ContractError::OrderNotFound)?,
                &order,
            );
            orders.set(i, order);
            i += 1;
        }
        market.collateral = sub(market.collateral, amount)?;
        write_market(env, &market_id, &market);
        CompleteSetMerged {
            order_ids,
            market_id,
            amount,
        }
        .publish(env);
        Ok(())
    }

    /// Binary compatibility wrapper for the old YES/NO call.
    pub fn match_buy_orders(
        env: &Env,
        yes_order_id: u64,
        no_order_id: u64,
        amount: i128,
    ) -> Result<(), ContractError> {
        let yes = read_order(env, yes_order_id).ok_or(ContractError::OrderNotFound)?;
        let mut ids = Vec::new(env);
        ids.push_back(yes_order_id);
        ids.push_back(no_order_id);
        Self::match_complete_set_buy(env, yes.market_id, ids, amount)
    }

    /// Binary compatibility wrapper for the old YES/NO call.
    pub fn match_sell_orders(
        env: &Env,
        yes_order_id: u64,
        no_order_id: u64,
        amount: i128,
    ) -> Result<(), ContractError> {
        let yes = read_order(env, yes_order_id).ok_or(ContractError::OrderNotFound)?;
        let mut ids = Vec::new(env);
        ids.push_back(yes_order_id);
        ids.push_back(no_order_id);
        Self::match_complete_set_sell(env, yes.market_id, ids, amount)
    }

    // ---------------------------------------------------------------------
    // Resolution and redemption
    // ---------------------------------------------------------------------

    pub fn resolve(env: &Env, market_id: BytesN<32>, outcome: u32) -> Result<(), ContractError> {
        read_resolver(env).require_auth();
        touch_instance(env);
        apply_resolution(env, market_id, outcome)
    }

    pub fn redeem(env: &Env, owner: Address, market_id: BytesN<32>) -> Result<i128, ContractError> {
        owner.require_auth();
        touch_instance(env);
        touch_persistent(env, &DataKey::Market(market_id.clone()));
        let mut market = read_market(env, &market_id).ok_or(ContractError::MarketNotFound)?;
        if !market.resolved {
            return Err(ContractError::MarketNotResolved);
        }

        let mut total = 0i128;
        let mut winning = 0i128;
        let mut i = 0u32;
        while i < market.outcome_count {
            touch_persistent(env, &balance_key(&market_id, i, &owner));
            let balance = read_balance(env, &market_id, i, &owner);
            total = add(total, balance)?;
            if market.winning_outcome != VOID_OUTCOME && market.winning_outcome == i {
                winning = add(winning, balance)?;
            }
            i += 1;
        }
        if total == 0 {
            return Err(ContractError::NothingToRedeem);
        }

        let payout = if market.winning_outcome == VOID_OUTCOME {
            total
                .checked_div(market.outcome_count as i128)
                .ok_or(ContractError::InvalidAmount)?
        } else {
            winning
        };

        i = 0;
        while i < market.outcome_count {
            let balance = read_balance(env, &market_id, i, &owner);
            if balance > 0 {
                write_balance(env, &market_id, i, &owner, 0)?;
                let supply = sub(supply_at(&market, i)?, balance)?;
                set_supply(&mut market, i, supply)?;
            }
            i += 1;
        }
        market.collateral = sub(market.collateral, payout)?;
        write_market(env, &market_id, &market);
        if payout > 0 {
            usdc(env).transfer(&env.current_contract_address(), &owner, &payout);
        }

        Redeemed {
            market_id,
            owner,
            payout,
        }
        .publish(env);
        Ok(payout)
    }

    /// Refund every free outcome share at 1/N of a complete set after the
    /// resolution deadline. Sell orders must be cancelled first so their
    /// escrowed shares return to the owner. Buy escrow is refunded by
    /// cancelling the order.
    pub fn refund(env: &Env, owner: Address, market_id: BytesN<32>) -> Result<i128, ContractError> {
        owner.require_auth();
        touch_instance(env);
        touch_persistent(env, &DataKey::Market(market_id.clone()));
        let mut market = read_market(env, &market_id).ok_or(ContractError::MarketNotFound)?;
        if market.resolved {
            return Err(ContractError::MarketResolved);
        }
        if env.ledger().timestamp() < market.refund_after {
            return Err(ContractError::RefundNotOpen);
        }

        let mut total = 0i128;
        let mut i = 0u32;
        while i < market.outcome_count {
            touch_persistent(env, &balance_key(&market_id, i, &owner));
            total = add(total, read_balance(env, &market_id, i, &owner))?;
            i += 1;
        }
        if total == 0 {
            return Err(ContractError::NothingToRefund);
        }
        let payout = total
            .checked_div(market.outcome_count as i128)
            .ok_or(ContractError::InvalidAmount)?;

        i = 0;
        while i < market.outcome_count {
            let balance = read_balance(env, &market_id, i, &owner);
            if balance > 0 {
                write_balance(env, &market_id, i, &owner, 0)?;
                let supply = sub(supply_at(&market, i)?, balance)?;
                set_supply(&mut market, i, supply)?;
            }
            i += 1;
        }
        market.collateral = sub(market.collateral, payout)?;
        write_market(env, &market_id, &market);
        if payout > 0 {
            usdc(env).transfer(&env.current_contract_address(), &owner, &payout);
        }

        Refunded {
            market_id,
            owner,
            payout,
        }
        .publish(env);
        Ok(payout)
    }

    // ---------------------------------------------------------------------
    // Views
    // ---------------------------------------------------------------------

    pub fn market(env: &Env, market_id: BytesN<32>) -> Option<Market> {
        read_market(env, &market_id)
    }

    pub fn order(env: &Env, order_id: u64) -> Option<Order> {
        read_order(env, order_id)
    }

    pub fn balance(env: &Env, market_id: BytesN<32>, outcome: u32, owner: Address) -> i128 {
        read_balance(env, &market_id, outcome, &owner)
    }

    pub fn order_count(env: &Env) -> u64 {
        read_next_order_id(env).saturating_sub(read_order_id_base(env))
    }

    pub fn owner(env: &Env) -> Address {
        read_owner(env)
    }

    pub fn resolver(env: &Env) -> Address {
        read_resolver(env)
    }

    pub fn trusted_relay(env: &Env, chain: String) -> Option<String> {
        env.storage().instance().get(&DataKey::TrustedRelay(chain))
    }

    pub fn paused(env: &Env) -> bool {
        read_paused(env)
    }

    pub fn usdc_token(env: &Env) -> Address {
        read_usdc(env)
    }

    /// Permissionless TTL refresh for a market that is waiting for resolution.
    pub fn touch_market(env: &Env, market_id: BytesN<32>) -> Result<(), ContractError> {
        touch_instance(env);
        if !touch_persistent(env, &DataKey::Market(market_id)) {
            return Err(ContractError::MarketNotFound);
        }
        Ok(())
    }

    /// Permissionless TTL refresh for an open order and its escrow balance.
    pub fn touch_order(env: &Env, order_id: u64) -> Result<(), ContractError> {
        touch_instance(env);
        let order = read_order(env, order_id).ok_or(ContractError::OrderNotFound)?;
        touch_persistent(env, &DataKey::Market(order.market_id.clone()));
        touch_persistent(env, &DataKey::Order(order_id));
        if order.side == SIDE_SELL {
            touch_persistent(
                env,
                &balance_key(
                    &order.market_id,
                    order.outcome,
                    &env.current_contract_address(),
                ),
            );
        }
        Ok(())
    }

    /// Permissionless TTL refresh for a holder balance.
    pub fn touch_balance(
        env: &Env,
        market_id: BytesN<32>,
        outcome: u32,
        owner: Address,
    ) -> Result<(), ContractError> {
        touch_instance(env);
        touch_persistent(env, &DataKey::Market(market_id.clone()));
        touch_persistent(env, &balance_key(&market_id, outcome, &owner));
        Ok(())
    }
}

// -------------------------------------------------------------------------
// Storage helpers
// -------------------------------------------------------------------------

fn touch_instance(env: &Env) {
    env.storage()
        .instance()
        .extend_ttl(INSTANCE_TTL_THRESHOLD, INSTANCE_TTL_EXTEND_TO);
}

fn extend_persistent(env: &Env, key: &DataKey) {
    env.storage()
        .persistent()
        .extend_ttl(key, PERSISTENT_TTL_THRESHOLD, PERSISTENT_TTL_EXTEND_TO);
}

fn touch_persistent(env: &Env, key: &DataKey) -> bool {
    if env.storage().persistent().has(key) {
        extend_persistent(env, key);
        true
    } else {
        false
    }
}

fn read_owner(env: &Env) -> Address {
    env.storage().instance().get(&DataKey::Owner).unwrap()
}

fn read_usdc(env: &Env) -> Address {
    env.storage().instance().get(&DataKey::Usdc).unwrap()
}

fn read_resolver(env: &Env) -> Address {
    env.storage().instance().get(&DataKey::Resolver).unwrap()
}

struct Decoded {
    market_id: BytesN<32>,
    outcome_count: u8,
    winning_outcome: u8,
    resolved_at: u64,
}

fn decode_payload(env: &Env, payload: &Bytes) -> Result<Decoded, ContractError> {
    if payload.len() != PAYLOAD_LEN || payload.get_unchecked(0) != PAYLOAD_VERSION {
        return Err(ContractError::InvalidPayload);
    }
    let mut mid = [0u8; 32];
    let mut i: u32 = 0;
    while i < 32 {
        mid[i as usize] = payload.get_unchecked(1 + i);
        i += 1;
    }
    let mut resolved_at: u64 = 0;
    i = 0;
    while i < 8 {
        resolved_at = (resolved_at << 8) | payload.get_unchecked(35 + i) as u64;
        i += 1;
    }
    Ok(Decoded {
        market_id: BytesN::from_array(env, &mid),
        outcome_count: payload.get_unchecked(33),
        winning_outcome: payload.get_unchecked(34),
        resolved_at,
    })
}

fn apply_resolution(env: &Env, market_id: BytesN<32>, outcome: u32) -> Result<(), ContractError> {
    touch_persistent(env, &DataKey::Market(market_id.clone()));
    let mut market = read_market(env, &market_id).ok_or(ContractError::MarketNotFound)?;
    if outcome != VOID_OUTCOME && outcome >= market.outcome_count {
        return Err(ContractError::InvalidOutcome);
    }
    if market.resolved {
        return Err(ContractError::MarketResolved);
    }
    if env.ledger().timestamp() < market.close_at {
        return Err(ContractError::TooEarly);
    }
    if env.ledger().timestamp() < market.end_time {
        return Err(ContractError::TooEarly);
    }
    if env.ledger().timestamp() >= market.refund_after {
        return Err(ContractError::RefundWindowOpen);
    }
    market.resolved = true;
    market.winning_outcome = outcome;
    write_market(env, &market_id, &market);
    MarketResolved { market_id, outcome }.publish(env);
    Ok(())
}

fn read_paused(env: &Env) -> bool {
    env.storage()
        .instance()
        .get(&DataKey::Paused)
        .unwrap_or(false)
}

fn read_order_id_base(env: &Env) -> u64 {
    env.storage()
        .instance()
        .get(&DataKey::OrderIdBase)
        .unwrap_or(0)
}

fn read_next_order_id(env: &Env) -> u64 {
    env.storage()
        .instance()
        .get(&DataKey::NextOrderId)
        .unwrap_or_else(|| read_order_id_base(env))
}

fn read_market(env: &Env, market_id: &BytesN<32>) -> Option<Market> {
    env.storage()
        .persistent()
        .get(&DataKey::Market(market_id.clone()))
}

fn write_market(env: &Env, market_id: &BytesN<32>, market: &Market) {
    let key = DataKey::Market(market_id.clone());
    env.storage().persistent().set(&key, market);
    extend_persistent(env, &key);
}

fn read_order(env: &Env, order_id: u64) -> Option<Order> {
    env.storage().persistent().get(&DataKey::Order(order_id))
}

fn write_order(env: &Env, order_id: u64, order: &Order) {
    let key = DataKey::Order(order_id);
    env.storage().persistent().set(&key, order);
    extend_persistent(env, &key);
}

fn balance_key(market_id: &BytesN<32>, outcome: u32, owner: &Address) -> DataKey {
    DataKey::Balance(market_id.clone(), outcome, owner.clone())
}

fn read_balance(env: &Env, market_id: &BytesN<32>, outcome: u32, owner: &Address) -> i128 {
    env.storage()
        .persistent()
        .get(&balance_key(market_id, outcome, owner))
        .unwrap_or(0)
}

fn write_balance(
    env: &Env,
    market_id: &BytesN<32>,
    outcome: u32,
    owner: &Address,
    amount: i128,
) -> Result<(), ContractError> {
    let key = balance_key(market_id, outcome, owner);
    env.storage().persistent().set(&key, &amount);
    extend_persistent(env, &key);
    Ok(())
}

fn credit(
    env: &Env,
    market_id: &BytesN<32>,
    outcome: u32,
    owner: &Address,
    amount: i128,
) -> Result<(), ContractError> {
    let next = add(read_balance(env, market_id, outcome, owner), amount)?;
    write_balance(env, market_id, outcome, owner, next)
}

fn debit(
    env: &Env,
    market_id: &BytesN<32>,
    outcome: u32,
    owner: &Address,
    amount: i128,
) -> Result<(), ContractError> {
    let current = read_balance(env, market_id, outcome, owner);
    if current < amount {
        return Err(ContractError::InsufficientBalance);
    }
    write_balance(env, market_id, outcome, owner, sub(current, amount)?)
}

fn move_balance(
    env: &Env,
    market_id: &BytesN<32>,
    outcome: u32,
    from: &Address,
    to: &Address,
    amount: i128,
) -> Result<(), ContractError> {
    debit(env, market_id, outcome, from, amount)?;
    credit(env, market_id, outcome, to, amount)
}

// -------------------------------------------------------------------------
// Arithmetic and checks
// -------------------------------------------------------------------------

fn usdc(env: &Env) -> TokenClient<'_> {
    TokenClient::new(env, &read_usdc(env))
}

fn add(a: i128, b: i128) -> Result<i128, ContractError> {
    a.checked_add(b).ok_or(ContractError::Overflow)
}

fn sub(a: i128, b: i128) -> Result<i128, ContractError> {
    a.checked_sub(b).ok_or(ContractError::Overflow)
}

fn mul_div(value: i128, amount: i128, denominator: i128) -> Result<i128, ContractError> {
    value
        .checked_mul(amount)
        .ok_or(ContractError::Overflow)?
        .checked_div(denominator)
        .ok_or(ContractError::InvalidAmount)
}

fn mul_div_ceil(value: i128, amount: i128, denominator: i128) -> Result<i128, ContractError> {
    let product = value.checked_mul(amount).ok_or(ContractError::Overflow)?;
    let quotient = product
        .checked_div(denominator)
        .ok_or(ContractError::InvalidAmount)?;
    let remainder = product
        .checked_rem(denominator)
        .ok_or(ContractError::InvalidAmount)?;
    if remainder > 0 {
        add(quotient, 1)
    } else {
        Ok(quotient)
    }
}

fn buy_cost(price: i128, amount: i128) -> Result<i128, ContractError> {
    let cost = mul_div_ceil(price, amount, SHARE)?;
    if cost <= 0 {
        return Err(ContractError::InvalidAmount);
    }
    Ok(cost)
}

/// Split `amount` across prices proportionally to `prices`.
///
/// All legs get their floor share first. The few leftover stroops go to the
/// largest fractional remainders, so the result always sums to exactly
/// `amount` without exceeding any leg's pro-rata ceiling.
fn allocate_pro_rata(
    env: &Env,
    prices: &Vec<i128>,
    amount: i128,
    denominator: i128,
) -> Result<Vec<i128>, ContractError> {
    if denominator <= 0 {
        return Err(ContractError::InvalidAmount);
    }
    let count = prices.len();
    if count == 0 {
        return Err(ContractError::IncompatibleOrders);
    }

    let mut shares = Vec::new(env);
    let mut remainders = Vec::new(env);
    let mut allocated = 0i128;
    let mut i = 0u32;
    while i < count {
        let price = prices.get(i).ok_or(ContractError::InvalidAmount)?;
        let product = price.checked_mul(amount).ok_or(ContractError::Overflow)?;
        let share = product
            .checked_div(denominator)
            .ok_or(ContractError::InvalidAmount)?;
        let remainder = product
            .checked_rem(denominator)
            .ok_or(ContractError::InvalidAmount)?;
        shares.push_back(share);
        remainders.push_back(remainder);
        allocated = add(allocated, share)?;
        i += 1;
    }

    let mut leftover = sub(amount, allocated)?;
    while leftover > 0 {
        let mut best = 0u32;
        let mut best_remainder = -1i128;
        i = 0;
        while i < count {
            let remainder = remainders.get(i).ok_or(ContractError::InvalidAmount)?;
            if remainder >= best_remainder {
                best = i;
                best_remainder = remainder;
            }
            i += 1;
        }
        if best_remainder <= 0 {
            return Err(ContractError::InvalidAmount);
        }
        shares.set(
            best,
            add(shares.get(best).ok_or(ContractError::InvalidAmount)?, 1)?,
        );
        remainders.set(best, 0);
        leftover = sub(leftover, 1)?;
    }
    Ok(shares)
}

fn require_outcome(outcome: u32, outcome_count: u32) -> Result<(), ContractError> {
    if outcome >= outcome_count {
        return Err(ContractError::InvalidOutcome);
    }
    Ok(())
}

fn supply_at(market: &Market, outcome: u32) -> Result<i128, ContractError> {
    market
        .supplies
        .get(outcome)
        .ok_or(ContractError::InvalidOutcome)
}

fn set_supply(market: &mut Market, outcome: u32, amount: i128) -> Result<(), ContractError> {
    if outcome >= market.supplies.len() {
        return Err(ContractError::InvalidOutcome);
    }
    market.supplies.set(outcome, amount);
    Ok(())
}

fn require_not_paused(env: &Env) -> Result<(), ContractError> {
    if read_paused(env) {
        return Err(ContractError::Paused);
    }
    Ok(())
}

fn require_open(env: &Env, market: &Market) -> Result<(), ContractError> {
    if market.resolved {
        return Err(ContractError::MarketResolved);
    }
    if env.ledger().timestamp() >= market.close_at {
        return Err(ContractError::MarketClosed);
    }
    Ok(())
}

#[cfg(test)]
mod test;
