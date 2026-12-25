extern crate std;

use stellar_axelar_gateway::testutils::{approve_gateway_messages, setup_gateway};
use stellar_axelar_gateway::types::Message;
use stellar_axelar_std::soroban_sdk::token::{StellarAssetClient, TokenClient};
use stellar_axelar_std::testutils::{Address as _, Ledger as _};
use stellar_axelar_std::{Address, Bytes, BytesN, Env, String, Vec};

use crate::{
    ContractError, PredictionMarket, PredictionMarketClient, OUTCOME_NO, OUTCOME_YES, SIDE_BUY,
    SIDE_SELL, VOID_OUTCOME,
};

const NOW: u64 = 1_000_000;
const CHAIN: &str = "polygon-sepolia";
const RELAY: &str = "0xrelay";
const CLOSE: u64 = NOW + 100_000;
const REFUND_AFTER: u64 = CLOSE + 7 * 24 * 60 * 60;
const SHARE: i128 = 10_000_000; // 1 USDC / 1 share
const FUND: i128 = 1_000_000_000; // 100 USDC
const P40: i128 = 4_000_000;
const P50: i128 = 5_000_000;
const P60: i128 = 6_000_000;

struct H {
    env: Env,
    client: PredictionMarketClient<'static>,
    contract_id: Address,
    usdc: Address,
    gateway: stellar_axelar_gateway::AxelarGatewayClient<'static>,
    signers: stellar_axelar_gateway::testutils::TestSignerSet,
    alice: Address,
    bob: Address,
}

fn setup() -> H {
    let env = Env::default();
    env.mock_all_auths();
    env.ledger().with_mut(|li| li.timestamp = NOW);
    let admin = Address::generate(&env);
    let usdc = env.register_stellar_asset_contract_v2(admin).address();
    let owner = Address::generate(&env);
    let resolver = Address::generate(&env);
    let (signers, gateway) = setup_gateway(&env, 1, 1);
    let contract_id = env.register(
        PredictionMarket,
        (
            owner.clone(),
            usdc.clone(),
            resolver.clone(),
            gateway.address.clone(),
        ),
    );
    let client = PredictionMarketClient::new(&env, &contract_id);
    let alice = Address::generate(&env);
    let bob = Address::generate(&env);
    H {
        env,
        client,
        contract_id,
        usdc,
        gateway,
        signers,
        alice,
        bob,
    }
}

fn market_id(env: &Env, seed: u8) -> BytesN<32> {
    BytesN::from_array(env, &[seed; 32])
}

impl H {
    fn fund(&self, who: &Address, amount: i128) {
        StellarAssetClient::new(&self.env, &self.usdc).mint(who, &amount);
    }
    fn usdc_balance(&self, who: &Address) -> i128 {
        TokenClient::new(&self.env, &self.usdc).balance(who)
    }
    fn contract_usdc(&self) -> i128 {
        TokenClient::new(&self.env, &self.usdc).balance(&self.contract_id)
    }
    fn position(&self, id: &BytesN<32>, outcome: u32, who: &Address) -> i128 {
        self.client.balance(id, &outcome, who)
    }
    fn create(&self, id: &BytesN<32>) {
        self.client.create_market(id, &CLOSE, &REFUND_AFTER);
    }
    fn split(&self, who: &Address, id: &BytesN<32>, amount: i128) {
        self.client.split(who, id, &amount);
    }
    fn place(
        &self,
        who: &Address,
        id: &BytesN<32>,
        outcome: u32,
        side: u32,
        price: i128,
        amount: i128,
    ) -> u64 {
        self.client
            .place_order(who, id, &outcome, &side, &price, &amount)
    }
    fn advance(&self, to: u64) {
        self.env.ledger().with_mut(|li| li.timestamp = to);
    }
    fn approve_from(&self, mid: &str, payload: &Bytes, source: &str) {
        let message = Message {
            source_chain: String::from_str(&self.env, CHAIN),
            message_id: String::from_str(&self.env, mid),
            source_address: String::from_str(&self.env, source),
            contract_address: self.contract_id.clone(),
            payload_hash: self.env.crypto().keccak256(payload).into(),
        };
        let mut messages = Vec::new(&self.env);
        messages.push_back(message);
        approve_gateway_messages(&self.env, &self.gateway, self.signers.clone(), messages);
    }
    fn approve(&self, mid: &str, payload: &Bytes) {
        self.approve_from(mid, payload, RELAY);
    }
}

