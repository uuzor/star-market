#![no_std]

use stellar_axelar_gateway::executable::{AxelarExecutableInterface, CustomAxelarExecutable};
use stellar_axelar_std::soroban_sdk::token::TokenClient;
use stellar_axelar_std::ttl::extend_persistent_ttl;
use stellar_axelar_std::{
    contract, contracterror, contractevent, contractimpl, contracttype, soroban_sdk, Address,
    AxelarExecutable, Bytes, BytesN, Env, String,
};

/// Wire-format version, must match `src/ResultPayload.sol::VERSION`.
const PAYLOAD_VERSION: u8 = 1;
/// Fixed payload length in bytes, must match `src/ResultPayload.sol::LENGTH`.
const PAYLOAD_LEN: u32 = 43;
/// Winning-outcome sentinel meaning "no side won; refund stakes".
const VOID_OUTCOME: u8 = 0xFF;
/// Hard cap on the creator fee (5%).
const MAX_FEE_BPS: u32 = 500;
const BPS_DENOMINATOR: i128 = 10_000;
/// Upper bound on the trusted-relay timelock (30 days) to catch typos.
const MAX_TIMELOCK: u64 = 30 * 24 * 60 * 60;
/// Betting must stop at least this long before the curator-set Polymarket end,
/// so a result that becomes knowable cannot be traded against.
/// A market must end at least this far ahead when created, so we never pull
/// a short-ending Polymarket market into a pool.
const MIN_LEAD_TIME: u64 = 72 * 60 * 60; // 72h
/// Stakers must get at least this long to enter before betting closes.
const MIN_BETTING_WINDOW: u64 = 24 * 60 * 60; // 24h
const MIN_CLOSE_MARGIN: u64 = 24 * 60 * 60; // 24h
/// Refunds open only this long after the market end, so a side that already
/// knows it lost cannot refund at par.
const REFUND_GRACE: u64 = 3 * 24 * 60 * 60; // 72h
/// Longest a market may run. Keeps the persistent entry comfortably inside its
/// TTL so a result cannot arrive after the Market entry has archived.
const MAX_MARKET_HORIZON: u64 = 30 * 24 * 60 * 60; // 30 days
/// Instance storage holds owner/config/trust; bump it with every state change.
const INSTANCE_TTL_THRESHOLD: u32 = 30 * 17_280; // ~30 days (matches Axelar)
const INSTANCE_TTL_EXTEND_TO: u32 = 60 * 17_280; // ~60 days (matches Axelar)

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum ContractError {
    /// Required by the Axelar executable derive.
    NotApproved = 1,
    NotOwner = 2,
    UntrustedSender = 3,
    MarketExists = 4,
    MarketNotFound = 5,
    InvalidSchedule = 6,
    FeeTooHigh = 7,
    BettingClosed = 8,
    InvalidOutcome = 9,
    ZeroAmount = 10,
    AlreadyResolved = 11,
    NotResolved = 12,
    NothingToClaim = 13,
    AlreadyClaimed = 14,
    NotRefundable = 15,
    InvalidPayload = 16,
    UnsupportedOutcomeCount = 17,
    Overflow = 18,
    /// Required by the stellar-axelar contractimpl migration guard.
    MigrationInProgress = 19,
    MarketEndNotSet = 20,
    CloseAfterMarketEnd = 21,
    StakingPaused = 22,
    TimelockNotElapsed = 23,
    NoPendingChange = 24,
    InvalidTimelock = 25,
    PoolExists = 26,
    PoolNotFound = 27,
    CloseMarginTooSmall = 28,
    RefundGraceTooSmall = 29,
    MarketHorizonTooLong = 30,
    NoPendingOwner = 31,
    InvalidCap = 32,
    CapExceeded = 33,
    MarketEndsTooSoon = 34,
    BettingWindowTooShort = 35,
}

#[contracttype]
#[derive(Clone)]
pub struct Market {
    pub creator: Address,
    pub close_at: u64,
    /// Polymarket end time, set by the curator; `close_at` may not exceed it.
    pub end_time: u64,
    pub refund_after: u64,
    pub creator_fee_bps: u32,
    pub resolved: bool,
    pub winning_outcome: u32,
    pub total_staked: i128,
    pub staked_0: i128,
    pub staked_1: i128,
}

/// A creator-hosted pool: friends stake into one shared pot for a market and
/// winners split it; the pool creator takes `fee_bps` of the winning pot.
#[contracttype]
#[derive(Clone)]
pub struct Pool {
    pub creator: Address,
    pub market_id: BytesN<32>,
    pub fee_bps: u32,
    pub total: i128,
    pub staked_0: i128,
    pub staked_1: i128,
}

#[contracttype]
#[derive(Clone)]
pub struct PendingRelayChange {
    pub sender: String,
    pub eta: u64,
}

