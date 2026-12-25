extern crate std;

use stellar_axelar_gateway::testutils::{approve_gateway_messages, setup_gateway};
use stellar_axelar_gateway::types::Message;
use stellar_axelar_std::assert_contract_err;
use stellar_axelar_std::soroban_sdk::token::{StellarAssetClient, TokenClient};
use stellar_axelar_std::testutils::storage::{Instance as _, Persistent as _};
use stellar_axelar_std::testutils::{Address as _, Ledger as _};
use stellar_axelar_std::ttl::PERSISTENT_TTL_THRESHOLD;
use stellar_axelar_std::{Address, Bytes, BytesN, Env, String, Vec};

use crate::{ContractError, DataKey, MarketSettlement, MarketSettlementClient};

const CHAIN: &str = "polygon-sepolia";
const RELAY: &str = "0x1111111111111111111111111111111111111111";
const VOID: u8 = 0xFF;
const NOW: u64 = 1_000_000;
const CLOSE: u64 = NOW + 2 * crate::MIN_BETTING_WINDOW;
const END: u64 = CLOSE + crate::MIN_CLOSE_MARGIN + 1_000;
const REFUND_AT: u64 = END + crate::REFUND_GRACE + 1_000;

struct Harness {
    env: Env,
    client: MarketSettlementClient<'static>,
    usdc: Address,
    gateway: stellar_axelar_gateway::AxelarGatewayClient<'static>,
    signers: stellar_axelar_gateway::testutils::TestSignerSet,
    settlement_id: Address,
    owner: Address,
}

fn payload(env: &Env, market_id: &BytesN<32>, outcome: u8, resolved_at: u64) -> Bytes {
    let mut b = Bytes::new(env);
    b.push_back(1);
    for x in market_id.to_array() {
        b.push_back(x);
    }
    b.push_back(2);
    b.push_back(outcome);
    for x in resolved_at.to_be_bytes() {
        b.push_back(x);
    }
    b
}

fn market_id(env: &Env, seed: u8) -> BytesN<32> {
    BytesN::from_array(env, &[seed; 32])
}

fn setup_with_delay(delay: u64) -> Harness {
    let env = Env::default();
    env.mock_all_auths();
    env.ledger().with_mut(|li| li.timestamp = NOW);

    let (signers, gateway) = setup_gateway(&env, 1, 1);
    let usdc_admin = Address::generate(&env);
    let usdc = env.register_stellar_asset_contract_v2(usdc_admin).address();

    let owner = Address::generate(&env);
    let gas_service = Address::generate(&env);
    let settlement_id = env.register(
        MarketSettlement,
        (
            owner.clone(),
            gateway.address.clone(),
            gas_service,
            usdc.clone(),
            delay,
        ),
    );
    let client = MarketSettlementClient::new(&env, &settlement_id);

    let h = Harness {
        env,
        client,
        usdc,
        gateway,
        signers,
        settlement_id,
        owner,
    };
    h.client.propose_trusted_relay(
        &String::from_str(&h.env, CHAIN),
        &String::from_str(&h.env, RELAY),
    );
    if delay == 0 {
        h.client
            .execute_trusted_relay_change(&String::from_str(&h.env, CHAIN));
    }
    h
}

fn setup() -> Harness {
    setup_with_delay(0)
}

impl Harness {
    fn fund(&self, who: &Address, amount: i128) {
        StellarAssetClient::new(&self.env, &self.usdc).mint(who, &amount);
    }

    fn balance(&self, who: &Address) -> i128 {
        TokenClient::new(&self.env, &self.usdc).balance(who)
    }

    fn approve(&self, mid: &str, payload: &Bytes) {
        self.approve_from(mid, payload, RELAY);
    }

    fn approve_from(&self, mid: &str, payload: &Bytes, source: &str) {
        let message = Message {
            source_chain: String::from_str(&self.env, CHAIN),
            message_id: String::from_str(&self.env, mid),
            source_address: String::from_str(&self.env, source),
            contract_address: self.settlement_id.clone(),
            payload_hash: self.env.crypto().keccak256(payload).into(),
        };
        let mut messages = Vec::new(&self.env);
        messages.push_back(message);
        approve_gateway_messages(&self.env, &self.gateway, self.signers.clone(), messages);
    }