macro_rules! assert_err {
    ($expr:expr, $err:expr) => {
        match $expr {
            Err(Ok(e)) => assert_eq!(e, $err),
            _ => panic!("expected contract error"),
        }
    };
}

#[test]
fn test_create_split_merge() {
    let h = setup();
    let id = market_id(&h.env, 1);
    h.create(&id);
    h.fund(&h.alice, FUND);
    h.split(&h.alice, &id, 10 * SHARE);

    let m = h.client.market(&id).unwrap();
    assert_eq!(m.yes_supply, 10 * SHARE);
    assert_eq!(m.no_supply, 10 * SHARE);
    assert_eq!(m.collateral, 10 * SHARE);
    assert_eq!(h.position(&id, OUTCOME_YES, &h.alice), 10 * SHARE);
    assert_eq!(h.position(&id, OUTCOME_NO, &h.alice), 10 * SHARE);
    assert_eq!(h.usdc_balance(&h.alice), FUND - 10 * SHARE);
    assert_eq!(h.contract_usdc(), 10 * SHARE);

    h.client.merge(&h.alice, &id, &(4 * SHARE));
    let m = h.client.market(&id).unwrap();
    assert_eq!(m.yes_supply, 6 * SHARE);
    assert_eq!(m.collateral, 6 * SHARE);
    assert_eq!(h.position(&id, OUTCOME_YES, &h.alice), 6 * SHARE);
    assert_eq!(h.usdc_balance(&h.alice), FUND - 6 * SHARE);
    assert_eq!(h.contract_usdc(), 6 * SHARE);
}

#[test]
fn test_order_escrow_and_cancel_buy() {
    let h = setup();
    let id = market_id(&h.env, 2);
    h.create(&id);
    h.fund(&h.alice, FUND);
    let oid = h.place(&h.alice, &id, OUTCOME_YES, SIDE_BUY, P60, 10 * SHARE);

    let o = h.client.order(&oid).unwrap();
    assert_eq!(o.escrow, 6 * SHARE);
    assert_eq!(o.remaining, 10 * SHARE);
    assert_eq!(h.usdc_balance(&h.alice), FUND - 6 * SHARE);
    assert_eq!(h.contract_usdc(), 6 * SHARE);

    h.client.cancel_order(&h.alice, &oid);
    let o = h.client.order(&oid).unwrap();
    assert!(!o.active);
    assert_eq!(h.usdc_balance(&h.alice), FUND);
    assert_eq!(h.contract_usdc(), 0);
}

#[test]
fn test_order_escrow_and_cancel_sell() {
    let h = setup();
    let id = market_id(&h.env, 3);
    h.create(&id);
    h.fund(&h.alice, FUND);
    h.split(&h.alice, &id, 10 * SHARE);

    let oid = h.place(&h.alice, &id, OUTCOME_YES, SIDE_SELL, P60, 10 * SHARE);
    assert_eq!(h.position(&id, OUTCOME_YES, &h.alice), 0);
    assert_eq!(h.position(&id, OUTCOME_YES, &h.contract_id), 10 * SHARE);

    h.client.cancel_order(&h.alice, &oid);
    assert_eq!(h.position(&id, OUTCOME_YES, &h.alice), 10 * SHARE);
    assert_eq!(h.position(&id, OUTCOME_YES, &h.contract_id), 0);
}