#[contracttype]
enum DataKey {
    Owner,
    Gateway,
    GasService,
    Usdc,
    TimelockDelay,
    Paused,
    TrustedRelay(String),
    PendingRelay(String),
    MarketEnd(BytesN<32>),
    Market(BytesN<32>),
    Stake(BytesN<32>, Address, u32),
    Claimed(BytesN<32>, Address),
    Pool(BytesN<32>),
    PoolStake(BytesN<32>, Address, u32),
    PoolClaimed(BytesN<32>, Address),
    PendingOwner,
    MaxMarketStake,
    MaxPoolStake,
}

#[contractevent]
pub struct ResultApplied {
    #[topic]
    pub market_id: BytesN<32>,
    pub winning_outcome: u32,
    pub resolved_at: u64,
    pub source_chain: String,
}

#[contractevent]
pub struct TrustedRelayProposed {
    #[topic]
    pub chain: String,
    pub sender: String,
    pub eta: u64,
}

#[contractevent]
pub struct TrustedRelayApplied {
    #[topic]
    pub chain: String,
    pub sender: String,
}

#[contractevent]
pub struct TrustedRelayCancelled {
    #[topic]
    pub chain: String,
}

#[contractevent]
pub struct StakingPaused {
    pub by: Address,
}

#[contractevent]
pub struct StakingUnpaused {
    pub by: Address,
}

#[contractevent]
pub struct MarketCreated {
    #[topic]
    pub market_id: BytesN<32>,
    pub close_at: u64,
    pub end_time: u64,
    pub refund_after: u64,
    pub creator_fee_bps: u32,
}

#[contractevent]
pub struct Staked {
    #[topic]
    pub market_id: BytesN<32>,
    #[topic]
    pub staker: Address,
    pub outcome: u32,
    pub amount: i128,
}

#[contractevent]
pub struct Claimed {
    #[topic]
    pub market_id: BytesN<32>,
    #[topic]
    pub staker: Address,
    pub payout: i128,
    pub fee: i128,
}

#[contractevent]
pub struct Refunded {
    #[topic]
    pub market_id: BytesN<32>,
    #[topic]
    pub staker: Address,
    pub amount: i128,
}

#[contractevent]
pub struct PoolCreated {
    #[topic]
    pub pool_id: BytesN<32>,
    pub market_id: BytesN<32>,
    pub fee_bps: u32,
}

#[contractevent]
pub struct PoolJoined {
    #[topic]
    pub pool_id: BytesN<32>,
    #[topic]
    pub staker: Address,
    pub outcome: u32,
    pub amount: i128,
}

#[contractevent]
pub struct PoolClaimed {
    #[topic]
    pub pool_id: BytesN<32>,
    #[topic]
    pub staker: Address,
    pub payout: i128,
    pub fee: i128,
}

#[contractevent]
pub struct PoolRefunded {
    #[topic]
    pub pool_id: BytesN<32>,
    #[topic]
    pub staker: Address,
    pub amount: i128,
}

#[contractevent]
pub struct BettingClosedEarly {
    #[topic]
    pub market_id: BytesN<32>,
    pub closed_at: u64,
    pub by: Address,
}

#[contractevent]
pub struct OwnerProposed {
    pub owner: Address,
    pub new_owner: Address,
}

#[contractevent]
pub struct OwnerChanged {
    pub previous_owner: Address,
    pub new_owner: Address,
}

#[contractevent]
pub struct CapsSet {
    pub max_market_stake: i128,
    pub max_pool_stake: i128,
}

struct Decoded {
    market_id: BytesN<32>,
    outcome_count: u8,
    winning_outcome: u8,
    resolved_at: u64,
}

#[contract]
#[derive(AxelarExecutable)]
pub struct MarketSettlement;

impl CustomAxelarExecutable for MarketSettlement {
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
        // The gateway proves the message came through Axelar, but not who sent it.
        // Require a configured trusted relay per source chain.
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
        if decoded.winning_outcome != 0
            && decoded.winning_outcome != 1
            && decoded.winning_outcome != VOID_OUTCOME
        {
            return Err(ContractError::InvalidOutcome);
        }

        let mut market =
            read_market(env, &decoded.market_id).ok_or(ContractError::MarketNotFound)?;
        if market.resolved {
            return Err(ContractError::AlreadyResolved);
        }

        market.resolved = true;
        market.winning_outcome = decoded.winning_outcome as u32;
        write_market(env, &decoded.market_id, &market);

        ResultApplied {
            market_id: decoded.market_id,
            winning_outcome: decoded.winning_outcome as u32,
            resolved_at: decoded.resolved_at,
            source_chain,
        }
        .publish(env);

        Ok(())
    }
}