    fn execute(&self, id: &BytesN<32>, mid: &str, outcome: u8, resolved_at: u64) {
        let p = payload(&self.env, id, outcome, resolved_at);
        self.approve(mid, &p);
        self.client.execute(
            &String::from_str(&self.env, CHAIN),
            &String::from_str(&self.env, mid),
            &String::from_str(&self.env, RELAY),
            &p,
        );
    }

    fn now(&self, ts: u64) {
        self.env.ledger().with_mut(|li| li.timestamp = ts);
    }
}

fn create(h: &Harness, id: &BytesN<32>, fee_bps: u32) -> Address {
    let creator = Address::generate(&h.env);
    h.client.set_market_end(id, &END);
    h.client
        .create_market(&creator, id, &CLOSE, &REFUND_AT, &fee_bps);
    creator
}

#[test]
fn test_constructor_state() {
    let h = setup_with_delay(3_600);
    assert_eq!(h.client.usdc(), h.usdc);
    assert_eq!(h.client.owner(), h.owner);
    assert_eq!(h.client.timelock_delay(), 3_600);
    assert!(!h.client.is_paused());
}

#[test]
fn test_trusted_relay_requires_timelock() {
    let h = setup_with_delay(3_600);
    assert_eq!(
        h.client.trusted_relay(&String::from_str(&h.env, CHAIN)),
        None
    );
    assert_contract_err!(
        h.client
            .try_execute_trusted_relay_change(&String::from_str(&h.env, CHAIN)),
        ContractError::TimelockNotElapsed
    );
    h.now(NOW + 3_600);
    h.client
        .execute_trusted_relay_change(&String::from_str(&h.env, CHAIN));
    assert_eq!(
        h.client.trusted_relay(&String::from_str(&h.env, CHAIN)),
        Some(String::from_str(&h.env, RELAY))
    );
    assert_contract_err!(
        h.client
            .try_execute_trusted_relay_change(&String::from_str(&h.env, CHAIN)),
        ContractError::NoPendingChange
    );
}

#[test]
fn test_trusted_relay_cancel() {
    let h = setup_with_delay(3_600);
    h.client
        .cancel_trusted_relay_change(&String::from_str(&h.env, CHAIN));
    assert_contract_err!(
        h.client
            .try_execute_trusted_relay_change(&String::from_str(&h.env, CHAIN)),
        ContractError::NoPendingChange
    );
}

#[test]
fn test_create_requires_market_end() {
    let h = setup();
    let id = market_id(&h.env, 1);
    let creator = Address::generate(&h.env);
    assert_contract_err!(
        h.client
            .try_create_market(&creator, &id, &2_000u64, &3_000u64, &0u32),
        ContractError::MarketEndNotSet
    );
}

#[test]
fn test_close_at_capped_by_market_end() {
    let h = setup();
    let id = market_id(&h.env, 2);
    let creator = Address::generate(&h.env);
    h.client.set_market_end(&id, &END);
    // Betting must stop at least MIN_CLOSE_MARGIN before the end.
    let too_late = END - crate::MIN_CLOSE_MARGIN + 1;
    assert_contract_err!(
        h.client
            .try_create_market(&creator, &id, &too_late, &REFUND_AT, &0u32),
        ContractError::CloseMarginTooSmall
    );
    let earliest = END - crate::MIN_CLOSE_MARGIN;
    h.client
        .create_market(&creator, &id, &earliest, &REFUND_AT, &0u32);
    let m = h.client.market(&id).unwrap();
    assert_eq!(m.end_time, END);
    assert_eq!(m.close_at, earliest);
}

#[test]
fn test_set_market_end_rejects_past_and_existing() {
    let h = setup();
    let id = market_id(&h.env, 3);
    assert_contract_err!(
        h.client.try_set_market_end(&id, &(NOW - 1)),
        ContractError::InvalidSchedule
    );
    assert_contract_err!(
        h.client
            .try_set_market_end(&id, &(NOW + crate::MAX_MARKET_HORIZON + 1)),
        ContractError::MarketHorizonTooLong
    );
    create(&h, &id, 0);
    assert_contract_err!(
        h.client.try_set_market_end(&id, &(END + 1)),
        ContractError::MarketExists
    );
}