#[test]
fn test_match_same_outcome_then_redeem() {
    let h = setup();
    let id = market_id(&h.env, 4);
    h.create(&id);
    h.fund(&h.alice, FUND);
    h.fund(&h.bob, FUND);

    let buy = h.place(&h.alice, &id, OUTCOME_YES, SIDE_BUY, P60, 10 * SHARE);
    h.split(&h.bob, &id, 10 * SHARE);
    let sell = h.place(&h.bob, &id, OUTCOME_YES, SIDE_SELL, P50, 10 * SHARE);

    h.client.match_orders(&buy, &sell, &(10 * SHARE));

    assert_eq!(h.position(&id, OUTCOME_YES, &h.alice), 10 * SHARE);
    assert_eq!(h.position(&id, OUTCOME_YES, &h.bob), 0);
    assert_eq!(h.position(&id, OUTCOME_NO, &h.bob), 10 * SHARE);
    // Buyer escrowed 6, paid 5 at the seller's price, got 1 back.
    assert_eq!(h.usdc_balance(&h.alice), FUND - 5 * SHARE);
    assert_eq!(h.usdc_balance(&h.bob), FUND - 5 * SHARE);
    assert_eq!(h.client.market(&id).unwrap().collateral, 10 * SHARE);

    h.advance(CLOSE);
    h.client.resolve(&id, &OUTCOME_YES);
    assert_eq!(h.client.redeem(&h.alice, &id), 10 * SHARE);
    assert_eq!(h.client.redeem(&h.bob, &id), 0);
    assert_eq!(h.usdc_balance(&h.alice), FUND + 5 * SHARE);
    assert_eq!(h.usdc_balance(&h.bob), FUND - 5 * SHARE);
    assert_eq!(h.contract_usdc(), 0);

    let m = h.client.market(&id).unwrap();
    assert_eq!(m.yes_supply, 0);
    assert_eq!(m.no_supply, 0);
    assert_eq!(m.collateral, 0);
}

#[test]
fn test_buy_buy_mints_complete_set() {
    let h = setup();
    let id = market_id(&h.env, 5);
    h.create(&id);
    h.fund(&h.alice, FUND);
    h.fund(&h.bob, FUND);

    let yes = h.place(&h.alice, &id, OUTCOME_YES, SIDE_BUY, P60, 10 * SHARE);
    let no = h.place(&h.bob, &id, OUTCOME_NO, SIDE_BUY, P40, 10 * SHARE);
    h.client.match_buy_orders(&yes, &no, &(10 * SHARE));

    assert_eq!(h.position(&id, OUTCOME_YES, &h.alice), 10 * SHARE);
    assert_eq!(h.position(&id, OUTCOME_NO, &h.bob), 10 * SHARE);
    let m = h.client.market(&id).unwrap();
    assert_eq!(m.yes_supply, 10 * SHARE);
    assert_eq!(m.no_supply, 10 * SHARE);
    assert_eq!(m.collateral, 10 * SHARE);
    assert_eq!(h.contract_usdc(), 10 * SHARE);
    assert_eq!(h.usdc_balance(&h.alice), FUND - 6 * SHARE);
    assert_eq!(h.usdc_balance(&h.bob), FUND - 4 * SHARE);

    h.advance(CLOSE);
    h.client.resolve(&id, &OUTCOME_YES);
    assert_eq!(h.client.redeem(&h.alice, &id), 10 * SHARE);
    assert_eq!(h.client.redeem(&h.bob, &id), 0);
    assert_eq!(h.contract_usdc(), 0);
}

#[test]
fn test_sell_sell_merges_complete_set() {
    let h = setup();
    let id = market_id(&h.env, 6);
    h.create(&id);
    h.fund(&h.alice, FUND);
    h.fund(&h.bob, FUND);
    h.split(&h.alice, &id, 10 * SHARE);
    h.split(&h.bob, &id, 10 * SHARE);

    let yes = h.place(&h.alice, &id, OUTCOME_YES, SIDE_SELL, P60, 10 * SHARE);
    let no = h.place(&h.bob, &id, OUTCOME_NO, SIDE_SELL, P40, 10 * SHARE);
    h.client.match_sell_orders(&yes, &no, &(10 * SHARE));

    let m = h.client.market(&id).unwrap();
    assert_eq!(m.yes_supply, 10 * SHARE);
    assert_eq!(m.no_supply, 10 * SHARE);
    assert_eq!(m.collateral, 10 * SHARE);
    assert_eq!(h.usdc_balance(&h.alice), FUND - 4 * SHARE);
    assert_eq!(h.usdc_balance(&h.bob), FUND - 6 * SHARE);
    // Each still holds the unsold side.
    assert_eq!(h.position(&id, OUTCOME_NO, &h.alice), 10 * SHARE);
    assert_eq!(h.position(&id, OUTCOME_YES, &h.bob), 10 * SHARE);
}