#[contractimpl]
impl MarketSettlement {
    pub fn __constructor(
        env: &Env,
        owner: Address,
        gateway: Address,
        gas_service: Address,
        usdc: Address,
        timelock_delay: u64,
    ) {
        assert!(timelock_delay <= MAX_TIMELOCK, "timelock too long");
        let store = env.storage().instance();
        store.set(&DataKey::Owner, &owner);
        store.set(&DataKey::Gateway, &gateway);
        store.set(&DataKey::GasService, &gas_service);
        store.set(&DataKey::Usdc, &usdc);
        store.set(&DataKey::TimelockDelay, &timelock_delay);
        store.set(&DataKey::Paused, &false);
        touch_instance(env);
    }

    pub fn owner(env: &Env) -> Address {
        read_owner(env)
    }

    pub fn usdc(env: &Env) -> Address {
        read_usdc(env)
    }

    pub fn timelock_delay(env: &Env) -> u64 {
        timelock_delay(env)
    }

    pub fn is_paused(env: &Env) -> bool {
        is_paused(env)
    }

    pub fn trusted_relay(env: &Env, chain: String) -> Option<String> {
        env.storage().instance().get(&DataKey::TrustedRelay(chain))
    }

    pub fn pending_trusted_relay(env: &Env, chain: String) -> Option<PendingRelayChange> {
        read_pending(env, &chain)
    }

    pub fn market_end(env: &Env, market_id: BytesN<32>) -> Option<u64> {
        env.storage()
            .persistent()
            .get(&DataKey::MarketEnd(market_id))
    }

    /// Curator sets the Polymarket end time for a market before creation. This is
    /// the upper bound for `close_at`, so creators cannot extend betting past the
    /// point where the outcome can be known.
    pub fn set_market_end(
        env: &Env,
        market_id: BytesN<32>,
        end_time: u64,
    ) -> Result<(), ContractError> {
        read_owner(env).require_auth();
        touch_instance(env);
        let now = env.ledger().timestamp();
        if end_time <= now {
            return Err(ContractError::InvalidSchedule);
        }
        if end_time
            < now
                .checked_add(MIN_LEAD_TIME)
                .ok_or(ContractError::InvalidSchedule)?
        {
            return Err(ContractError::MarketEndsTooSoon);
        }
        if end_time
            > now
                .checked_add(MAX_MARKET_HORIZON)
                .ok_or(ContractError::InvalidSchedule)?
        {
            return Err(ContractError::MarketHorizonTooLong);
        }
        if read_market(env, &market_id).is_some() {
            return Err(ContractError::MarketExists);
        }
        let key = DataKey::MarketEnd(market_id);
        env.storage().persistent().set(&key, &end_time);
        extend_persistent_ttl(env, &key);
        Ok(())
    }

    pub fn pause_staking(env: &Env) -> Result<(), ContractError> {
        let by = read_owner(env);
        by.require_auth();
        touch_instance(env);
        env.storage().instance().set(&DataKey::Paused, &true);
        StakingPaused { by }.publish(env);
        Ok(())
    }

    pub fn unpause_staking(env: &Env) -> Result<(), ContractError> {
        let by = read_owner(env);
        by.require_auth();
        touch_instance(env);
        env.storage().instance().set(&DataKey::Paused, &false);
        StakingUnpaused { by }.publish(env);
        Ok(())
    }

    /// Start a timelocked change of the trusted relay for `chain`.
    pub fn propose_trusted_relay(
        env: &Env,
        chain: String,
        sender: String,
    ) -> Result<(), ContractError> {
        read_owner(env).require_auth();
        touch_instance(env);
        let eta = env.ledger().timestamp() + timelock_delay(env);
        let pending = PendingRelayChange {
            sender: sender.clone(),
            eta,
        };
        let key = DataKey::PendingRelay(chain.clone());
        env.storage().persistent().set(&key, &pending);
        extend_persistent_ttl(env, &key);
        TrustedRelayProposed { chain, sender, eta }.publish(env);
        Ok(())
    }

    /// Apply a pending trusted-relay change once the timelock has elapsed.
    pub fn execute_trusted_relay_change(env: &Env, chain: String) -> Result<(), ContractError> {
        touch_instance(env);
        let pending = read_pending(env, &chain).ok_or(ContractError::NoPendingChange)?;
        if env.ledger().timestamp() < pending.eta {
            return Err(ContractError::TimelockNotElapsed);
        }
        env.storage()
            .instance()
            .set(&DataKey::TrustedRelay(chain.clone()), &pending.sender);
        env.storage()
            .persistent()
            .remove(&DataKey::PendingRelay(chain.clone()));
        TrustedRelayApplied {
            chain,
            sender: pending.sender,
        }
        .publish(env);
        Ok(())
    }

    pub fn cancel_trusted_relay_change(env: &Env, chain: String) -> Result<(), ContractError> {
        read_owner(env).require_auth();
        touch_instance(env);
        if read_pending(env, &chain).is_none() {
            return Err(ContractError::NoPendingChange);
        }
        env.storage()
            .persistent()
            .remove(&DataKey::PendingRelay(chain.clone()));
        TrustedRelayCancelled { chain }.publish(env);
        Ok(())
    }