#[test]
fn test_create_rejects_bad_schedule_and_fee() {
    let h = setup();
    let id = market_id(&h.env, 4);
    let creator = Address::generate(&h.env);
    h.client.set_market_end(&id, &END);
    assert_contract_err!(
        h.client
            .try_create_market(&creator, &id, &NOW, &REFUND_AT, &0u32),
        ContractError::InvalidSchedule
    );
    assert_contract_err!(
        h.client
            .try_create_market(&creator, &id, &CLOSE, &(CLOSE - 1), &0u32),
        ContractError::InvalidSchedule
    );
    assert_contract_err!(
        h.client
            .try_create_market(&creator, &id, &CLOSE, &REFUND_AT, &501u32),
        ContractError::FeeTooHigh
    );
    assert_contract_err!(
        h.client
            .try_create_market(&creator, &id, &CLOSE, &(END + 100), &0u32),
        ContractError::RefundGraceTooSmall
    );
}

#[test]
fn test_pause_blocks_staking() {
    let h = setup();
    let id = market_id(&h.env, 5);
    let alice = Address::generate(&h.env);
    h.fund(&alice, 1_000);
    create(&h, &id, 0);

    h.client.pause_staking();
    assert!(h.client.is_paused());
    assert_contract_err!(
        h.client.try_stake(&alice, &id, &0u32, &10i128),
        ContractError::StakingPaused
    );

    h.client.unpause_staking();
    h.client.stake(&alice, &id, &0u32, &10i128);
    assert_eq!(h.client.position(&id, &alice), (10, 0));
}

#[test]
fn test_stake_validation() {
    let h = setup();
    let id = market_id(&h.env, 6);
    let alice = Address::generate(&h.env);
    h.fund(&alice, 1_000);
    create(&h, &id, 0);

    assert_contract_err!(
        h.client.try_stake(&alice, &id, &0u32, &0i128),
        ContractError::ZeroAmount
    );
    assert_contract_err!(
        h.client.try_stake(&alice, &id, &2u32, &10i128),
        ContractError::InvalidOutcome
    );
    h.now(CLOSE);
    assert_contract_err!(
        h.client.try_stake(&alice, &id, &0u32, &10i128),
        ContractError::BettingClosed
    );
}

#[test]
fn test_stake_moves_usdc_and_tracks_totals() {
    let h = setup();
    let id = market_id(&h.env, 7);
    let alice = Address::generate(&h.env);
    h.fund(&alice, 1_000);
    create(&h, &id, 0);

    h.client.stake(&alice, &id, &0u32, &100i128);
    h.client.stake(&alice, &id, &0u32, &50i128);
    h.client.stake(&alice, &id, &1u32, &40i128);

    assert_eq!(h.balance(&alice), 1_000 - 190);
    let m = h.client.market(&id).unwrap();
    assert_eq!((m.total_staked, m.staked_0, m.staked_1), (190, 150, 40));
}

#[test]
fn test_several_stakers_on_both_sides() {
    let h = setup();
    let id = market_id(&h.env, 8);
    let (a, b, c, d) = (
        Address::generate(&h.env),
        Address::generate(&h.env),
        Address::generate(&h.env),
        Address::generate(&h.env),
    );
    for p in [&a, &b, &c, &d] {
        h.fund(p, 1_000);
    }
    let creator = create(&h, &id, 200);

    h.client.stake(&a, &id, &0u32, &150i128);
    h.client.stake(&b, &id, &0u32, &50i128);
    h.client.stake(&c, &id, &1u32, &40i128);
    h.client.stake(&d, &id, &1u32, &20i128);
    h.execute(&id, "m8", 0, 2_500);

    assert_eq!(h.client.claim(&a, &id), 192);
    assert_eq!(h.client.claim(&b, &id), 64);
    assert_eq!(h.client.claim(&c, &id), 0);
    assert_eq!(h.client.claim(&d, &id), 0);
    assert_eq!(h.balance(&creator), 4);
    assert_eq!(h.balance(&h.settlement_id), 0);
}

#[test]
fn test_nobody_on_winning_side_refunds() {
    let h = setup();
    let id = market_id(&h.env, 9);
    let alice = Address::generate(&h.env);
    h.fund(&alice, 1_000);
    create(&h, &id, 200);
    h.client.stake(&alice, &id, &0u32, &100i128);

    h.execute(&id, "m9", 1, 2_500);
    assert_eq!(h.client.claim(&alice, &id), 100);
    assert_eq!(h.balance(&alice), 1_000);
    assert_eq!(h.balance(&h.settlement_id), 0);
}

