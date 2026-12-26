// SPDX-License-Identifier: MIT
#![no_std]

use stellar_axelar_gateway::executable::{AxelarExecutableInterface, CustomAxelarExecutable};
use stellar_axelar_std::soroban_sdk::token::TokenClient;
use stellar_axelar_std::{
    contract, contracterror, contractevent, contractimpl, contracttype, soroban_sdk, Address,
    AxelarExecutable, Bytes, BytesN, Env, String,
};

/// 1 USDC = 10^7 stroops; prices are in the same 7-decimal scale.
const PRICE_SCALE: i128 = 10_000_000;
/// Share scale: 1 share = 1 USDC at resolution. Amounts may be fractional,
/// down to one stroop of a share.
const SHARE: i128 = 10_000_000;
const OUTCOME_YES: u32 = 0;
const OUTCOME_NO: u32 = 1;
const VOID_OUTCOME: u32 = 255;
const SIDE_BUY: u32 = 0;
const SIDE_SELL: u32 = 1;

/// Wire-format version, must match `src/ResultPayload.sol::VERSION`.
const PAYLOAD_VERSION: u8 = 1;
/// Fixed payload length, must match `src/ResultPayload.sol::LENGTH`.
const PAYLOAD_LEN: u32 = 43;

/// A market must remain open at least this long after creation. This keeps
/// same-day and already-decided markets out of the venue.
const MIN_CLOSE_DELAY: u64 = 24 * 60 * 60;
/// Reject markets whose close time is more than a year away.
const MAX_CLOSE_DELAY: u64 = 365 * 24 * 60 * 60;
/// Refunds cannot start until this long after close, giving the keeper time to
/// deliver a result. Once this passes, resolution is no longer accepted.
const REFUND_GRACE: u64 = 7 * 24 * 60 * 60;