    /// Create a market keyed by the Polymarket conditionId. `close_at` is capped
    /// at the curator-set Polymarket end time.
    pub fn create_market(
        env: &Env,
        creator: Address,
        market_id: BytesN<32>,
        close_at: u64,
        refund_after: u64,
        creator_fee_bps: u32,
    ) -> Result<(), ContractError> {
        creator.require_auth();
        touch_instance(env);
        if creator_fee_bps > MAX_FEE_BPS {
            return Err(ContractError::FeeTooHigh);
        }
        let end_time = env
            .storage()
            .persistent()
            .get(&DataKey::MarketEnd(market_id.clone()))
            .ok_or(ContractError::MarketEndNotSet)?;
        let now = env.ledger().timestamp();
        if close_at <= now || refund_after <= close_at {
            return Err(ContractError::InvalidSchedule);
        }
        if end_time
            < now
                .checked_add(MIN_LEAD_TIME)
                .ok_or(ContractError::InvalidSchedule)?
        {
            return Err(ContractError::MarketEndsTooSoon);
        }
        if close_at
            < now
                .checked_add(MIN_BETTING_WINDOW)
                .ok_or(ContractError::InvalidSchedule)?
        {
            return Err(ContractError::BettingWindowTooShort);
        }
        // Stop betting well before the market ends.
        if close_at
            .checked_add(MIN_CLOSE_MARGIN)
            .ok_or(ContractError::InvalidSchedule)?
            > end_time
        {
            return Err(ContractError::CloseMarginTooSmall);
        }
        if end_time
            > now
                .checked_add(MAX_MARKET_HORIZON)
                .ok_or(ContractError::InvalidSchedule)?
        {
            return Err(ContractError::MarketHorizonTooLong);
        }
        // Refunds only after a grace period past the end.
        if refund_after
            < end_time
                .checked_add(REFUND_GRACE)
                .ok_or(ContractError::InvalidSchedule)?
        {
            return Err(ContractError::RefundGraceTooSmall);
        }
        if read_market(env, &market_id).is_some() {
            return Err(ContractError::MarketExists);
        }

        let market = Market {
            creator,
            close_at,
            end_time,
            refund_after,
            creator_fee_bps,
            resolved: false,
            winning_outcome: 0,
            total_staked: 0,
            staked_0: 0,
            staked_1: 0,
        };
        write_market(env, &market_id, &market);

        MarketCreated {
            market_id,
            close_at,
            end_time,
            refund_after,
            creator_fee_bps,
        }
        .publish(env);
        Ok(())
    }

    /// Stake USDC on an outcome (0 or 1) before `close_at`.
    pub fn stake(
        env: &Env,
        staker: Address,
        market_id: BytesN<32>,
        outcome: u32,
        amount: i128,
    ) -> Result<(), ContractError> {
        staker.require_auth();
        touch_instance(env);
        if is_paused(env) {
            return Err(ContractError::StakingPaused);
        }
        if amount <= 0 {
            return Err(ContractError::ZeroAmount);
        }
        if outcome > 1 {
            return Err(ContractError::InvalidOutcome);
        }
        let mut market = read_market(env, &market_id).ok_or(ContractError::MarketNotFound)?;
        if market.resolved {
            return Err(ContractError::AlreadyResolved);
        }
        if env.ledger().timestamp() >= market.close_at {
            return Err(ContractError::BettingClosed);
        }
        let cap = read_max_market_stake(env);
        if cap > 0
            && market
                .total_staked
                .checked_add(amount)
                .ok_or(ContractError::Overflow)?
                > cap
        {
            return Err(ContractError::CapExceeded);
        }

        let usdc = read_usdc(env);
        TokenClient::new(env, &usdc).transfer(&staker, &env.current_contract_address(), &amount);

        let previous = read_stake(env, &market_id, &staker, outcome);
        write_stake(env, &market_id, &staker, outcome, previous + amount);
        if outcome == 0 {
            market.staked_0 += amount;
        } else {
            market.staked_1 += amount;
        }
        market.total_staked += amount;
        write_market(env, &market_id, &market);

        Staked {
            market_id,
            staker,
            outcome,
            amount,
        }
        .publish(env);
        Ok(())
    }