#[test]
fn test_close_blocks_trading_but_allows_cancel_and_merge() {
    let h = setup();
    let id = market_id(&h.env, 7);
    h.create(&id);
    h.fund(&h.alice, FUND);
    h.fund(&h.bob, FUND);
    h.split(&h.alice, &id, 10 * SHARE);
    let oid = h.place(&h.alice, &id, OUTCOME_YES, SIDE_BUY, P60, 10 * SHARE);
    h.split(&h.bob, &id, 10 * SHARE);
    let sell = h.place(&h.bob, &id, OUTCOME_YES, SIDE_SELL, P50, 10 * SHARE);

    h.advance(CLOSE);
    assert_err!(
        h.client.try_split(&h.alice, &id, &SHARE),
        ContractError::MarketClosed
    );
    assert_err!(
        h.client
            .try_place_order(&h.alice, &id, &OUTCOME_YES, &SIDE_BUY, &P60, &SHARE),
        ContractError::MarketClosed
    );
    assert_err!(
        h.client
            .try_transfer_outcome(&h.alice, &id, &OUTCOME_YES, &h.bob, &SHARE),
        ContractError::MarketClosed
    );
    assert_err!(
        h.client.try_match_orders(&oid, &sell, &SHARE),
        ContractError::MarketClosed
    );

    // Exits still work.
    h.client.cancel_order(&h.alice, &oid);
    h.client.cancel_order(&h.bob, &sell);
    h.client.merge(&h.alice, &id, &(10 * SHARE));
    assert_eq!(h.position(&id, OUTCOME_YES, &h.alice), 0);
    assert_eq!(h.position(&id, OUTCOME_NO, &h.alice), 0);
}

#[test]
fn test_resolve_and_redeem_void() {
    let h = setup();
    let id = market_id(&h.env, 8);
    h.create(&id);
    h.fund(&h.alice, FUND);
    h.split(&h.alice, &id, 10 * SHARE);

    h.advance(CLOSE);
    h.client.resolve(&id, &VOID_OUTCOME);
    // 10 YES + 10 NO, void pays half of each pair.
    assert_eq!(h.client.redeem(&h.alice, &id), 10 * SHARE);
    assert_eq!(h.usdc_balance(&h.alice), FUND);
    assert_eq!(h.contract_usdc(), 0);
    let m = h.client.market(&id).unwrap();
    assert_eq!(m.yes_supply, 0);
    assert_eq!(m.no_supply, 0);
    assert_eq!(m.collateral, 0);
}

#[test]
fn test_partial_fill_and_cancel_remainder() {
    let h = setup();
    let id = market_id(&h.env, 9);
    h.create(&id);
    h.fund(&h.alice, FUND);
    h.fund(&h.bob, FUND);

    let buy = h.place(&h.alice, &id, OUTCOME_YES, SIDE_BUY, P60, 10 * SHARE);
    h.split(&h.bob, &id, 4 * SHARE);
    let sell = h.place(&h.bob, &id, OUTCOME_YES, SIDE_SELL, P50, 4 * SHARE);
    h.client.match_orders(&buy, &sell, &(4 * SHARE));

    let o = h.client.order(&buy).unwrap();
    assert_eq!(o.remaining, 6 * SHARE);
    assert_eq!(o.escrow, 6 * SHARE * P60 / SHARE); // 3.6 USDC for 6 shares at 0.6
    assert_err!(
        h.client.try_match_orders(&buy, &sell, &SHARE),
        ContractError::OrderInactive
    );

    h.client.cancel_order(&h.alice, &buy);
    assert_eq!(h.usdc_balance(&h.alice), FUND - 2 * SHARE);
}