#[test]
fn test_void_market_refunds_everyone() {
    let h = setup();
    let id = market_id(&h.env, 10);
    let alice = Address::generate(&h.env);
    let bob = Address::generate(&h.env);
    h.fund(&alice, 1_000);
    h.fund(&bob, 1_000);
    let creator = create(&h, &id, 300);
    h.client.stake(&alice, &id, &0u32, &100i128);
    h.client.stake(&bob, &id, &1u32, &100i128);
    h.execute(&id, "m10", VOID, 2_500);

    assert_eq!(h.client.claim(&alice, &id), 100);
    assert_eq!(h.client.claim(&bob, &id), 100);
    assert_eq!(h.balance(&creator), 0);
    assert_eq!(h.balance(&h.settlement_id), 0);
}

#[test]
fn test_result_after_refund_after_still_pays_remaining() {
    let h = setup();
    let id = market_id(&h.env, 11);
    let alice = Address::generate(&h.env);
    let bob = Address::generate(&h.env);
    h.fund(&alice, 1_000);
    h.fund(&bob, 1_000);
    create(&h, &id, 200);
    h.client.stake(&alice, &id, &0u32, &100i128);
    h.client.stake(&bob, &id, &0u32, &100i128);

    h.now(REFUND_AT);
    assert_eq!(h.client.refund(&alice, &id), 100);
    let m = h.client.market(&id).unwrap();
    assert_eq!((m.total_staked, m.staked_0), (100, 100));

    h.execute(&id, "m11", 0, 3_100);
    assert_contract_err!(
        h.client.try_claim(&alice, &id),
        ContractError::AlreadyClaimed
    );
    assert_eq!(h.client.claim(&bob, &id), 98);
    assert_eq!(h.balance(&h.settlement_id), 0);
}

#[test]
fn test_refund_before_deadline_and_double_refund() {
    let h = setup();
    let id = market_id(&h.env, 12);
    let alice = Address::generate(&h.env);
    h.fund(&alice, 1_000);
    create(&h, &id, 0);
    h.client.stake(&alice, &id, &0u32, &100i128);

    assert_contract_err!(
        h.client.try_refund(&alice, &id),
        ContractError::NotRefundable
    );
    h.now(REFUND_AT);
    assert_eq!(h.client.refund(&alice, &id), 100);
    assert_contract_err!(
        h.client.try_refund(&alice, &id),
        ContractError::AlreadyClaimed
    );
}

#[test]
fn test_claim_before_resolution_and_double_claim() {
    let h = setup();
    let id = market_id(&h.env, 13);
    let alice = Address::generate(&h.env);
    h.fund(&alice, 1_000);
    create(&h, &id, 0);
    h.client.stake(&alice, &id, &0u32, &100i128);

    assert_contract_err!(h.client.try_claim(&alice, &id), ContractError::NotResolved);
    h.execute(&id, "m13", 0, 2_500);
    h.client.claim(&alice, &id);
    assert_contract_err!(
        h.client.try_claim(&alice, &id),
        ContractError::AlreadyClaimed
    );
}

#[test]
fn test_claim_without_stake_errors() {
    let h = setup();
    let id = market_id(&h.env, 14);
    let alice = Address::generate(&h.env);
    create(&h, &id, 0);
    h.execute(&id, "m14", 0, 2_500);
    assert_contract_err!(
        h.client.try_claim(&alice, &id),
        ContractError::NothingToClaim
    );
}

#[test]
fn test_execute_rejects_untrusted_sender() {
    let h = setup();
    let id = market_id(&h.env, 15);
    create(&h, &id, 0);
    let p = payload(&h.env, &id, 0, 2_500);
    h.approve_from("m15", &p, "0xdeadbeef");
    assert_contract_err!(
        h.client.try_execute(
            &String::from_str(&h.env, CHAIN),
            &String::from_str(&h.env, "m15"),
            &String::from_str(&h.env, "0xdeadbeef"),
            &p,
        ),
        ContractError::UntrustedSender
    );
}

#[test]
fn test_execute_rejects_unapproved() {
    let h = setup();
    let p = payload(&h.env, &market_id(&h.env, 16), 0, 2_500);
    assert_contract_err!(
        h.client.try_execute(
            &String::from_str(&h.env, CHAIN),
            &String::from_str(&h.env, "nope"),
            &String::from_str(&h.env, RELAY),
            &p,
        ),
        ContractError::NotApproved
    );
}