    /// Pay the caller's winnings, or refund the stake if the market is void.
    pub fn claim(env: &Env, staker: Address, market_id: BytesN<32>) -> Result<i128, ContractError> {
        staker.require_auth();
        touch_instance(env);
        let market = read_market(env, &market_id).ok_or(ContractError::MarketNotFound)?;
        if !market.resolved {
            return Err(ContractError::NotResolved);
        }

        let claimed_key = DataKey::Claimed(market_id.clone(), staker.clone());
        if env
            .storage()
            .persistent()
            .get(&claimed_key)
            .unwrap_or(false)
        {
            return Err(ContractError::AlreadyClaimed);
        }

        let stake_0 = read_stake(env, &market_id, &staker, 0);
        let stake_1 = read_stake(env, &market_id, &staker, 1);
        if stake_0 + stake_1 <= 0 {
            return Err(ContractError::NothingToClaim);
        }

        let winning_total = if market.winning_outcome == 0 {
            market.staked_0
        } else {
            market.staked_1
        };
        // A void market, or a winning side nobody backed, refunds every staker.
        let void = market.winning_outcome == VOID_OUTCOME as u32 || winning_total == 0;

        let (payout, fee) = if void {
            (stake_0 + stake_1, 0i128)
        } else {
            let winning_stake = if market.winning_outcome == 0 {
                stake_0
            } else {
                stake_1
            };
            if winning_stake == 0 {
                (0i128, 0i128)
            } else {
                let gross = winning_stake
                    .checked_mul(market.total_staked)
                    .ok_or(ContractError::Overflow)?
                    / winning_total;
                let fee = gross
                    .checked_mul(market.creator_fee_bps as i128)
                    .ok_or(ContractError::Overflow)?
                    / BPS_DENOMINATOR;
                (gross - fee, fee)
            }
        };

        env.storage().persistent().set(&claimed_key, &true);
        extend_persistent_ttl(env, &claimed_key);

        let token = TokenClient::new(env, &read_usdc(env));
        let this = env.current_contract_address();
        if payout > 0 {
            token.transfer(&this, &staker, &payout);
        }
        if fee > 0 {
            token.transfer(&this, &market.creator, &fee);
        }

        Claimed {
            market_id,
            staker,
            payout,
            fee,
        }
        .publish(env);
        Ok(payout)
    }

    /// Reclaim the caller's stake if no result arrived by `refund_after`.
    pub fn refund(
        env: &Env,
        staker: Address,
        market_id: BytesN<32>,
    ) -> Result<i128, ContractError> {
        staker.require_auth();
        touch_instance(env);
        let mut market = read_market(env, &market_id).ok_or(ContractError::MarketNotFound)?;
        if market.resolved {
            return Err(ContractError::NotRefundable);
        }
        if env.ledger().timestamp() < market.refund_after {
            return Err(ContractError::NotRefundable);
        }

        let claimed_key = DataKey::Claimed(market_id.clone(), staker.clone());
        if env
            .storage()
            .persistent()
            .get(&claimed_key)
            .unwrap_or(false)
        {
            return Err(ContractError::AlreadyClaimed);
        }

        let stake_0 = read_stake(env, &market_id, &staker, 0);
        let stake_1 = read_stake(env, &market_id, &staker, 1);
        let payout = stake_0 + stake_1;
        if payout <= 0 {
            return Err(ContractError::NothingToClaim);
        }

        // Withdraw from the pool so a late-arriving result cannot over-count
        // refunded stakes (which would underfund the remaining winners).
        market.staked_0 -= stake_0;
        market.staked_1 -= stake_1;
        market.total_staked -= payout;
        write_market(env, &market_id, &market);

        env.storage().persistent().set(&claimed_key, &true);
        extend_persistent_ttl(env, &claimed_key);

        TokenClient::new(env, &read_usdc(env)).transfer(
            &env.current_contract_address(),
            &staker,
            &payout,
        );

        Refunded {
            market_id,
            staker,
            amount: payout,
        }
        .publish(env);
        Ok(payout)
    }