#[test]
fn test_price_mismatch_and_self_trade() {
    let h = setup();
    let id = market_id(&h.env, 10);
    h.create(&id);
    h.fund(&h.alice, FUND);
    h.fund(&h.bob, FUND);

    h.split(&h.alice, &id, 10 * SHARE);
    let buy = h.place(&h.alice, &id, OUTCOME_YES, SIDE_BUY, P60, 10 * SHARE);
    let sell = h.place(&h.alice, &id, OUTCOME_YES, SIDE_SELL, P50, 10 * SHARE);
    assert_err!(
        h.client.try_match_orders(&buy, &sell, &(10 * SHARE)),
        ContractError::SelfTrade
    );
    h.client.cancel_order(&h.alice, &buy);
    h.client.cancel_order(&h.alice, &sell);

    let buy_low = h.place(&h.alice, &id, OUTCOME_YES, SIDE_BUY, P40, 10 * SHARE);
    h.split(&h.bob, &id, 10 * SHARE);
    let sell_high = h.place(&h.bob, &id, OUTCOME_YES, SIDE_SELL, P60, 10 * SHARE);
    assert_err!(
        h.client
            .try_match_orders(&buy_low, &sell_high, &(10 * SHARE)),
        ContractError::PriceMismatch
    );
}

#[test]
fn test_resolve_before_close_fails() {
    let h = setup();
    let id = market_id(&h.env, 11);
    h.create(&id);
    assert_err!(
        h.client.try_resolve(&id, &OUTCOME_YES),
        ContractError::TooEarly
    );
}

#[test]
fn test_redeem_before_resolve_fails() {
    let h = setup();
    let id = market_id(&h.env, 12);
    h.create(&id);
    h.fund(&h.alice, FUND);
    h.split(&h.alice, &id, SHARE);
    assert_err!(
        h.client.try_redeem(&h.alice, &id),
        ContractError::MarketNotResolved
    );
}

#[test]
fn test_pause_blocks_trading_but_allows_merge() {
    let h = setup();
    let id = market_id(&h.env, 13);
    h.create(&id);
    h.fund(&h.alice, FUND);
    h.split(&h.alice, &id, 10 * SHARE);
    h.client.set_paused(&true);

    assert_err!(
        h.client.try_split(&h.alice, &id, &SHARE),
        ContractError::Paused
    );
    assert_err!(
        h.client
            .try_place_order(&h.alice, &id, &OUTCOME_YES, &SIDE_BUY, &P60, &SHARE),
        ContractError::Paused
    );
    h.client.merge(&h.alice, &id, &(10 * SHARE));
    assert_eq!(h.usdc_balance(&h.alice), FUND);
}

#[test]
fn test_create_and_order_validation() {
    let h = setup();
    let id = market_id(&h.env, 14);
    h.create(&id);
    assert_err!(
        h.client.try_create_market(&id, &CLOSE, &REFUND_AFTER),
        ContractError::MarketExists
    );
    let id2 = market_id(&h.env, 15);
    assert_err!(
        h.client.try_create_market(&id2, &NOW, &REFUND_AFTER),
        ContractError::InvalidClose
    );
    assert_err!(
        h.client
            .try_place_order(&h.alice, &id, &OUTCOME_YES, &SIDE_BUY, &0, &SHARE),
        ContractError::InvalidPrice
    );
    assert_err!(
        h.client
            .try_place_order(&h.alice, &id, &2, &SIDE_BUY, &P60, &SHARE),
        ContractError::InvalidOutcome
    );
    assert_eq!(h.client.order_count(), 0);
}

#[test]
fn test_cancel_wrong_owner_fails() {
    let h = setup();
    let id = market_id(&h.env, 16);
    h.create(&id);
    h.fund(&h.alice, FUND);
    let oid = h.place(&h.alice, &id, OUTCOME_YES, SIDE_BUY, P60, SHARE);
    assert_err!(
        h.client.try_cancel_order(&h.bob, &oid),
        ContractError::NotOrderOwner
    );
}

#[test]
fn test_transfer_outcome_before_close() {
    let h = setup();
    let id = market_id(&h.env, 17);
    h.create(&id);
    h.fund(&h.alice, FUND);
    h.split(&h.alice, &id, 10 * SHARE);
    h.client
        .transfer_outcome(&h.alice, &id, &OUTCOME_YES, &h.bob, &(4 * SHARE));
    assert_eq!(h.position(&id, OUTCOME_YES, &h.alice), 6 * SHARE);
    assert_eq!(h.position(&id, OUTCOME_YES, &h.bob), 4 * SHARE);
    let m = h.client.market(&id).unwrap();
    assert_eq!(m.yes_supply, 10 * SHARE);
    assert_eq!(m.collateral, 10 * SHARE);
}