#[test]
fn test_execute_rejects_malformed_payload() {
    let h = setup();
    let id = market_id(&h.env, 17);
    create(&h, &id, 0);
    let bad = Bytes::from_array(&h.env, &[1, 2, 3]);
    h.approve("m17", &bad);
    assert_contract_err!(
        h.client.try_execute(
            &String::from_str(&h.env, CHAIN),
            &String::from_str(&h.env, "m17"),
            &String::from_str(&h.env, RELAY),
            &bad,
        ),
        ContractError::InvalidPayload
    );
}

#[test]
fn test_execute_unknown_market_rejected() {
    let h = setup();
    let id = market_id(&h.env, 18);
    let p = payload(&h.env, &id, 0, 2_500);
    h.approve("m18", &p);
    assert_contract_err!(
        h.client.try_execute(
            &String::from_str(&h.env, CHAIN),
            &String::from_str(&h.env, "m18"),
            &String::from_str(&h.env, RELAY),
            &p,
        ),
        ContractError::MarketNotFound
    );
}

#[test]
fn test_duplicate_result_rejected() {
    let h = setup();
    let id = market_id(&h.env, 19);
    create(&h, &id, 0);
    h.execute(&id, "m19a", 0, 2_500);

    let p = payload(&h.env, &id, 1, 2_600);
    h.approve("m19b", &p);
    assert_contract_err!(
        h.client.try_execute(
            &String::from_str(&h.env, CHAIN),
            &String::from_str(&h.env, "m19b"),
            &String::from_str(&h.env, RELAY),
            &p,
        ),
        ContractError::AlreadyResolved
    );
}

#[test]
fn test_decode_matches_solidity_golden_vector() {
    let env = Env::default();
    let mut arr = [0u8; 43];
    arr[0] = 1;
    for b in arr.iter_mut().skip(1).take(32) {
        *b = 0x11;
    }
    arr[33] = 2;
    arr[34] = 1;
    arr[35..43].copy_from_slice(&1000u64.to_be_bytes());

    let bytes = Bytes::from_array(&env, &arr);
    let d = crate::decode_payload(&env, &bytes).unwrap();
    assert_eq!(d.market_id, BytesN::from_array(&env, &[0x11; 32]));
    assert_eq!(
        (d.outcome_count, d.winning_outcome, d.resolved_at),
        (2, 1, 1000)
    );
}

#[test]
fn test_persistent_ttl_is_extended() {
    let h = setup();
    let id = market_id(&h.env, 20);
    let alice = Address::generate(&h.env);
    h.fund(&alice, 1_000);
    create(&h, &id, 0);
    h.client.stake(&alice, &id, &0u32, &10i128);

    let market_ttl = h.env.as_contract(&h.settlement_id, || {
        h.env
            .storage()
            .persistent()
            .get_ttl(&DataKey::Market(id.clone()))
    });
    let stake_ttl = h.env.as_contract(&h.settlement_id, || {
        h.env
            .storage()
            .persistent()
            .get_ttl(&DataKey::Stake(id, alice, 0))
    });
    let instance_ttl = h
        .env
        .as_contract(&h.settlement_id, || h.env.storage().instance().get_ttl());
    assert!(
        market_ttl >= PERSISTENT_TTL_THRESHOLD,
        "market ttl {market_ttl}"
    );
    assert!(
        stake_ttl >= PERSISTENT_TTL_THRESHOLD,
        "stake ttl {stake_ttl}"
    );
    assert!(
        instance_ttl >= crate::INSTANCE_TTL_THRESHOLD,
        "instance ttl {instance_ttl}"
    );
}

// ------------------------------------------------------------------
// Creator-hosted pools
// ------------------------------------------------------------------

#[test]
fn test_create_pool_requires_market_and_caps_fee() {
    let h = setup();
    let m = market_id(&h.env, 30);
    let pid = market_id(&h.env, 31);
    let creator = Address::generate(&h.env);
    assert_contract_err!(
        h.client.try_create_pool(&creator, &pid, &m, &200u32),
        ContractError::MarketNotFound
    );
    create(&h, &m, 0);
    assert_contract_err!(
        h.client.try_create_pool(&creator, &pid, &m, &501u32),
        ContractError::FeeTooHigh
    );
    h.client.create_pool(&creator, &pid, &m, &200u32);
    assert_eq!(h.client.pool(&pid).unwrap().fee_bps, 200);
    assert_contract_err!(
        h.client.try_create_pool(&creator, &pid, &m, &0u32),
        ContractError::PoolExists
    );
}