    /// Creator or owner can stop betting early (e.g. news breaks). Only moves
    /// the deadline earlier; it never reopens or extends betting.
    pub fn close_betting_early(
        env: &Env,
        caller: Address,
        market_id: BytesN<32>,
    ) -> Result<(), ContractError> {
        caller.require_auth();
        touch_instance(env);
        let mut market = read_market(env, &market_id).ok_or(ContractError::MarketNotFound)?;
        if market.resolved {
            return Err(ContractError::AlreadyResolved);
        }
        if caller != read_owner(env) && caller != market.creator {
            return Err(ContractError::NotOwner);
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

    /// Permissionless TTL refresh so long-running markets cannot archive before
    /// their result arrives.
    pub fn bump_market(env: &Env, market_id: BytesN<32>) -> Result<(), ContractError> {
        touch_instance(env);
        let key = DataKey::Market(market_id.clone());
        let exists: Option<Market> = env.storage().persistent().get(&key);
        if exists.is_none() {
            return Err(ContractError::MarketNotFound);
        }
        extend_persistent_ttl(env, &key);
        let end_key = DataKey::MarketEnd(market_id);
        if env.storage().persistent().has(&end_key) {
            extend_persistent_ttl(env, &end_key);
        }
        Ok(())
    }

    // -----------------------------------------------------------------
    // Ownership and risk limits
    // -----------------------------------------------------------------

    /// Two-step owner rotation: the new owner must accept, so a typo cannot
    /// hand control to an address nobody controls.
    pub fn propose_owner(env: &Env, new_owner: Address) -> Result<(), ContractError> {
        read_owner(env).require_auth();
        touch_instance(env);
        env.storage()
            .instance()
            .set(&DataKey::PendingOwner, &new_owner);
        OwnerProposed {
            owner: read_owner(env),
            new_owner,
        }
        .publish(env);
        Ok(())
    }

    pub fn accept_owner(env: &Env) -> Result<(), ContractError> {
        let pending = read_pending_owner(env).ok_or(ContractError::NoPendingOwner)?;
        pending.require_auth();
        touch_instance(env);
        let previous = read_owner(env);
        env.storage().instance().set(&DataKey::Owner, &pending);
        env.storage().instance().remove(&DataKey::PendingOwner);
        OwnerChanged {
            previous_owner: previous,
            new_owner: pending,
        }
        .publish(env);
        Ok(())
    }

    pub fn cancel_owner_proposal(env: &Env) -> Result<(), ContractError> {
        read_owner(env).require_auth();
        touch_instance(env);
        env.storage().instance().remove(&DataKey::PendingOwner);
        Ok(())
    }

    pub fn pending_owner(env: &Env) -> Option<Address> {
        read_pending_owner(env)
    }

    /// Cap total stake per market and per pool (0 = unlimited).
    pub fn set_caps(
        env: &Env,
        max_market_stake: i128,
        max_pool_stake: i128,
    ) -> Result<(), ContractError> {
        read_owner(env).require_auth();
        touch_instance(env);
        if max_market_stake < 0 || max_pool_stake < 0 {
            return Err(ContractError::InvalidCap);
        }
        env.storage()
            .instance()
            .set(&DataKey::MaxMarketStake, &max_market_stake);
        env.storage()
            .instance()
            .set(&DataKey::MaxPoolStake, &max_pool_stake);
        CapsSet {
            max_market_stake,
            max_pool_stake,
        }
        .publish(env);
        Ok(())
    }

    pub fn caps(env: &Env) -> (i128, i128) {
        (read_max_market_stake(env), read_max_pool_stake(env))
    }

    // -----------------------------------------------------------------
    // Creator-hosted pools
    // -----------------------------------------------------------------

    /// Creator opens a named pool (`pool_id` is the shareable link id) for an
    /// existing market. No LP or order book: friends simply stake USDC.
    pub fn create_pool(
        env: &Env,
        creator: Address,
        pool_id: BytesN<32>,
        market_id: BytesN<32>,
        fee_bps: u32,
    ) -> Result<(), ContractError> {
        creator.require_auth();
        touch_instance(env);
        if fee_bps > MAX_FEE_BPS {
            return Err(ContractError::FeeTooHigh);
        }
        let market = read_market(env, &market_id).ok_or(ContractError::MarketNotFound)?;
        if market.resolved {
            return Err(ContractError::AlreadyResolved);
        }
        if read_pool(env, &pool_id).is_some() {
            return Err(ContractError::PoolExists);
        }
        let pool = Pool {
            creator,
            market_id: market_id.clone(),
            fee_bps,
            total: 0,
            staked_0: 0,
            staked_1: 0,
        };
        write_pool(env, &pool_id, &pool);
        PoolCreated {
            pool_id,
            market_id,
            fee_bps,
        }
        .publish(env);
        Ok(())
    }

    pub fn join_pool(
        env: &Env,
        staker: Address,
        pool_id: BytesN<32>,
        outcome: u32,
        amount: i128,
    ) -> Result<(), ContractError> {
        staker.require_auth();
        touch_instance(env);
        if is_paused(env) {
            return Err(ContractError::StakingPaused);
        }
        if amount <= 0 {
            return Err(ContractError::ZeroAmount);
        }
        if outcome > 1 {
            return Err(ContractError::InvalidOutcome);
        }
        let mut pool = read_pool(env, &pool_id).ok_or(ContractError::PoolNotFound)?;
        let market = read_market(env, &pool.market_id).ok_or(ContractError::MarketNotFound)?;
        if market.resolved {
            return Err(ContractError::AlreadyResolved);
        }
        if env.ledger().timestamp() >= market.close_at {
            return Err(ContractError::BettingClosed);
        }
        let cap = read_max_pool_stake(env);
        if cap > 0
            && pool
                .total
                .checked_add(amount)
                .ok_or(ContractError::Overflow)?
                > cap
        {
            return Err(ContractError::CapExceeded);
        }

        TokenClient::new(env, &read_usdc(env)).transfer(
            &staker,
            &env.current_contract_address(),
            &amount,
        );
        let previous = read_pool_stake(env, &pool_id, &staker, outcome);
        write_pool_stake(env, &pool_id, &staker, outcome, previous + amount);
        if outcome == 0 {
            pool.staked_0 += amount;
        } else {
            pool.staked_1 += amount;
        }
        pool.total += amount;
        write_pool(env, &pool_id, &pool);

        PoolJoined {
            pool_id,
            staker,
            outcome,
            amount,
        }
        .publish(env);
        Ok(())
    }

    pub fn claim_pool(
        env: &Env,
        staker: Address,
        pool_id: BytesN<32>,
    ) -> Result<i128, ContractError> {
        staker.require_auth();
        touch_instance(env);
        let pool = read_pool(env, &pool_id).ok_or(ContractError::PoolNotFound)?;
        let market = read_market(env, &pool.market_id).ok_or(ContractError::MarketNotFound)?;
        if !market.resolved {
            return Err(ContractError::NotResolved);
        }

        let claimed_key = DataKey::PoolClaimed(pool_id.clone(), staker.clone());
        if env
            .storage()
            .persistent()
            .get(&claimed_key)
            .unwrap_or(false)
        {
            return Err(ContractError::AlreadyClaimed);
        }

        let stake_0 = read_pool_stake(env, &pool_id, &staker, 0);
        let stake_1 = read_pool_stake(env, &pool_id, &staker, 1);
        if stake_0 + stake_1 <= 0 {
            return Err(ContractError::NothingToClaim);
        }

        let winning_total = if market.winning_outcome == 0 {
            pool.staked_0
        } else {
            pool.staked_1
        };
        let void = market.winning_outcome == VOID_OUTCOME as u32 || winning_total == 0;

        let (payout, fee) = if void {
            (stake_0 + stake_1, 0i128)
        } else {
            let winning_stake = if market.winning_outcome == 0 {
                stake_0
            } else {
                stake_1
            };
            if winning_stake == 0 {
                (0i128, 0i128)
            } else {
                let gross = winning_stake
                    .checked_mul(pool.total)
                    .ok_or(ContractError::Overflow)?
                    / winning_total;
                let fee = gross
                    .checked_mul(pool.fee_bps as i128)
                    .ok_or(ContractError::Overflow)?
                    / BPS_DENOMINATOR;
                (gross - fee, fee)
            }
        };

        env.storage().persistent().set(&claimed_key, &true);
        extend_persistent_ttl(env, &claimed_key);

        let token = TokenClient::new(env, &read_usdc(env));
        let this = env.current_contract_address();
        if payout > 0 {
            token.transfer(&this, &staker, &payout);
        }
        if fee > 0 {
            token.transfer(&this, &pool.creator, &fee);
        }

        PoolClaimed {
            pool_id,
            staker,
            payout,
            fee,
        }
        .publish(env);
        Ok(payout)
    }

    pub fn refund_pool(
        env: &Env,
        staker: Address,
        pool_id: BytesN<32>,
    ) -> Result<i128, ContractError> {
        staker.require_auth();
        touch_instance(env);
        let mut pool = read_pool(env, &pool_id).ok_or(ContractError::PoolNotFound)?;
        let market = read_market(env, &pool.market_id).ok_or(ContractError::MarketNotFound)?;
        if market.resolved {
            return Err(ContractError::NotRefundable);
        }
        if env.ledger().timestamp() < market.refund_after {
            return Err(ContractError::NotRefundable);
        }

        let claimed_key = DataKey::PoolClaimed(pool_id.clone(), staker.clone());
        if env
            .storage()
            .persistent()
            .get(&claimed_key)
            .unwrap_or(false)
        {
            return Err(ContractError::AlreadyClaimed);
        }

        let stake_0 = read_pool_stake(env, &pool_id, &staker, 0);
        let stake_1 = read_pool_stake(env, &pool_id, &staker, 1);
        let payout = stake_0 + stake_1;
        if payout <= 0 {
            return Err(ContractError::NothingToClaim);
        }

        pool.staked_0 -= stake_0;
        pool.staked_1 -= stake_1;
        pool.total -= payout;
        write_pool(env, &pool_id, &pool);

        env.storage().persistent().set(&claimed_key, &true);
        extend_persistent_ttl(env, &claimed_key);

        TokenClient::new(env, &read_usdc(env)).transfer(
            &env.current_contract_address(),
            &staker,
            &payout,
        );

        PoolRefunded {
            pool_id,
            staker,
            amount: payout,
        }
        .publish(env);
        Ok(payout)
    }

    pub fn pool(env: &Env, pool_id: BytesN<32>) -> Option<Pool> {
        read_pool(env, &pool_id)
    }

    pub fn pool_position(env: &Env, pool_id: BytesN<32>, staker: Address) -> (i128, i128) {
        (
            read_pool_stake(env, &pool_id, &staker, 0),
            read_pool_stake(env, &pool_id, &staker, 1),
        )
    }

    pub fn is_pool_claimed(env: &Env, pool_id: BytesN<32>, staker: Address) -> bool {
        env.storage()
            .persistent()
            .get(&DataKey::PoolClaimed(pool_id, staker))
            .unwrap_or(false)
    }

    pub fn market(env: &Env, market_id: BytesN<32>) -> Option<Market> {
        read_market(env, &market_id)
    }

    pub fn position(env: &Env, market_id: BytesN<32>, staker: Address) -> (i128, i128) {
        (
            read_stake(env, &market_id, &staker, 0),
            read_stake(env, &market_id, &staker, 1),
        )
    }

    pub fn is_claimed(env: &Env, market_id: BytesN<32>, staker: Address) -> bool {
        env.storage()
            .persistent()
            .get(&DataKey::Claimed(market_id, staker))
            .unwrap_or(false)
    }
}

fn decode_payload(env: &Env, payload: &Bytes) -> Result<Decoded, ContractError> {
    if payload.len() != PAYLOAD_LEN {
        return Err(ContractError::InvalidPayload);
    }
    if payload.get_unchecked(0) != PAYLOAD_VERSION {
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

fn read_owner(env: &Env) -> Address {
    env.storage().instance().get(&DataKey::Owner).unwrap()
}

fn read_usdc(env: &Env) -> Address {
    env.storage().instance().get(&DataKey::Usdc).unwrap()
}

fn timelock_delay(env: &Env) -> u64 {
    env.storage()
        .instance()
        .get(&DataKey::TimelockDelay)
        .unwrap_or(0)
}

fn is_paused(env: &Env) -> bool {
    env.storage()
        .instance()
        .get(&DataKey::Paused)
        .unwrap_or(false)
}

fn read_pending(env: &Env, chain: &String) -> Option<PendingRelayChange> {
    env.storage()
        .persistent()
        .get(&DataKey::PendingRelay(chain.clone()))
}

fn read_market(env: &Env, market_id: &BytesN<32>) -> Option<Market> {
    env.storage()
        .persistent()
        .get(&DataKey::Market(market_id.clone()))
}

fn write_market(env: &Env, market_id: &BytesN<32>, market: &Market) {
    let key = DataKey::Market(market_id.clone());
    env.storage().persistent().set(&key, market);
    extend_persistent_ttl(env, &key);
}

fn read_stake(env: &Env, market_id: &BytesN<32>, staker: &Address, outcome: u32) -> i128 {
    env.storage()
        .persistent()
        .get(&DataKey::Stake(market_id.clone(), staker.clone(), outcome))
        .unwrap_or(0)
}

fn write_stake(env: &Env, market_id: &BytesN<32>, staker: &Address, outcome: u32, amount: i128) {
    let key = DataKey::Stake(market_id.clone(), staker.clone(), outcome);
    env.storage().persistent().set(&key, &amount);
    extend_persistent_ttl(env, &key);
}

fn read_pending_owner(env: &Env) -> Option<Address> {
    env.storage().instance().get(&DataKey::PendingOwner)
}

fn read_max_market_stake(env: &Env) -> i128 {
    env.storage()
        .instance()
        .get(&DataKey::MaxMarketStake)
        .unwrap_or(0)
}

fn read_max_pool_stake(env: &Env) -> i128 {
    env.storage()
        .instance()
        .get(&DataKey::MaxPoolStake)
        .unwrap_or(0)
}

fn touch_instance(env: &Env) {
    env.storage()
        .instance()
        .extend_ttl(INSTANCE_TTL_THRESHOLD, INSTANCE_TTL_EXTEND_TO);
}

fn read_pool(env: &Env, pool_id: &BytesN<32>) -> Option<Pool> {
    env.storage()
        .persistent()
        .get(&DataKey::Pool(pool_id.clone()))
}

fn write_pool(env: &Env, pool_id: &BytesN<32>, pool: &Pool) {
    let key = DataKey::Pool(pool_id.clone());
    env.storage().persistent().set(&key, pool);
    extend_persistent_ttl(env, &key);
}

fn read_pool_stake(env: &Env, pool_id: &BytesN<32>, staker: &Address, outcome: u32) -> i128 {
    env.storage()
        .persistent()
        .get(&DataKey::PoolStake(
            pool_id.clone(),
            staker.clone(),
            outcome,
        ))
        .unwrap_or(0)
}

fn write_pool_stake(env: &Env, pool_id: &BytesN<32>, staker: &Address, outcome: u32, amount: i128) {
    let key = DataKey::PoolStake(pool_id.clone(), staker.clone(), outcome);
    env.storage().persistent().set(&key, &amount);
    extend_persistent_ttl(env, &key);
}

#[cfg(test)]
mod test;