#[test]
fn test_buy_buy_partial_and_cancel() {
    let h = setup();
    let id = market_id(&h.env, 18);
    h.create(&id);
    h.fund(&h.alice, FUND);
    h.fund(&h.bob, FUND);
    let yes = h.place(&h.alice, &id, OUTCOME_YES, SIDE_BUY, P60, 10 * SHARE);
    let no = h.place(&h.bob, &id, OUTCOME_NO, SIDE_BUY, P40, 10 * SHARE);
    h.client.match_buy_orders(&yes, &no, &(4 * SHARE));

    let m = h.client.market(&id).unwrap();
    assert_eq!(m.yes_supply, 4 * SHARE);
    assert_eq!(m.no_supply, 4 * SHARE);
    assert_eq!(m.collateral, 4 * SHARE);
    assert_eq!(h.position(&id, OUTCOME_YES, &h.alice), 4 * SHARE);
    assert_eq!(h.position(&id, OUTCOME_NO, &h.bob), 4 * SHARE);
    assert_eq!(h.client.order(&yes).unwrap().remaining, 6 * SHARE);
    assert_eq!(
        h.client.order(&yes).unwrap().escrow,
        6 * SHARE * P60 / SHARE
    );

    h.client.cancel_order(&h.alice, &yes);
    h.client.cancel_order(&h.bob, &no);
    assert_eq!(h.usdc_balance(&h.alice), FUND - 24 * SHARE / 10); // paid 2.4
    assert_eq!(h.usdc_balance(&h.bob), FUND - 16 * SHARE / 10); // paid 1.6
    assert_eq!(h.contract_usdc(), 4 * SHARE);
}

#[test]
fn test_cancel_after_resolve_then_redeem() {
    let h = setup();
    let id = market_id(&h.env, 19);
    h.create(&id);
    h.fund(&h.alice, FUND);
    h.split(&h.alice, &id, 10 * SHARE);
    let oid = h.place(&h.alice, &id, OUTCOME_YES, SIDE_SELL, P60, 10 * SHARE);
    h.advance(CLOSE);
    h.client.resolve(&id, &OUTCOME_YES);

    h.client.cancel_order(&h.alice, &oid);
    assert_eq!(h.position(&id, OUTCOME_YES, &h.alice), 10 * SHARE);
    assert_eq!(h.client.redeem(&h.alice, &id), 10 * SHARE);
    assert_eq!(h.contract_usdc(), 0);
}

#[test]
fn test_resolve_twice_fails() {
    let h = setup();
    let id = market_id(&h.env, 20);
    h.create(&id);
    h.advance(CLOSE);
    h.client.resolve(&id, &OUTCOME_YES);
    assert_err!(
        h.client.try_resolve(&id, &OUTCOME_NO),
        ContractError::MarketResolved
    );
}

fn payload(env: &Env, id: &BytesN<32>, outcome: u8) -> Bytes {
    let mut b = Bytes::new(env);
    b.push_back(1);
    for x in id.to_array() {
        b.push_back(x);
    }
    b.push_back(2);
    b.push_back(outcome);
    for x in NOW.to_be_bytes() {
        b.push_back(x);
    }
    b
}

#[test]
fn test_axelar_execute_resolves() {
    let h = setup();
    let id = market_id(&h.env, 21);
    h.create(&id);
    h.fund(&h.alice, FUND);
    h.split(&h.alice, &id, 10 * SHARE);

    let chain = String::from_str(&h.env, "polygon-sepolia");
    let relay = String::from_str(&h.env, "0xrelay");
    let msg = String::from_str(&h.env, "msg-1");
    h.client.set_trusted_relay(&chain, &relay);
    let p = payload(&h.env, &id, 0);
    h.approve("msg-1", &p);
    h.advance(CLOSE);
    h.client.execute(&chain, &msg, &relay, &p);
    let m = h.client.market(&id).unwrap();
    assert!(m.resolved);
    assert_eq!(m.winning_outcome, OUTCOME_YES);
    assert_eq!(h.client.redeem(&h.alice, &id), 10 * SHARE);
}