#[test]
fn test_join_pool_tracks_and_transfers() {
    let h = setup();
    let m = market_id(&h.env, 32);
    let pid = market_id(&h.env, 33);
    let alice = Address::generate(&h.env);
    h.fund(&alice, 1_000);
    let creator = create(&h, &m, 0);
    h.client.create_pool(&creator, &pid, &m, &0u32);

    h.client.join_pool(&alice, &pid, &0u32, &100i128);
    h.client.join_pool(&alice, &pid, &1u32, &40i128);
    assert_eq!(h.balance(&alice), 860);
    let p = h.client.pool(&pid).unwrap();
    assert_eq!((p.total, p.staked_0, p.staked_1), (140, 100, 40));
    assert_eq!(h.client.pool_position(&pid, &alice), (100, 40));
}

#[test]
fn test_pool_split_and_creator_cut() {
    let h = setup();
    let m = market_id(&h.env, 34);
    let pid = market_id(&h.env, 35);
    let (a, b, c, d) = (
        Address::generate(&h.env),
        Address::generate(&h.env),
        Address::generate(&h.env),
        Address::generate(&h.env),
    );
    for p in [&a, &b, &c, &d] {
        h.fund(p, 1_000);
    }
    create(&h, &m, 0);
    let pool_creator = Address::generate(&h.env);
    h.client.create_pool(&pool_creator, &pid, &m, &200u32);

    h.client.join_pool(&a, &pid, &0u32, &150i128);
    h.client.join_pool(&b, &pid, &0u32, &50i128);
    h.client.join_pool(&c, &pid, &1u32, &40i128);
    h.client.join_pool(&d, &pid, &1u32, &20i128);
    h.execute(&m, "pm34", 0, 2_500);

    assert_eq!(h.client.claim_pool(&a, &pid), 192);
    assert_eq!(h.client.claim_pool(&b, &pid), 64);
    assert_eq!(h.client.claim_pool(&c, &pid), 0);
    assert_eq!(h.client.claim_pool(&d, &pid), 0);
    assert_eq!(h.balance(&pool_creator), 4);
    assert_eq!(h.balance(&h.settlement_id), 0);
}

#[test]
fn test_pool_void_refunds_everyone() {
    let h = setup();
    let m = market_id(&h.env, 36);
    let pid = market_id(&h.env, 37);
    let a = Address::generate(&h.env);
    let b = Address::generate(&h.env);
    h.fund(&a, 1_000);
    h.fund(&b, 1_000);
    create(&h, &m, 0);
    let pool_creator = Address::generate(&h.env);
    h.client.create_pool(&pool_creator, &pid, &m, &300u32);
    h.client.join_pool(&a, &pid, &0u32, &100i128);
    h.client.join_pool(&b, &pid, &1u32, &100i128);
    h.execute(&m, "pm36", VOID, 2_500);

    assert_eq!(h.client.claim_pool(&a, &pid), 100);
    assert_eq!(h.client.claim_pool(&b, &pid), 100);
    assert_eq!(h.balance(&pool_creator), 0);
    assert_eq!(h.balance(&h.settlement_id), 0);
}

#[test]
fn test_join_pool_after_close_and_after_resolution() {
    let h = setup();
    let m = market_id(&h.env, 38);
    let pid = market_id(&h.env, 39);
    let a = Address::generate(&h.env);
    h.fund(&a, 1_000);
    let creator = create(&h, &m, 0);
    h.client.create_pool(&creator, &pid, &m, &0u32);

    let m2 = market_id(&h.env, 40);
    let pid2 = market_id(&h.env, 41);
    create(&h, &m2, 0);
    h.client.create_pool(&creator, &pid2, &m2, &0u32);

    h.now(CLOSE);
    assert_contract_err!(
        h.client.try_join_pool(&a, &pid, &0u32, &10i128),
        ContractError::BettingClosed
    );
    h.execute(&m2, "pm40", 0, 2_500);
    assert_contract_err!(
        h.client.try_join_pool(&a, &pid2, &0u32, &10i128),
        ContractError::AlreadyResolved
    );
}

#[test]
fn test_pool_claim_before_resolution_and_double() {
    let h = setup();
    let m = market_id(&h.env, 42);
    let pid = market_id(&h.env, 43);
    let a = Address::generate(&h.env);
    h.fund(&a, 1_000);
    let creator = create(&h, &m, 0);
    h.client.create_pool(&creator, &pid, &m, &0u32);
    h.client.join_pool(&a, &pid, &0u32, &100i128);

    assert_contract_err!(
        h.client.try_claim_pool(&a, &pid),
        ContractError::NotResolved
    );
    h.execute(&m, "pm42", 0, 2_500);
    h.client.claim_pool(&a, &pid);
    assert_contract_err!(
        h.client.try_claim_pool(&a, &pid),
        ContractError::AlreadyClaimed
    );
}

