// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Test} from "forge-std/Test.sol";
import {PolymarketResultRelay} from "../src/PolymarketResultRelay.sol";

/// @dev Full CTF surface needed to create conditions locally on a mainnet fork.
interface ICTFFork {
    function prepareCondition(address oracle, bytes32 questionId, uint256 outcomeSlotCount) external;
    function reportPayouts(bytes32 questionId, uint256[] calldata payouts) external;
    function getConditionId(address oracle, bytes32 questionId, uint256 outcomeSlotCount)
        external
        pure
        returns (bytes32);
    function getOutcomeSlotCount(bytes32 conditionId) external view returns (uint256);
    function payoutDenominator(bytes32 conditionId) external view returns (uint256);
}

contract MockGateway {
    string public destChain;
    string public destAddress;
    bytes public payload;
    uint256 public calls;

    function callContract(string calldata c, string calldata a, bytes calldata p) external {
        destChain = c;
        destAddress = a;
        payload = p;
        calls += 1;
    }
}

contract MockGasService {
    uint256 public paid;

    receive() external payable {}

    function payNativeGasForContractCall(address, string calldata, string calldata, bytes calldata, address)
        external
        payable
    {
        paid += msg.value;
    }
}

/// @notice Integration test against the real Polymarket ConditionalTokens on a
///         Polygon mainnet fork. Conditions are prepared locally with this test
///         contract as the oracle, so binary and 50/50 (void) results are
///         produced by the genuine CTF code paths.
contract RelayForkTest is Test {
    address constant CTF = 0x4D97DCd97eC945f40cF65F87097ACe5EA0476045;
    address constant PM = 0x006F54F7f9A22e0000CC2AB60031000000ae9fEF;
    // Resolved Zcash 5m V2 market; position0 paid 1e6, position1 paid 0.
    bytes32 constant V2_MARKET = 0x01b40ede76aa171c8a3eabdd8d40f17662000000000000000000000000000000;
    string constant DEST_CHAIN = "stellar-test";
    string constant DEST_ADDR = "CAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABSC4";

    ICTFFork ctf;
    MockGateway gw;
    MockGasService gas;
    PolymarketResultRelay relay;
    uint256 nonce;

    function setUp() public {
        string memory rpc = vm.envOr(
            "POLYGON_MAINNET_RPC_URL",
            string("https://polygon-bor-rpc.publicnode.com")
        );
        vm.createSelectFork(rpc);
        ctf = ICTFFork(CTF);
        gw = new MockGateway();
        gas = new MockGasService();
        relay = new PolymarketResultRelay(
            address(gw), address(gas), CTF, PM, DEST_CHAIN, DEST_ADDR, 0.01 ether
        );
        vm.deal(address(this), 10 ether);
    }

    function _condition(uint256[] memory payouts) internal returns (bytes32 id) {
        bytes32 qid = keccak256(abi.encode("fork-question", nonce++));
        uint256 slots = payouts.length == 0 ? 2 : payouts.length;
        ctf.prepareCondition(address(this), qid, slots);
        id = ctf.getConditionId(address(this), qid, slots);
        if (payouts.length > 0) {
            ctf.reportPayouts(qid, payouts);
        }
    }

    function _binary(uint256 n0, uint256 n1) internal pure returns (uint256[] memory p) {
        p = new uint256[](2);
        p[0] = n0;
        p[1] = n1;
    }

    function _assertPayload(bytes32 id, uint8 outcome) internal view {
        _assertPayload(id, outcome, 2);
    }

    function _assertPayload(bytes32 id, uint8 outcome, uint8 count) internal view {
        bytes memory p = gw.payload();
        assertEq(p.length, 43, "payload len");
        assertEq(uint8(p[0]), 2, "version");
        for (uint256 i; i < 32; i++) {
            assertEq(uint8(p[1 + i]), uint8(id[i]), "market id");
        }
        assertEq(uint8(p[33]), count, "outcome count");
        assertEq(uint8(p[34]), outcome, "outcome");
        uint64 ts;
        for (uint256 i; i < 8; i++) {
            ts = (ts << 8) | uint8(p[35 + i]);
        }
        assertEq(ts, uint64(block.timestamp), "resolved_at");
    }

    function test_fork_binary_yes_wins() public {
        bytes32 id = _condition(_binary(1, 0));
        assertEq(ctf.getOutcomeSlotCount(id), 2);
        relay.registerMarket(id, PolymarketResultRelay.PositionSystem.CTF, 2);

        uint8 outcome = relay.relayResult{value: 1 ether}(id);
        assertEq(outcome, 0);
        assertEq(gw.calls(), 1);
        assertEq(gw.destChain(), DEST_CHAIN);
        assertEq(gw.destAddress(), DEST_ADDR);
        assertEq(gas.paid(), 1 ether);
        _assertPayload(id, 0);
        assertTrue(relay.relayed(id));
        assertEq(relay.relayedOutcome(id), 0);
    }

    function test_fork_binary_no_wins() public {
        bytes32 id = _condition(_binary(0, 1));
        relay.registerMarket(id, PolymarketResultRelay.PositionSystem.CTF, 2);
        uint8 outcome = relay.relayResult{value: 0.01 ether}(id);
        assertEq(outcome, 1);
        _assertPayload(id, 1);
    }

    /// The 50/50 case: real CTF stores equal payout numerators [1,1].
    function test_fork_void_50_50() public {
        bytes32 id = _condition(_binary(1, 1));
        relay.registerMarket(id, PolymarketResultRelay.PositionSystem.CTF, 2);
        uint8 outcome = relay.relayResult{value: 0.01 ether}(id);
        assertEq(outcome, 255, "VOID");
        _assertPayload(id, 255);
        assertEq(relay.relayedOutcome(id), 255);
    }

    function test_fork_unresolved_reverts() public {
        bytes32 id = _condition(new uint256[](0));
        assertEq(ctf.payoutDenominator(id), 0);
        relay.registerMarket(id, PolymarketResultRelay.PositionSystem.CTF, 2);
        vm.expectRevert(abi.encodeWithSelector(PolymarketResultRelay.MarketNotResolved.selector, id));
        relay.relayResult{value: 0.01 ether}(id);
    }

    function test_fork_third_outcome_ambiguous_reverts() public {
        // [1,2] is not a clean binary or equal split and must be rejected.
        bytes32 id = _condition(_binary(1, 2));
        relay.registerMarket(id, PolymarketResultRelay.PositionSystem.CTF, 2);
        vm.expectRevert(abi.encodeWithSelector(PolymarketResultRelay.AmbiguousPayout.selector, 1, 2, 3));
        relay.relayResult{value: 0.01 ether}(id);
    }

    function test_fork_rejects_non_ctf_market() public {
        bytes32 fake = keccak256("not-a-ctf-condition");
        vm.expectRevert(abi.encodeWithSelector(PolymarketResultRelay.MarketNotInCTF.selector, fake));
        relay.registerMarket(fake, PolymarketResultRelay.PositionSystem.CTF, 2);
    }

    function test_fork_v2_outcome0() public {
        relay.registerMarket(V2_MARKET, PolymarketResultRelay.PositionSystem.PositionManagerV2, 2);
        uint8 outcome = relay.relayResult{value: 0.01 ether}(V2_MARKET);
        assertEq(outcome, 0);
        assertEq(gw.calls(), 1);
        _assertPayload(V2_MARKET, 0);
        assertTrue(relay.relayed(V2_MARKET));
        assertEq(relay.relayedOutcome(V2_MARKET), 0);
    }

    function test_fork_multi_outcome_winner() public {
        uint256[] memory p = new uint256[](3);
        p[0] = 0;
        p[1] = 0;
        p[2] = 1;
        bytes32 id = _condition(p);
        relay.registerMarket(id, PolymarketResultRelay.PositionSystem.CTF, 3);
        uint8 outcome = relay.relayResult{value: 0.01 ether}(id);
        assertEq(outcome, 2);
        _assertPayload(id, 2, 3);
        assertEq(relay.relayedOutcome(id), 2);
    }

    function test_fork_duplicate_relay_reverts_until_retry_delay() public {
        bytes32 id = _condition(_binary(1, 0));
        relay.registerMarket(id, PolymarketResultRelay.PositionSystem.CTF, 2);
        relay.relayResult{value: 0.01 ether}(id);
        uint64 retryAt = relay.relayedAt(id) + relay.RETRY_DELAY();
        vm.expectRevert(
            abi.encodeWithSelector(PolymarketResultRelay.RetryTooSoon.selector, id, retryAt)
        );
        relay.relayResult{value: 0.01 ether}(id);

        vm.warp(retryAt);
        relay.relayResult{value: 0.01 ether}(id);
        assertEq(relay.relayedAt(id), retryAt);
    }
}