#[test]
fn test_axelar_rejects_untrusted_sender() {
    let h = setup();
    let id = market_id(&h.env, 22);
    let chain = String::from_str(&h.env, CHAIN);
    let relay = String::from_str(&h.env, RELAY);
    let wrong = String::from_str(&h.env, "0xbad");
    let msg = String::from_str(&h.env, "msg-2");
    h.client.set_trusted_relay(&chain, &relay);
    let p = payload(&h.env, &id, 0);
    h.approve_from("msg-2", &p, "0xbad");
    assert_err!(
        h.client.try_execute(&chain, &msg, &wrong, &p),
        ContractError::UntrustedSender
    );
}

#[test]
fn test_axelar_rejects_bad_payload() {
    let h = setup();
    let chain = String::from_str(&h.env, CHAIN);
    let relay = String::from_str(&h.env, RELAY);
    let msg = String::from_str(&h.env, "msg-3");
    h.client.set_trusted_relay(&chain, &relay);
    let p = Bytes::new(&h.env);
    h.approve("msg-3", &p);
    assert_err!(
        h.client.try_execute(&chain, &msg, &relay, &p),
        ContractError::InvalidPayload
    );
}

#[test]
fn test_axelar_before_close_fails() {
    let h = setup();
    let id = market_id(&h.env, 23);
    h.create(&id);
    let chain = String::from_str(&h.env, CHAIN);
    let relay = String::from_str(&h.env, RELAY);
    let msg = String::from_str(&h.env, "msg-4");
    h.client.set_trusted_relay(&chain, &relay);
    let p = payload(&h.env, &id, 0);
    h.approve("msg-4", &p);
    assert_err!(
        h.client.try_execute(&chain, &msg, &relay, &p),
        ContractError::TooEarly
    );
}

#[test]
fn test_fractional_share_match() {
    let h = setup();
    let id = market_id(&h.env, 12);
    h.create(&id);
    h.fund(&h.alice, FUND);
    h.fund(&h.bob, FUND);
    let amount = 3 * SHARE / 2;

    let buy = h.place(&h.alice, &id, OUTCOME_YES, SIDE_BUY, P60, amount);
    h.split(&h.bob, &id, amount);
    let sell = h.place(&h.bob, &id, OUTCOME_YES, SIDE_SELL, P50, amount);
    h.client.match_orders(&buy, &sell, &amount);

    assert_eq!(h.position(&id, OUTCOME_YES, &h.alice), amount);
    assert_eq!(h.position(&id, OUTCOME_YES, &h.bob), 0);
    assert_eq!(h.position(&id, OUTCOME_NO, &h.bob), amount);
    // Buyer paid the seller's 0.50 price, not its 0.60 limit.
    assert_eq!(h.usdc_balance(&h.alice), FUND - 7_500_000);
    assert_eq!(h.usdc_balance(&h.bob), FUND - 7_500_000);
    assert_eq!(h.client.market(&id).unwrap().collateral, amount);
}

#[test]
fn test_fractional_complete_set() {
    let h = setup();
    let id = market_id(&h.env, 13);
    h.create(&id);
    h.fund(&h.alice, FUND);
    h.fund(&h.bob, FUND);
    let amount = 3 * SHARE / 2;

    let yes = h.place(&h.alice, &id, OUTCOME_YES, SIDE_BUY, P60, amount);
    let no = h.place(&h.bob, &id, OUTCOME_NO, SIDE_BUY, P40, amount);
    h.client.match_buy_orders(&yes, &no, &amount);

    assert_eq!(h.position(&id, OUTCOME_YES, &h.alice), amount);
    assert_eq!(h.position(&id, OUTCOME_NO, &h.bob), amount);
    let m = h.client.market(&id).unwrap();
    assert_eq!(m.yes_supply, amount);
    assert_eq!(m.no_supply, amount);
    assert_eq!(m.collateral, amount);
    assert_eq!(h.usdc_balance(&h.alice), FUND - 9_000_000);
    assert_eq!(h.usdc_balance(&h.bob), FUND - 6_000_000);
}