#[test]
fn test_pool_refund_then_late_result() {
    let h = setup();
    let m = market_id(&h.env, 44);
    let pid = market_id(&h.env, 45);
    let a = Address::generate(&h.env);
    let b = Address::generate(&h.env);
    h.fund(&a, 1_000);
    h.fund(&b, 1_000);
    create(&h, &m, 0);
    let pool_creator = Address::generate(&h.env);
    h.client.create_pool(&pool_creator, &pid, &m, &200u32);
    h.client.join_pool(&a, &pid, &0u32, &100i128);
    h.client.join_pool(&b, &pid, &0u32, &100i128);

    h.now(REFUND_AT);
    assert_eq!(h.client.refund_pool(&a, &pid), 100);
    let p = h.client.pool(&pid).unwrap();
    assert_eq!((p.total, p.staked_0), (100, 100));

    h.execute(&m, "pm44", 0, 3_100);
    assert_contract_err!(
        h.client.try_claim_pool(&a, &pid),
        ContractError::AlreadyClaimed
    );
    assert_eq!(h.client.claim_pool(&b, &pid), 98);
    assert_eq!(h.balance(&pool_creator), 2);
    assert_eq!(h.balance(&h.settlement_id), 0);
}

#[test]
fn test_pause_blocks_join_pool() {
    let h = setup();
    let m = market_id(&h.env, 46);
    let pid = market_id(&h.env, 47);
    let a = Address::generate(&h.env);
    h.fund(&a, 1_000);
    let creator = create(&h, &m, 0);
    h.client.create_pool(&creator, &pid, &m, &0u32);

    h.client.pause_staking();
    assert_contract_err!(
        h.client.try_join_pool(&a, &pid, &0u32, &10i128),
        ContractError::StakingPaused
    );
    h.client.unpause_staking();
    h.client.join_pool(&a, &pid, &0u32, &10i128);
    assert_eq!(h.client.pool_position(&pid, &a), (10, 0));
}

#[test]
fn test_close_betting_early_blocks_stake() {
    let h = setup();
    let id = market_id(&h.env, 50);
    let alice = Address::generate(&h.env);
    h.fund(&alice, 1_000);
    let creator = create(&h, &id, 0);
    h.client.stake(&alice, &id, &0u32, &10i128);

    h.client.close_betting_early(&creator, &id);
    assert_eq!(h.client.market(&id).unwrap().close_at, NOW);
    assert_contract_err!(
        h.client.try_stake(&alice, &id, &0u32, &10i128),
        ContractError::BettingClosed
    );
}

#[test]
fn test_close_betting_early_only_creator_or_owner() {
    let h = setup();
    let id = market_id(&h.env, 51);
    create(&h, &id, 0);
    let stranger = Address::generate(&h.env);
    assert_contract_err!(
        h.client.try_close_betting_early(&stranger, &id),
        ContractError::NotOwner
    );
    let owner = h.owner.clone();
    h.client.close_betting_early(&owner, &id);
}

#[test]
fn test_bump_market_ttl() {
    let h = setup();
    let id = market_id(&h.env, 52);
    create(&h, &id, 0);
    h.client.bump_market(&id);
    assert_contract_err!(
        h.client.try_bump_market(&market_id(&h.env, 53)),
        ContractError::MarketNotFound
    );
}

#[test]
fn test_owner_rotation_two_step() {
    let h = setup();
    let new_owner = Address::generate(&h.env);
    h.client.propose_owner(&new_owner);
    assert_eq!(h.client.owner(), h.owner);
    assert_eq!(h.client.pending_owner(), Some(new_owner.clone()));

    h.client.accept_owner();
    assert_eq!(h.client.owner(), new_owner);
    assert_eq!(h.client.pending_owner(), None);
}

#[test]
fn test_accept_owner_without_proposal_errors() {
    let h = setup();
    assert_contract_err!(h.client.try_accept_owner(), ContractError::NoPendingOwner);
}

#[test]
fn test_cancel_owner_proposal() {
    let h = setup();
    let new_owner = Address::generate(&h.env);
    h.client.propose_owner(&new_owner);
    h.client.cancel_owner_proposal();
    assert_eq!(h.client.pending_owner(), None);
    assert_contract_err!(h.client.try_accept_owner(), ContractError::NoPendingOwner);
}

