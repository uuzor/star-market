extern crate std;

use stellar_axelar_gateway::testutils::{approve_gateway_messages, setup_gateway};
use stellar_axelar_gateway::types::Message;
use stellar_axelar_std::soroban_sdk::token::{StellarAssetClient, TokenClient};
use stellar_axelar_std::testutils::{Address as _, Ledger as _};
use stellar_axelar_std::{Address, Bytes, BytesN, Env, String, Vec};

use crate::{
    ContractError, Market, PredictionMarket, PredictionMarketClient, OUTCOME_NO, OUTCOME_YES,
    SIDE_BUY, SIDE_SELL, VOID_OUTCOME,
};

const NOW: u64 = 1_000_000;
const CHAIN: &str = "polygon-sepolia";
const RELAY: &str = "0xrelay";
const CLOSE: u64 = NOW + 100_000;
const END_TIME: u64 = NOW + 300_000;
const REFUND_AFTER: u64 = END_TIME + 7 * 24 * 60 * 60;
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
    owner: Address,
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
        owner: owner.clone(),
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
        self.create_n(id, 2);
    }
    fn create_n(&self, id: &BytesN<32>, outcomes: u32) {
        let hash = BytesN::from_array(&self.env, &[0u8; 32]);
        let uri = String::from_str(&self.env, "");
        self.client
            .create_market(id, &outcomes, &CLOSE, &END_TIME, &REFUND_AFTER, &hash, &uri);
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

fn supply(market: &Market, outcome: u32) -> i128 {
    market.supplies.get(outcome).unwrap()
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
    assert_eq!(supply(&m, 0), 10 * SHARE);
    assert_eq!(supply(&m, 1), 10 * SHARE);
    assert_eq!(m.collateral, 10 * SHARE);
    assert_eq!(h.position(&id, OUTCOME_YES, &h.alice), 10 * SHARE);
    assert_eq!(h.position(&id, OUTCOME_NO, &h.alice), 10 * SHARE);
    assert_eq!(h.usdc_balance(&h.alice), FUND - 10 * SHARE);
    assert_eq!(h.contract_usdc(), 10 * SHARE);

    h.client.merge(&h.alice, &id, &(4 * SHARE));
    let m = h.client.market(&id).unwrap();
    assert_eq!(supply(&m, 0), 6 * SHARE);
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

    h.advance(END_TIME);
    h.client.resolve(&id, &OUTCOME_YES);
    assert_eq!(h.client.redeem(&h.alice, &id), 10 * SHARE);
    assert_eq!(h.client.redeem(&h.bob, &id), 0);
    assert_eq!(h.usdc_balance(&h.alice), FUND + 5 * SHARE);
    assert_eq!(h.usdc_balance(&h.bob), FUND - 5 * SHARE);
    assert_eq!(h.contract_usdc(), 0);

    let m = h.client.market(&id).unwrap();
    assert_eq!(supply(&m, 0), 0);
    assert_eq!(supply(&m, 1), 0);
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
    assert_eq!(supply(&m, 0), 10 * SHARE);
    assert_eq!(supply(&m, 1), 10 * SHARE);
    assert_eq!(m.collateral, 10 * SHARE);
    assert_eq!(h.contract_usdc(), 10 * SHARE);
    assert_eq!(h.usdc_balance(&h.alice), FUND - 6 * SHARE);
    assert_eq!(h.usdc_balance(&h.bob), FUND - 4 * SHARE);

    h.advance(END_TIME);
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
    assert_eq!(supply(&m, 0), 10 * SHARE);
    assert_eq!(supply(&m, 1), 10 * SHARE);
    assert_eq!(m.collateral, 10 * SHARE);
    assert_eq!(h.usdc_balance(&h.alice), FUND - 4 * SHARE);
    assert_eq!(h.usdc_balance(&h.bob), FUND - 6 * SHARE);
    // Each still holds the unsold side.
    assert_eq!(h.position(&id, OUTCOME_NO, &h.alice), 10 * SHARE);
    assert_eq!(h.position(&id, OUTCOME_YES, &h.bob), 10 * SHARE);
}

#[test]
fn test_crossing_buy_complete_set_pays_pro_rata() {
    let h = setup();
    let id = market_id(&h.env, 40);
    h.create(&id);
    h.fund(&h.alice, FUND);
    h.fund(&h.bob, FUND);

    let yes = h.place(&h.alice, &id, OUTCOME_YES, SIDE_BUY, P60, 10 * SHARE);
    let no = h.place(&h.bob, &id, OUTCOME_NO, SIDE_BUY, P50, 10 * SHARE);
    h.client.match_buy_orders(&yes, &no, &(10 * SHARE));

    assert_eq!(h.position(&id, OUTCOME_YES, &h.alice), 10 * SHARE);
    assert_eq!(h.position(&id, OUTCOME_NO, &h.bob), 10 * SHARE);
    let m = h.client.market(&id).unwrap();
    assert_eq!(m.collateral, 10 * SHARE);
    assert_eq!(supply(&m, 0), 10 * SHARE);
    assert_eq!(supply(&m, 1), 10 * SHARE);
    assert_eq!(h.contract_usdc(), 10 * SHARE);
    assert_eq!(h.usdc_balance(&h.alice), FUND - 54_545_455);
    assert_eq!(h.usdc_balance(&h.bob), FUND - 45_454_545);
    assert_eq!(h.client.order(&yes).unwrap().escrow, 0);
    assert_eq!(h.client.order(&no).unwrap().escrow, 0);
    assert!(!h.client.order(&yes).unwrap().active);
    assert!(!h.client.order(&no).unwrap().active);
}

#[test]
fn test_crossing_buy_complete_set_rejects_below_one() {
    let h = setup();
    let id = market_id(&h.env, 41);
    h.create(&id);
    h.fund(&h.alice, FUND);
    h.fund(&h.bob, FUND);

    let yes = h.place(&h.alice, &id, OUTCOME_YES, SIDE_BUY, P50, 10 * SHARE);
    let no = h.place(&h.bob, &id, OUTCOME_NO, SIDE_BUY, P40, 10 * SHARE);
    assert_err!(
        h.client.try_match_buy_orders(&yes, &no, &(10 * SHARE)),
        ContractError::PriceMismatch
    );
}

#[test]
fn test_crossing_sell_complete_set_pays_pro_rata_premium() {
    let h = setup();
    let id = market_id(&h.env, 42);
    h.create(&id);
    h.fund(&h.alice, FUND);
    h.fund(&h.bob, FUND);
    h.split(&h.alice, &id, 10 * SHARE);
    h.split(&h.bob, &id, 10 * SHARE);

    let yes = h.place(&h.alice, &id, OUTCOME_YES, SIDE_SELL, P40, 10 * SHARE);
    let no = h.place(&h.bob, &id, OUTCOME_NO, SIDE_SELL, P50, 10 * SHARE);
    h.client.match_sell_orders(&yes, &no, &(10 * SHARE));

    let m = h.client.market(&id).unwrap();
    assert_eq!(m.collateral, 10 * SHARE);
    assert_eq!(supply(&m, 0), 10 * SHARE);
    assert_eq!(supply(&m, 1), 10 * SHARE);
    assert_eq!(h.contract_usdc(), 10 * SHARE);
    assert_eq!(h.usdc_balance(&h.alice), FUND - 55_555_556);
    assert_eq!(h.usdc_balance(&h.bob), FUND - 44_444_444);
    assert_eq!(h.position(&id, OUTCOME_NO, &h.alice), 10 * SHARE);
    assert_eq!(h.position(&id, OUTCOME_YES, &h.bob), 10 * SHARE);
    assert_eq!(h.client.order(&yes).unwrap().escrow, 0);
    assert_eq!(h.client.order(&no).unwrap().escrow, 0);
}

#[test]
fn test_crossing_sell_complete_set_rejects_above_one() {
    let h = setup();
    let id = market_id(&h.env, 43);
    h.create(&id);
    h.fund(&h.alice, FUND);
    h.fund(&h.bob, FUND);
    h.split(&h.alice, &id, 10 * SHARE);
    h.split(&h.bob, &id, 10 * SHARE);

    let yes = h.place(&h.alice, &id, OUTCOME_YES, SIDE_SELL, P60, 10 * SHARE);
    let no = h.place(&h.bob, &id, OUTCOME_NO, SIDE_SELL, P50, 10 * SHARE);
    assert_err!(
        h.client.try_match_sell_orders(&yes, &no, &(10 * SHARE)),
        ContractError::PriceMismatch
    );
}

#[test]
fn test_exact_fifty_fifty_complete_set_still_works() {
    let h = setup();
    let id = market_id(&h.env, 44);
    h.create(&id);
    h.fund(&h.alice, FUND);
    h.fund(&h.bob, FUND);

    let yes = h.place(&h.alice, &id, OUTCOME_YES, SIDE_BUY, P50, 10 * SHARE);
    let no = h.place(&h.bob, &id, OUTCOME_NO, SIDE_BUY, P50, 10 * SHARE);
    h.client.match_buy_orders(&yes, &no, &(10 * SHARE));

    let m = h.client.market(&id).unwrap();
    assert_eq!(m.collateral, 10 * SHARE);
    assert_eq!(h.contract_usdc(), 10 * SHARE);
    assert_eq!(h.usdc_balance(&h.alice), FUND - 5 * SHARE);
    assert_eq!(h.usdc_balance(&h.bob), FUND - 5 * SHARE);
}

#[test]
fn test_exact_fifty_fifty_complete_set_sell_still_works() {
    let h = setup();
    let id = market_id(&h.env, 49);
    h.create(&id);
    h.fund(&h.alice, FUND);
    h.fund(&h.bob, FUND);
    h.split(&h.alice, &id, 10 * SHARE);
    h.split(&h.bob, &id, 10 * SHARE);

    let yes = h.place(&h.alice, &id, OUTCOME_YES, SIDE_SELL, P50, 10 * SHARE);
    let no = h.place(&h.bob, &id, OUTCOME_NO, SIDE_SELL, P50, 10 * SHARE);
    h.client.match_sell_orders(&yes, &no, &(10 * SHARE));

    let m = h.client.market(&id).unwrap();
    assert_eq!(m.collateral, 10 * SHARE);
    assert_eq!(supply(&m, 0), 10 * SHARE);
    assert_eq!(supply(&m, 1), 10 * SHARE);
    assert_eq!(h.contract_usdc(), 10 * SHARE);
    assert_eq!(h.usdc_balance(&h.alice), FUND - 5 * SHARE);
    assert_eq!(h.usdc_balance(&h.bob), FUND - 5 * SHARE);
    assert_eq!(h.position(&id, OUTCOME_NO, &h.alice), 10 * SHARE);
    assert_eq!(h.position(&id, OUTCOME_YES, &h.bob), 10 * SHARE);
}

#[test]
fn test_multi_outcome_crossing_buy_complete_set() {
    let h = setup();
    let id = market_id(&h.env, 45);
    let carol = Address::generate(&h.env);
    h.create_n(&id, 3);
    h.fund(&h.alice, FUND);
    h.fund(&h.bob, FUND);
    h.fund(&carol, FUND);

    let o0 = h.place(&h.alice, &id, 0, SIDE_BUY, 3_000_000, 10 * SHARE);
    let o1 = h.place(&h.bob, &id, 1, SIDE_BUY, 3_000_000, 10 * SHARE);
    let o2 = h.place(&carol, &id, 2, SIDE_BUY, 5_000_000, 10 * SHARE);
    let mut ids = Vec::new(&h.env);
    ids.push_back(o0);
    ids.push_back(o1);
    ids.push_back(o2);
    h.client.match_complete_set_buy(&id, &ids, &(10 * SHARE));

    let m = h.client.market(&id).unwrap();
    assert_eq!(m.collateral, 10 * SHARE);
    assert_eq!(supply(&m, 0), 10 * SHARE);
    assert_eq!(supply(&m, 1), 10 * SHARE);
    assert_eq!(supply(&m, 2), 10 * SHARE);
    assert_eq!(h.contract_usdc(), 10 * SHARE);
    assert_eq!(h.position(&id, 0, &h.alice), 10 * SHARE);
    assert_eq!(h.position(&id, 1, &h.bob), 10 * SHARE);
    assert_eq!(h.position(&id, 2, &carol), 10 * SHARE);
    assert_eq!(h.usdc_balance(&h.alice), FUND - 27_272_727);
    assert_eq!(h.usdc_balance(&h.bob), FUND - 27_272_727);
    assert_eq!(h.usdc_balance(&carol), FUND - 45_454_546);
}

#[test]
fn test_multi_outcome_crossing_sell_complete_set() {
    let h = setup();
    let id = market_id(&h.env, 46);
    let carol = Address::generate(&h.env);
    h.create_n(&id, 3);
    h.fund(&h.alice, FUND);
    h.fund(&h.bob, FUND);
    h.fund(&carol, FUND);
    h.split(&h.alice, &id, 10 * SHARE);
    h.split(&h.bob, &id, 10 * SHARE);
    h.split(&carol, &id, 10 * SHARE);

    let o0 = h.place(&h.alice, &id, 0, SIDE_SELL, 3_000_000, 10 * SHARE);
    let o1 = h.place(&h.bob, &id, 1, SIDE_SELL, 3_000_000, 10 * SHARE);
    let o2 = h.place(&carol, &id, 2, SIDE_SELL, 3_000_000, 10 * SHARE);
    let mut ids = Vec::new(&h.env);
    ids.push_back(o0);
    ids.push_back(o1);
    ids.push_back(o2);
    h.client.match_complete_set_sell(&id, &ids, &(10 * SHARE));

    let m = h.client.market(&id).unwrap();
    assert_eq!(m.collateral, 20 * SHARE);
    assert_eq!(supply(&m, 0), 20 * SHARE);
    assert_eq!(supply(&m, 1), 20 * SHARE);
    assert_eq!(supply(&m, 2), 20 * SHARE);
    assert_eq!(h.contract_usdc(), 20 * SHARE);
    assert_eq!(h.usdc_balance(&h.alice), FUND - 66_666_667);
    assert_eq!(h.usdc_balance(&h.bob), FUND - 66_666_667);
    assert_eq!(h.usdc_balance(&carol), FUND - 66_666_666);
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

    h.advance(END_TIME);
    h.client.resolve(&id, &VOID_OUTCOME);
    // 10 YES + 10 NO, void pays half of each pair.
    assert_eq!(h.client.redeem(&h.alice, &id), 10 * SHARE);
    assert_eq!(h.usdc_balance(&h.alice), FUND);
    assert_eq!(h.contract_usdc(), 0);
    let m = h.client.market(&id).unwrap();
    assert_eq!(supply(&m, 0), 0);
    assert_eq!(supply(&m, 1), 0);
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
        h.client.try_create_market(
            &id,
            &2,
            &CLOSE,
            &END_TIME,
            &REFUND_AFTER,
            &BytesN::from_array(&h.env, &[0u8; 32]),
            &String::from_str(&h.env, "")
        ),
        ContractError::MarketExists
    );
    let id2 = market_id(&h.env, 15);
    assert_err!(
        h.client.try_create_market(
            &id2,
            &2,
            &NOW,
            &END_TIME,
            &REFUND_AFTER,
            &BytesN::from_array(&h.env, &[0u8; 32]),
            &String::from_str(&h.env, "")
        ),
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
    assert_eq!(supply(&m, 0), 10 * SHARE);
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
    assert_eq!(supply(&m, 0), 4 * SHARE);
    assert_eq!(supply(&m, 1), 4 * SHARE);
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
    h.advance(END_TIME);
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
    h.advance(END_TIME);
    h.client.resolve(&id, &OUTCOME_YES);
    assert_err!(
        h.client.try_resolve(&id, &OUTCOME_NO),
        ContractError::MarketResolved
    );
}

fn payload(env: &Env, id: &BytesN<32>, outcome: u8) -> Bytes {
    payload_for(env, id, 2, outcome)
}

fn payload_for(env: &Env, id: &BytesN<32>, count: u8, outcome: u8) -> Bytes {
    let mut b = Bytes::new(env);
    b.push_back(2);
    for x in id.to_array() {
        b.push_back(x);
    }
    b.push_back(count);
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
    h.client.propose_trusted_relay(&chain, &relay);
    let p = payload(&h.env, &id, 0);
    h.approve("msg-1", &p);
    h.advance(END_TIME); // past the two-day admin timelock
    h.client.execute_trusted_relay(&chain);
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
    h.client.propose_trusted_relay(&chain, &relay);
    let p = payload(&h.env, &id, 0);
    h.approve_from("msg-2", &p, "0xbad");
    // The admin timelock must elapse before the relay change is effective.
    h.advance(END_TIME);
    h.client.execute_trusted_relay(&chain);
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
    h.client.propose_trusted_relay(&chain, &relay);
    let p = Bytes::new(&h.env);
    h.approve("msg-3", &p);
    h.advance(END_TIME);
    h.client.execute_trusted_relay(&chain);
    assert_err!(
        h.client.try_execute(&chain, &msg, &relay, &p),
        ContractError::InvalidPayload
    );
}

#[test]
fn test_axelar_before_close_fails() {
    let h = setup();
    let id = market_id(&h.env, 23);
    // Far-future close so the clock can pass the admin timelock while betting
    // is still closed by the scheduled close_at.
    let far_close = NOW + 500_000;
    let far_end = far_close + 300_000;
    let far_refund = far_end + 7 * 24 * 60 * 60;
    let hash = BytesN::from_array(&h.env, &[0u8; 32]);
    let uri = String::from_str(&h.env, "");
    h.client
        .create_market(&id, &2, &far_close, &far_end, &far_refund, &hash, &uri);

    let chain = String::from_str(&h.env, CHAIN);
    let relay = String::from_str(&h.env, RELAY);
    let msg = String::from_str(&h.env, "msg-4");
    h.client.propose_trusted_relay(&chain, &relay);
    let p = payload(&h.env, &id, 0);
    h.approve("msg-4", &p);
    // Advance past the two-day admin timelock and execute the relay change,
    // but the clock is still before the market's close_at.
    h.advance(far_close - 100_000);
    h.client.execute_trusted_relay(&chain);
    assert_err!(
        h.client.try_execute(&chain, &msg, &relay, &p),
        ContractError::TooEarly
    );
}

#[test]
fn test_resolve_before_end_time_fails() {
    let h = setup();
    let id = market_id(&h.env, 38);
    h.create(&id);
    h.advance(CLOSE);
    assert_err!(
        h.client.try_resolve(&id, &OUTCOME_YES),
        ContractError::TooEarly
    );
}

#[test]
fn test_axelar_before_end_time_fails() {
    let h = setup();
    let id = market_id(&h.env, 39);
    h.create(&id);
    let chain = String::from_str(&h.env, CHAIN);
    let relay = String::from_str(&h.env, RELAY);
    let msg = String::from_str(&h.env, "msg-end");
    h.client.propose_trusted_relay(&chain, &relay);
    let p = payload(&h.env, &id, 0);
    h.approve("msg-end", &p);
    // Advance past the two-day admin timelock but before end_time.
    h.advance(END_TIME - 100_000);
    h.client.execute_trusted_relay(&chain);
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
    assert_eq!(supply(&m, 0), amount);
    assert_eq!(supply(&m, 1), amount);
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
        h.client.try_create_market(
            &id,
            &2,
            &too_soon,
            &END_TIME,
            &REFUND_AFTER,
            &BytesN::from_array(&h.env, &[0u8; 32]),
            &String::from_str(&h.env, ""),
        ),
        ContractError::InvalidClose
    );

    let too_far = NOW + 365 * 24 * 60 * 60 + 1;
    assert_err!(
        h.client.try_create_market(
            &id,
            &2,
            &too_far,
            &too_far,
            &(too_far + 7 * 24 * 60 * 60),
            &BytesN::from_array(&h.env, &[0u8; 32]),
            &String::from_str(&h.env, ""),
        ),
        ContractError::InvalidClose
    );

    let short_grace = CLOSE + 24 * 60 * 60;
    assert_err!(
        h.client.try_create_market(
            &id,
            &2,
            &CLOSE,
            &END_TIME,
            &short_grace,
            &BytesN::from_array(&h.env, &[0u8; 32]),
            &String::from_str(&h.env, "")
        ),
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
    assert_eq!(supply(&m, 0), 0);
    assert_eq!(supply(&m, 1), 0);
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
    h.advance(END_TIME);
    h.client.resolve(&id, &OUTCOME_YES);

    assert_err!(
        h.client.try_refund(&h.alice, &id),
        ContractError::MarketResolved
    );
}

#[test]
fn test_multi_outcome_split_merge_and_same_outcome_match() {
    let h = setup();
    let id = market_id(&h.env, 30);
    h.create_n(&id, 3);
    h.fund(&h.alice, FUND);
    h.fund(&h.bob, FUND);

    h.split(&h.alice, &id, 10 * SHARE);
    let m = h.client.market(&id).unwrap();
    assert_eq!(m.outcome_count, 3);
    assert_eq!(m.supplies.len(), 3);
    assert_eq!(supply(&m, 0), 10 * SHARE);
    assert_eq!(supply(&m, 1), 10 * SHARE);
    assert_eq!(supply(&m, 2), 10 * SHARE);

    let buy = h.place(&h.alice, &id, 2, SIDE_BUY, P60, 10 * SHARE);
    h.split(&h.bob, &id, 10 * SHARE);
    let sell = h.place(&h.bob, &id, 2, SIDE_SELL, P50, 10 * SHARE);
    h.client.match_orders(&buy, &sell, &(10 * SHARE));
    // Alice already held one share of outcome 2 from the split; the match
    // adds the seller's 10.
    assert_eq!(h.position(&id, 2, &h.alice), 20 * SHARE);
    assert_eq!(h.position(&id, 2, &h.bob), 0);

    h.client.merge(&h.alice, &id, &(4 * SHARE));
    let m = h.client.market(&id).unwrap();
    assert_eq!(supply(&m, 0), 16 * SHARE);
    assert_eq!(supply(&m, 1), 16 * SHARE);
    assert_eq!(supply(&m, 2), 16 * SHARE);
}

#[test]
fn test_multi_outcome_complete_set_mint_and_redeem() {
    let h = setup();
    let id = market_id(&h.env, 31);
    let carol = Address::generate(&h.env);
    h.create_n(&id, 3);
    h.fund(&h.alice, FUND);
    h.fund(&h.bob, FUND);
    h.fund(&carol, FUND);

    let o0 = h.place(&h.alice, &id, 0, SIDE_BUY, 3_000_000, 10 * SHARE);
    let o1 = h.place(&h.bob, &id, 1, SIDE_BUY, 3_000_000, 10 * SHARE);
    let o2 = h.place(&carol, &id, 2, SIDE_BUY, 4_000_000, 10 * SHARE);

    let mut ids = Vec::new(&h.env);
    ids.push_back(o0);
    ids.push_back(o1);
    ids.push_back(o2);
    h.client.match_complete_set_buy(&id, &ids, &(10 * SHARE));

    let m = h.client.market(&id).unwrap();
    assert_eq!(supply(&m, 0), 10 * SHARE);
    assert_eq!(supply(&m, 1), 10 * SHARE);
    assert_eq!(supply(&m, 2), 10 * SHARE);
    assert_eq!(m.collateral, 10 * SHARE);
    assert_eq!(h.position(&id, 0, &h.alice), 10 * SHARE);
    assert_eq!(h.position(&id, 1, &h.bob), 10 * SHARE);
    assert_eq!(h.position(&id, 2, &carol), 10 * SHARE);

    h.advance(END_TIME);
    h.client.resolve(&id, &2);
    assert_eq!(h.client.redeem(&h.alice, &id), 0);
    assert_eq!(h.client.redeem(&h.bob, &id), 0);
    assert_eq!(h.client.redeem(&carol, &id), 10 * SHARE);
    let m = h.client.market(&id).unwrap();
    assert_eq!(m.collateral, 0);
    assert_eq!(supply(&m, 0), 0);
    assert_eq!(supply(&m, 1), 0);
    assert_eq!(supply(&m, 2), 0);
    assert_eq!(h.contract_usdc(), 0);
}

#[test]
fn test_multi_outcome_complete_set_sell() {
    let h = setup();
    let id = market_id(&h.env, 32);
    let carol = Address::generate(&h.env);
    h.create_n(&id, 3);
    h.fund(&h.alice, FUND);
    h.fund(&h.bob, FUND);
    h.fund(&carol, FUND);
    h.split(&h.alice, &id, 10 * SHARE);
    h.split(&h.bob, &id, 10 * SHARE);
    h.split(&carol, &id, 10 * SHARE);

    let o0 = h.place(&h.alice, &id, 0, SIDE_SELL, 3_000_000, 10 * SHARE);
    let o1 = h.place(&h.bob, &id, 1, SIDE_SELL, 3_000_000, 10 * SHARE);
    let o2 = h.place(&carol, &id, 2, SIDE_SELL, 4_000_000, 10 * SHARE);
    let mut ids = Vec::new(&h.env);
    ids.push_back(o0);
    ids.push_back(o1);
    ids.push_back(o2);
    h.client.match_complete_set_sell(&id, &ids, &(10 * SHARE));

    let m = h.client.market(&id).unwrap();
    assert_eq!(m.collateral, 20 * SHARE);
    assert_eq!(supply(&m, 0), 20 * SHARE);
    assert_eq!(supply(&m, 1), 20 * SHARE);
    assert_eq!(supply(&m, 2), 20 * SHARE);
    assert_eq!(h.position(&id, 0, &h.alice), 0);
    assert_eq!(h.position(&id, 1, &h.bob), 0);
    assert_eq!(h.position(&id, 2, &carol), 0);
}

#[test]
fn test_multi_outcome_crossing_buy_rejects_below_one() {
    let h = setup();
    let id = market_id(&h.env, 47);
    let carol = Address::generate(&h.env);
    h.create_n(&id, 3);
    h.fund(&h.alice, FUND);
    h.fund(&h.bob, FUND);
    h.fund(&carol, FUND);

    let o0 = h.place(&h.alice, &id, 0, SIDE_BUY, 3_000_000, 10 * SHARE);
    let o1 = h.place(&h.bob, &id, 1, SIDE_BUY, 3_000_000, 10 * SHARE);
    let o2 = h.place(&carol, &id, 2, SIDE_BUY, 3_000_000, 10 * SHARE);
    let mut ids = Vec::new(&h.env);
    ids.push_back(o0);
    ids.push_back(o1);
    ids.push_back(o2);
    assert_err!(
        h.client
            .try_match_complete_set_buy(&id, &ids, &(10 * SHARE)),
        ContractError::PriceMismatch
    );
}

#[test]
fn test_multi_outcome_crossing_sell_rejects_above_one() {
    let h = setup();
    let id = market_id(&h.env, 48);
    let carol = Address::generate(&h.env);
    h.create_n(&id, 3);
    h.fund(&h.alice, FUND);
    h.fund(&h.bob, FUND);
    h.fund(&carol, FUND);
    h.split(&h.alice, &id, 10 * SHARE);
    h.split(&h.bob, &id, 10 * SHARE);
    h.split(&carol, &id, 10 * SHARE);

    let o0 = h.place(&h.alice, &id, 0, SIDE_SELL, 3_000_000, 10 * SHARE);
    let o1 = h.place(&h.bob, &id, 1, SIDE_SELL, 3_000_000, 10 * SHARE);
    let o2 = h.place(&carol, &id, 2, SIDE_SELL, 5_000_000, 10 * SHARE);
    let mut ids = Vec::new(&h.env);
    ids.push_back(o0);
    ids.push_back(o1);
    ids.push_back(o2);
    assert_err!(
        h.client
            .try_match_complete_set_sell(&id, &ids, &(10 * SHARE)),
        ContractError::PriceMismatch
    );
}

#[test]
fn test_multi_outcome_void_pays_equal_share() {
    let h = setup();
    let id = market_id(&h.env, 33);
    h.create_n(&id, 3);
    h.fund(&h.alice, FUND);
    h.split(&h.alice, &id, 10 * SHARE);
    h.advance(END_TIME);
    h.client.resolve(&id, &VOID_OUTCOME);
    assert_eq!(h.client.redeem(&h.alice, &id), 10 * SHARE);
    let m = h.client.market(&id).unwrap();
    assert_eq!(m.collateral, 0);
    assert_eq!(supply(&m, 0), 0);
    assert_eq!(supply(&m, 1), 0);
    assert_eq!(supply(&m, 2), 0);
}

#[test]
fn test_multi_outcome_refund_pays_complete_set_value() {
    let h = setup();
    let id = market_id(&h.env, 34);
    h.create_n(&id, 3);
    h.fund(&h.alice, FUND);
    h.split(&h.alice, &id, 10 * SHARE);
    h.advance(REFUND_AFTER);
    assert_eq!(h.client.refund(&h.alice, &id), 10 * SHARE);
    let m = h.client.market(&id).unwrap();
    assert_eq!(m.collateral, 0);
    assert_eq!(supply(&m, 0), 0);
    assert_eq!(supply(&m, 1), 0);
    assert_eq!(supply(&m, 2), 0);
}

#[test]
fn test_multi_outcome_payload_and_count_mismatch() {
    let h = setup();
    let id = market_id(&h.env, 35);
    h.create_n(&id, 3);
    let chain = String::from_str(&h.env, CHAIN);
    let relay = String::from_str(&h.env, RELAY);
    h.client.propose_trusted_relay(&chain, &relay);
    h.advance(END_TIME); // past the two-day admin timelock
    h.client.execute_trusted_relay(&chain);

    let good = payload_for(&h.env, &id, 3, 2);
    h.approve("multi-good", &good);
    let id2 = market_id(&h.env, 36);
    h.create_n(&id2, 3);
    h.client.execute(
        &chain,
        &String::from_str(&h.env, "multi-good"),
        &relay,
        &good,
    );
    assert_eq!(h.client.market(&id).unwrap().winning_outcome, 2);

    let bad = payload_for(&h.env, &id2, 2, 0);
    h.approve("multi-bad", &bad);
    let err = h
        .client
        .try_execute(&chain, &String::from_str(&h.env, "multi-bad"), &relay, &bad);
    assert!(matches!(
        err,
        Err(Ok(ContractError::UnsupportedOutcomeCount))
    ));
}

#[test]
fn test_metadata_anchor_and_early_close() {
    let h = setup();
    let id = market_id(&h.env, 37);
    let hash = BytesN::from_array(&h.env, &[7u8; 32]);
    let uri = String::from_str(&h.env, "ipfs://bafy-metadata");
    h.client
        .create_market(&id, &2, &CLOSE, &END_TIME, &REFUND_AFTER, &hash, &uri);
    let m = h.client.market(&id).unwrap();
    assert_eq!(m.metadata_hash, hash);
    assert_eq!(m.metadata_uri, uri);

    h.client.close_betting_early(&h.owner, &id);
    assert_eq!(h.client.market(&id).unwrap().close_at, NOW);
}

#[test]
fn test_timelock_resolver_execute_before_delay_fails() {
    let h = setup();
    let new_resolver = h.bob.clone();
    h.client.propose_resolver(&new_resolver);
    // The two-day admin timelock has not elapsed yet (now = NOW).
    assert_err!(
        h.client.try_execute_resolver(),
        ContractError::AdminTimelockNotElapsed
    );
}

#[test]
fn test_timelock_resolver_propose_and_execute() {
    let h = setup();
    let new_resolver = h.bob.clone();
    h.client.propose_resolver(&new_resolver);
    h.advance(END_TIME); // past the two-day admin timelock
    h.client.execute_resolver();
    assert_eq!(h.client.resolver(&h.env), new_resolver);
}

#[test]
fn test_timelock_resolver_cancel() {
    let h = setup();
    let new_resolver = h.bob.clone();
    h.client.propose_resolver(&new_resolver);
    h.client.cancel_resolver();
    assert_err!(
        h.client.try_execute_resolver(),
        ContractError::NoPendingChange
    );
}

#[test]
fn test_timelock_execute_with_no_pending_change_fails() {
    let h = setup();
    assert_err!(
        h.client.try_execute_resolver(),
        ContractError::NoPendingChange
    );
}

#[test]
fn test_timelock_trusted_relay_execute_before_delay_fails() {
    let h = setup();
    let chain = String::from_str(&h.env, CHAIN);
    let relay = String::from_str(&h.env, RELAY);
    h.client.propose_trusted_relay(&chain, &relay);
    assert_err!(
        h.client.try_execute_trusted_relay(&chain),
        ContractError::AdminTimelockNotElapsed
    );
}

#[test]
fn test_timelock_trusted_relay_propose_and_execute() {
    let h = setup();
    let chain = String::from_str(&h.env, CHAIN);
    let relay = String::from_str(&h.env, RELAY);
    h.client.propose_trusted_relay(&chain, &relay);
    h.advance(END_TIME); // past the two-day admin timelock
    h.client.execute_trusted_relay(&chain);
    assert_eq!(
        h.client.trusted_relay(&chain),
        Some(String::from_str(&h.env, RELAY))
    );
}

#[test]
fn test_timelock_trusted_relay_cancel() {
    let h = setup();
    let chain = String::from_str(&h.env, CHAIN);
    let relay = String::from_str(&h.env, RELAY);
    h.client.propose_trusted_relay(&chain, &relay);
    h.client.cancel_trusted_relay(&chain);
    assert_err!(
        h.client.try_execute_trusted_relay(&chain),
        ContractError::NoPendingChange
    );
    assert_eq!(h.client.trusted_relay(&chain), None);
}