#[test]
fn test_fractional_buy_escrow_rounds_up() {
    let h = setup();
    let id = market_id(&h.env, 14);
    h.create(&id);
    h.fund(&h.alice, FUND);
    h.fund(&h.bob, FUND);
    let amount = 15; // 0.0000015 shares

    let yes = h.place(&h.alice, &id, OUTCOME_YES, SIDE_BUY, 1_000_000, amount);
    let no = h.place(&h.bob, &id, OUTCOME_NO, SIDE_BUY, 9_000_000, amount);
    h.client.match_buy_orders(&yes, &no, &amount);

    assert_eq!(h.position(&id, OUTCOME_YES, &h.alice), amount);
    assert_eq!(h.position(&id, OUTCOME_NO, &h.bob), amount);
    assert_eq!(h.client.market(&id).unwrap().collateral, amount);
    // 1*15/10 rounds up to 2; 9*15/10 rounds up to 14; the 1-stroop
    // over-escrow on YES returns to the buyer when the order fills.
    assert_eq!(h.usdc_balance(&h.alice), FUND - 1);
    assert_eq!(h.usdc_balance(&h.bob), FUND - 14);
}

#[test]
fn test_create_enforces_close_and_refund_windows() {
    let h = setup();
    let id = market_id(&h.env, 16);
    let too_soon = NOW + 60;
    assert_err!(
        h.client
            .try_create_market(&id, &too_soon, &(too_soon + 7 * 24 * 60 * 60)),
        ContractError::InvalidClose
    );

    let too_far = NOW + 365 * 24 * 60 * 60 + 1;
    assert_err!(
        h.client
            .try_create_market(&id, &too_far, &(too_far + 7 * 24 * 60 * 60)),
        ContractError::InvalidClose
    );

    let short_grace = CLOSE + 24 * 60 * 60;
    assert_err!(
        h.client.try_create_market(&id, &CLOSE, &short_grace),
        ContractError::InvalidClose
    );
}

#[test]
fn test_refund_after_timeout_pays_half_and_blocks_resolution() {
    let h = setup();
    let id = market_id(&h.env, 17);
    h.create(&id);
    h.fund(&h.alice, FUND);
    h.fund(&h.bob, FUND);
    h.split(&h.alice, &id, 10 * SHARE);
    h.client
        .transfer_outcome(&h.alice, &id, &OUTCOME_YES, &h.bob, &(4 * SHARE));

    assert_err!(
        h.client.try_refund(&h.alice, &id),
        ContractError::RefundNotOpen
    );

    h.advance(REFUND_AFTER);
    assert_eq!(h.client.refund(&h.alice, &id), 8 * SHARE);
    assert_eq!(h.client.refund(&h.bob, &id), 2 * SHARE);

    let m = h.client.market(&id).unwrap();
    assert_eq!(m.yes_supply, 0);
    assert_eq!(m.no_supply, 0);
    assert_eq!(m.collateral, 0);
    assert!(!m.resolved);
    assert_eq!(h.contract_usdc(), 0);
    assert_eq!(h.usdc_balance(&h.alice), FUND - 2 * SHARE);
    assert_eq!(h.usdc_balance(&h.bob), FUND + 2 * SHARE);

    assert_err!(
        h.client.try_refund(&h.alice, &id),
        ContractError::NothingToRefund
    );
    assert_err!(
        h.client.try_resolve(&id, &OUTCOME_YES),
        ContractError::RefundWindowOpen
    );
}

#[test]
fn test_refund_rejects_after_resolution() {
    let h = setup();
    let id = market_id(&h.env, 18);
    h.create(&id);
    h.fund(&h.alice, FUND);
    h.split(&h.alice, &id, 10 * SHARE);
    h.advance(CLOSE);
    h.client.resolve(&id, &OUTCOME_YES);

    assert_err!(
        h.client.try_refund(&h.alice, &id),
        ContractError::MarketResolved
    );
}