#[test]
fn test_stake_caps_enforced() {
    let h = setup();
    let id = market_id(&h.env, 60);
    let alice = Address::generate(&h.env);
    h.fund(&alice, 1_000);
    create(&h, &id, 0);

    h.client.set_caps(&100i128, &0i128);
    assert_eq!(h.client.caps(), (100i128, 0i128));
    h.client.stake(&alice, &id, &0u32, &60i128);
    h.client.stake(&alice, &id, &1u32, &40i128);
    assert_contract_err!(
        h.client.try_stake(&alice, &id, &0u32, &1i128),
        ContractError::CapExceeded
    );

    h.client.set_caps(&0i128, &0i128);
    h.client.stake(&alice, &id, &0u32, &1i128);
    assert_eq!(h.client.market(&id).unwrap().total_staked, 101);
}

#[test]
fn test_pool_caps_enforced() {
    let h = setup();
    let id = market_id(&h.env, 61);
    let pid = market_id(&h.env, 62);
    let alice = Address::generate(&h.env);
    h.fund(&alice, 1_000);
    let creator = create(&h, &id, 0);
    h.client.create_pool(&creator, &pid, &id, &0u32);

    h.client.set_caps(&0i128, &50i128);
    h.client.join_pool(&alice, &pid, &0u32, &50i128);
    assert_contract_err!(
        h.client.try_join_pool(&alice, &pid, &0u32, &1i128),
        ContractError::CapExceeded
    );

    h.client.set_caps(&0i128, &0i128);
    h.client.join_pool(&alice, &pid, &0u32, &1i128);
    assert_eq!(h.client.pool(&pid).unwrap().total, 51);
}

#[test]
fn test_set_caps_rejects_negative() {
    let h = setup();
    assert_contract_err!(
        h.client.try_set_caps(&-1i128, &0i128),
        ContractError::InvalidCap
    );
}

#[test]
fn test_create_pool_rejects_resolved_market() {
    let h = setup();
    let id = market_id(&h.env, 63);
    let pid = market_id(&h.env, 64);
    create(&h, &id, 0);
    h.execute(&id, "pm63", 0, 2_500);
    let creator = Address::generate(&h.env);
    assert_contract_err!(
        h.client.try_create_pool(&creator, &pid, &id, &0u32),
        ContractError::AlreadyResolved
    );
}

#[test]
fn test_set_market_end_rejects_too_soon() {
    let h = setup();
    let id = market_id(&h.env, 70);
    assert_contract_err!(
        h.client
            .try_set_market_end(&id, &(NOW + crate::MIN_LEAD_TIME - 1)),
        ContractError::MarketEndsTooSoon
    );
}

#[test]
fn test_create_rejects_end_too_soon() {
    let h = setup();
    let id = market_id(&h.env, 71);
    let creator = Address::generate(&h.env);
    h.client.set_market_end(&id, &END);

    // Time passes until the end is inside the 72h lead window.
    h.now(NOW + 10_000);
    let close = NOW + 10_000 + crate::MIN_BETTING_WINDOW;
    let refund = END + crate::REFUND_GRACE;
    assert_contract_err!(
        h.client
            .try_create_market(&creator, &id, &close, &refund, &0u32),
        ContractError::MarketEndsTooSoon
    );
}

#[test]
fn test_create_rejects_short_betting_window() {
    let h = setup();
    let id = market_id(&h.env, 72);
    let creator = Address::generate(&h.env);
    h.client.set_market_end(&id, &END);
    let close = NOW + crate::MIN_BETTING_WINDOW - 1;
    assert_contract_err!(
        h.client
            .try_create_market(&creator, &id, &close, &REFUND_AT, &0u32),
        ContractError::BettingWindowTooShort
    );
}

#[test]
fn test_min_lead_and_window_boundaries_accepted() {
    let h = setup();
    let id = market_id(&h.env, 73);
    let creator = Address::generate(&h.env);
    let close = NOW + crate::MIN_BETTING_WINDOW;
    let end = NOW + crate::MIN_LEAD_TIME;
    h.client.set_market_end(&id, &end);
    h.client
        .create_market(&creator, &id, &close, &(end + crate::REFUND_GRACE), &0u32);
    let m = h.client.market(&id).unwrap();
    assert_eq!(m.close_at, close);
    assert_eq!(m.end_time, end);
}