const INSTANCE_TTL_THRESHOLD: u32 = 30 * 17_280;
const INSTANCE_TTL_EXTEND_TO: u32 = 60 * 17_280;
const PERSISTENT_TTL_THRESHOLD: u32 = 30 * 17_280;
const PERSISTENT_TTL_EXTEND_TO: u32 = 60 * 17_280;

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Market {
    pub close_at: u64,
    /// First timestamp at which holders can take the 50% refund. Resolution is
    /// rejected from this timestamp onward.
    pub refund_after: u64,
    pub resolved: bool,
    pub winning_outcome: u32,
    pub yes_supply: i128,
    pub no_supply: i128,
    /// USDC backing complete sets. Before resolution this equals each supply.
    pub collateral: i128,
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
pub enum DataKey {
    Owner,
    Usdc,
    Resolver,
    Gateway,
    TrustedRelay(String),
    Paused,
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
}

#[contractevent]
pub struct MarketCreated {
    pub market_id: BytesN<32>,
    pub close_at: u64,
    pub refund_after: u64,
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
    pub yes_order_id: u64,
    pub no_order_id: u64,
    pub market_id: BytesN<32>,
    pub amount: i128,
}

#[contractevent]
pub struct CompleteSetMerged {
    pub yes_order_id: u64,
    pub no_order_id: u64,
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
pub struct TrustedRelaySet {
    pub chain: String,
    pub address: String,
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
        if decoded.outcome_count != 2 {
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
        store.set(&DataKey::NextOrderId, &0u64);
        touch_instance(env);
    }

    // ---------------------------------------------------------------------
    // Admin
    // ---------------------------------------------------------------------

    pub fn create_market(
        env: &Env,
        market_id: BytesN<32>,
        close_at: u64,
        refund_after: u64,
    ) -> Result<(), ContractError> {
        read_owner(env).require_auth();
        touch_instance(env);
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
        let earliest_refund = close_at
            .checked_add(REFUND_GRACE)
            .ok_or(ContractError::Overflow)?;
        if refund_after < earliest_refund {
            return Err(ContractError::InvalidClose);
        }
        if read_market(env, &market_id).is_some() {
            return Err(ContractError::MarketExists);
        }
        let market = Market {
            close_at,
            refund_after,
            resolved: false,
            winning_outcome: VOID_OUTCOME,
            yes_supply: 0,
            no_supply: 0,
            collateral: 0,
        };
        write_market(env, &market_id, &market);
        MarketCreated {
            market_id,
            close_at,
            refund_after,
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

    pub fn set_resolver(env: &Env, resolver: Address) -> Result<(), ContractError> {
        read_owner(env).require_auth();
        touch_instance(env);
        env.storage().instance().set(&DataKey::Resolver, &resolver);
        ResolverSet { resolver }.publish(env);
        Ok(())
    }

    pub fn set_trusted_relay(
        env: &Env,
        chain: String,
        address: String,
    ) -> Result<(), ContractError> {
        read_owner(env).require_auth();
        touch_instance(env);
        env.storage()
            .instance()
            .set(&DataKey::TrustedRelay(chain.clone()), &address.clone());
        TrustedRelaySet { chain, address }.publish(env);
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
        market.yes_supply = add(market.yes_supply, amount)?;
        market.no_supply = add(market.no_supply, amount)?;
        write_market(env, &market_id, &market);
        credit(env, &market_id, OUTCOME_YES, &owner, amount)?;
        credit(env, &market_id, OUTCOME_NO, &owner, amount)?;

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
        if read_balance(env, &market_id, OUTCOME_YES, &owner) < amount
            || read_balance(env, &market_id, OUTCOME_NO, &owner) < amount
        {
            return Err(ContractError::InsufficientBalance);
        }

        debit(env, &market_id, OUTCOME_YES, &owner, amount)?;
        debit(env, &market_id, OUTCOME_NO, &owner, amount)?;
        market.yes_supply = sub(market.yes_supply, amount)?;
        market.no_supply = sub(market.no_supply, amount)?;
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
        require_outcome(outcome)?;
        if amount <= 0 {
            return Err(ContractError::InvalidAmount);
        }
        if from == to {
            return Err(ContractError::InvalidAmount);
        }
        let market = read_market(env, &market_id).ok_or(ContractError::MarketNotFound)?;
        require_open(env, &market)?;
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
        require_outcome(outcome)?;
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

    /// Two buyers of opposite outcomes mint a complete set. Their prices must
    /// sum to exactly 1 USDC.
    pub fn match_buy_orders(
        env: &Env,
        yes_order_id: u64,
        no_order_id: u64,
        amount: i128,
    ) -> Result<(), ContractError> {
        touch_instance(env);
        require_not_paused(env)?;
        if yes_order_id == no_order_id {
            return Err(ContractError::SameOrder);
        }
        let mut yes = read_order(env, yes_order_id).ok_or(ContractError::OrderNotFound)?;
        let mut no = read_order(env, no_order_id).ok_or(ContractError::OrderNotFound)?;
        if !yes.active || !no.active {
            return Err(ContractError::OrderInactive);
        }
        if yes.side != SIDE_BUY || no.side != SIDE_BUY {
            return Err(ContractError::IncompatibleOrders);
        }
        if yes.market_id != no.market_id || yes.outcome != OUTCOME_YES || no.outcome != OUTCOME_NO {
            return Err(ContractError::IncompatibleOrders);
        }
        if yes.owner == no.owner {
            return Err(ContractError::SelfTrade);
        }
        if amount <= 0 {
            return Err(ContractError::InvalidAmount);
        }
        if amount > yes.remaining || amount > no.remaining {
            return Err(ContractError::Overfill);
        }
        if add(yes.price, no.price)? != PRICE_SCALE {
            return Err(ContractError::PriceMismatch);
        }
        let mut market = read_market(env, &yes.market_id).ok_or(ContractError::MarketNotFound)?;
        require_open(env, &market)?;

        let escrow_yes = mul_div(yes.price, amount, SHARE)?;
        if escrow_yes <= 0 {
            return Err(ContractError::InvalidAmount);
        }
        let escrow_no = sub(amount, escrow_yes)?;
        if escrow_yes > yes.escrow || escrow_no > no.escrow {
            return Err(ContractError::Overfill);
        }

        yes.escrow = sub(yes.escrow, escrow_yes)?;
        no.escrow = sub(no.escrow, escrow_no)?;
        yes.remaining = sub(yes.remaining, amount)?;
        no.remaining = sub(no.remaining, amount)?;

        market.collateral = add(market.collateral, amount)?;
        market.yes_supply = add(market.yes_supply, amount)?;
        market.no_supply = add(market.no_supply, amount)?;
        write_market(env, &yes.market_id, &market);
        credit(env, &yes.market_id, OUTCOME_YES, &yes.owner, amount)?;
        credit(env, &yes.market_id, OUTCOME_NO, &no.owner, amount)?;

        let token = usdc(env);
        if yes.remaining == 0 {
            if yes.escrow > 0 {
                token.transfer(&env.current_contract_address(), &yes.owner, &yes.escrow);
                yes.escrow = 0;
            }
            yes.active = false;
        }
        if no.remaining == 0 {
            if no.escrow > 0 {
                token.transfer(&env.current_contract_address(), &no.owner, &no.escrow);
                no.escrow = 0;
            }
            no.active = false;
        }
        write_order(env, yes_order_id, &yes);
        write_order(env, no_order_id, &no);
        CompleteSetMinted {
            yes_order_id,
            no_order_id,
            market_id: yes.market_id,
            amount,
        }
        .publish(env);
        Ok(())
    }

    /// Two sellers of opposite outcomes merge a complete set. Their prices must
    /// sum to exactly 1 USDC.
    pub fn match_sell_orders(
        env: &Env,
        yes_order_id: u64,
        no_order_id: u64,
        amount: i128,
    ) -> Result<(), ContractError> {
        touch_instance(env);
        require_not_paused(env)?;
        if yes_order_id == no_order_id {
            return Err(ContractError::SameOrder);
        }
        let mut yes = read_order(env, yes_order_id).ok_or(ContractError::OrderNotFound)?;
        let mut no = read_order(env, no_order_id).ok_or(ContractError::OrderNotFound)?;
        if !yes.active || !no.active {
            return Err(ContractError::OrderInactive);
        }
        if yes.side != SIDE_SELL || no.side != SIDE_SELL {
            return Err(ContractError::IncompatibleOrders);
        }
        if yes.market_id != no.market_id || yes.outcome != OUTCOME_YES || no.outcome != OUTCOME_NO {
            return Err(ContractError::IncompatibleOrders);
        }
        if yes.owner == no.owner {
            return Err(ContractError::SelfTrade);
        }
        if amount <= 0 {
            return Err(ContractError::InvalidAmount);
        }
        if amount > yes.remaining || amount > no.remaining {
            return Err(ContractError::Overfill);
        }
        if add(yes.price, no.price)? != PRICE_SCALE {
            return Err(ContractError::PriceMismatch);
        }
        let mut market = read_market(env, &yes.market_id).ok_or(ContractError::MarketNotFound)?;
        require_open(env, &market)?;

        let pay_yes = mul_div(yes.price, amount, SHARE)?;
        if pay_yes <= 0 {
            return Err(ContractError::InvalidAmount);
        }
        let pay_no = sub(amount, pay_yes)?;

        debit(
            env,
            &yes.market_id,
            OUTCOME_YES,
            &env.current_contract_address(),
            amount,
        )?;
        debit(
            env,
            &yes.market_id,
            OUTCOME_NO,
            &env.current_contract_address(),
            amount,
        )?;
        market.yes_supply = sub(market.yes_supply, amount)?;
        market.no_supply = sub(market.no_supply, amount)?;
        market.collateral = sub(market.collateral, amount)?;
        write_market(env, &yes.market_id, &market);

        let token = usdc(env);
        if pay_yes > 0 {
            token.transfer(&env.current_contract_address(), &yes.owner, &pay_yes);
        }
        if pay_no > 0 {
            token.transfer(&env.current_contract_address(), &no.owner, &pay_no);
        }

        yes.escrow = sub(yes.escrow, amount)?;
        yes.remaining = sub(yes.remaining, amount)?;
        no.escrow = sub(no.escrow, amount)?;
        no.remaining = sub(no.remaining, amount)?;
        if yes.remaining == 0 {
            yes.escrow = 0;
            yes.active = false;
        }
        if no.remaining == 0 {
            no.escrow = 0;
            no.active = false;
        }
        write_order(env, yes_order_id, &yes);
        write_order(env, no_order_id, &no);
        CompleteSetMerged {
            yes_order_id,
            no_order_id,
            market_id: yes.market_id,
            amount,
        }
        .publish(env);
        Ok(())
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
        let mut market = read_market(env, &market_id).ok_or(ContractError::MarketNotFound)?;
        if !market.resolved {
            return Err(ContractError::MarketNotResolved);
        }
        let yes = read_balance(env, &market_id, OUTCOME_YES, &owner);
        let no = read_balance(env, &market_id, OUTCOME_NO, &owner);
        if yes == 0 && no == 0 {
            return Err(ContractError::NothingToRedeem);
        }

        let payout = if market.winning_outcome == VOID_OUTCOME {
            add(yes, no)? / 2
        } else if market.winning_outcome == OUTCOME_YES {
            yes
        } else {
            no
        };

        write_balance(env, &market_id, OUTCOME_YES, &owner, 0)?;
        write_balance(env, &market_id, OUTCOME_NO, &owner, 0)?;
        market.yes_supply = sub(market.yes_supply, yes)?;
        market.no_supply = sub(market.no_supply, no)?;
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

    /// Refund every free YES/NO share at 50% after the resolution deadline.
    /// Sell orders must be cancelled first so their escrowed shares return to
    /// the owner. Buy escrow is refunded by cancelling the order.
    pub fn refund(env: &Env, owner: Address, market_id: BytesN<32>) -> Result<i128, ContractError> {
        owner.require_auth();
        touch_instance(env);
        let mut market = read_market(env, &market_id).ok_or(ContractError::MarketNotFound)?;
        if market.resolved {
            return Err(ContractError::MarketResolved);
        }
        if env.ledger().timestamp() < market.refund_after {
            return Err(ContractError::RefundNotOpen);
        }

        let yes = read_balance(env, &market_id, OUTCOME_YES, &owner);
        let no = read_balance(env, &market_id, OUTCOME_NO, &owner);
        if yes == 0 && no == 0 {
            return Err(ContractError::NothingToRefund);
        }

        let payout = add(yes, no)? / 2;
        write_balance(env, &market_id, OUTCOME_YES, &owner, 0)?;
        write_balance(env, &market_id, OUTCOME_NO, &owner, 0)?;
        market.yes_supply = sub(market.yes_supply, yes)?;
        market.no_supply = sub(market.no_supply, no)?;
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
        read_next_order_id(env)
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
    if outcome != OUTCOME_YES && outcome != OUTCOME_NO && outcome != VOID_OUTCOME {
        return Err(ContractError::InvalidOutcome);
    }
    let mut market = read_market(env, &market_id).ok_or(ContractError::MarketNotFound)?;
    if market.resolved {
        return Err(ContractError::MarketResolved);
    }
    if env.ledger().timestamp() < market.close_at {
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

fn read_next_order_id(env: &Env) -> u64 {
    env.storage()
        .instance()
        .get(&DataKey::NextOrderId)
        .unwrap_or(0)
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

fn require_outcome(outcome: u32) -> Result<(), ContractError> {
    if outcome != OUTCOME_YES && outcome != OUTCOME_NO {
        return Err(ContractError::InvalidOutcome);
    }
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
