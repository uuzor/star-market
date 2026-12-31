// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Test} from "forge-std/Test.sol";
import {PolymarketResultRelay} from "../src/PolymarketResultRelay.sol";
import {ResultPayload} from "../src/ResultPayload.sol";
import {MockConditionalTokens} from "./mocks/MockConditionalTokens.sol";
import {MockAxelarGateway, MockAxelarGasService, MockPositionManager} from "./mocks/Mocks.sol";

contract PolymarketResultRelayTest is Test {
    event ResultRelayed(bytes32 indexed marketId, uint8 indexed outcome, bytes payload, address indexed caller);
    event DestinationUpdated(string chain, string address_);

    bytes32 internal constant MARKET = keccak256("market-1");
    bytes32 internal constant MARKET_2 = keccak256("market-2");
    bytes32 internal constant V2_MARKET = 0x01b40ede76aa171c8a3eabdd8d40f17662000000000000000000000000000000;
    string internal constant DEST_CHAIN = "stellar-2026-q1-2";
    string internal constant DEST_ADDR = "CB2JYOOZPHO43R57TC5PXV22QICKIDC5NKRF62BZG2J6JYFUIQPIAYY3";
    uint64 internal constant NOW = 1_700_000_000;
    uint256 internal constant RELAY_GAS = 0.01 ether;

    MockAxelarGateway internal gateway;
    MockAxelarGasService internal gasService;
    MockConditionalTokens internal ctf;
    MockPositionManager internal positionManager;
    PolymarketResultRelay internal relay;

    address internal curator = address(0xC0FFEE);
    address internal alice = address(0xA11CE);

    function setUp() public {
        vm.warp(NOW);
        vm.deal(address(this), 100 ether);
        vm.deal(alice, 100 ether);
        gateway = new MockAxelarGateway();
        gasService = new MockAxelarGasService();
        ctf = new MockConditionalTokens();
        positionManager = new MockPositionManager();

        vm.prank(curator);
        relay = new PolymarketResultRelay(
            address(gateway),
            address(gasService),
            address(ctf),
            address(positionManager),
            DEST_CHAIN,
            DEST_ADDR,
            RELAY_GAS
        );
    }

    function _registerResolved(bytes32 id, uint256 n0, uint256 n1) internal {
        ctf.setCondition(id, 2);
        ctf.setPayout(id, n0, n1);
        vm.prank(curator);
        relay.registerMarket(id, PolymarketResultRelay.PositionSystem.CTF, 2);
    }

    function _registerResolvedN(bytes32 id, uint256[] memory numerators) internal {
        ctf.setCondition(id, numerators.length);
        ctf.setPayouts(id, numerators);
        vm.prank(curator);
        relay.registerMarket(id, PolymarketResultRelay.PositionSystem.CTF, uint8(numerators.length));
    }

    function _payouts(uint256 a, uint256 b, uint256 c) internal pure returns (uint256[] memory p) {
        p = new uint256[](3);
        p[0] = a;
        p[1] = b;
        p[2] = c;
    }

    function _payouts2(uint256 a, uint256 b) internal pure returns (uint256[] memory p) {
        p = new uint256[](2);
        p[0] = a;
        p[1] = b;
    }

    function _registerResolvedRaw(uint256[] memory numerators, uint256 denominator) internal {
        ctf.setCondition(MARKET, numerators.length);
        ctf.setPayoutsRaw(MARKET, numerators, denominator);
        vm.prank(curator);
        relay.registerMarket(MARKET, PolymarketResultRelay.PositionSystem.CTF, uint8(numerators.length));
    }

    // ------------------------------------------------------------------
    // Registration
    // ------------------------------------------------------------------

    function test_Constructor_RevertsOnZeroAddress() public {
        vm.expectRevert(PolymarketResultRelay.ZeroAddress.selector);
        new PolymarketResultRelay(
            address(0),
            address(gasService),
            address(ctf),
            address(positionManager),
            DEST_CHAIN,
            DEST_ADDR,
            RELAY_GAS
        );
    }

    function test_Constructor_RevertsOnEmptyDestination() public {
        vm.expectRevert(PolymarketResultRelay.EmptyDestination.selector);
        new PolymarketResultRelay(
            address(gateway),
            address(gasService),
            address(ctf),
            address(positionManager),
            "",
            DEST_ADDR,
            RELAY_GAS
        );
    }

    function test_Constructor_RevertsOnZeroMinGas() public {
        vm.expectRevert(PolymarketResultRelay.GasRequired.selector);
        new PolymarketResultRelay(
            address(gateway),
            address(gasService),
            address(ctf),
            address(positionManager),
            DEST_CHAIN,
            DEST_ADDR,
            0
        );
    }

    function test_Register_V2_AcceptsPaddedConditionId() public {
        vm.prank(curator);
        relay.registerMarket(V2_MARKET, PolymarketResultRelay.PositionSystem.PositionManagerV2, 2);
        (PolymarketResultRelay.PositionSystem system,, bool registered) = relay.markets(V2_MARKET);
        assertEq(uint8(system), uint8(PolymarketResultRelay.PositionSystem.PositionManagerV2));
        assertTrue(registered);
    }

    function test_Register_V2_RejectsNonPaddedConditionId() public {
        bytes32 bad = V2_MARKET | bytes32(uint256(1));
        vm.prank(curator);
        vm.expectRevert(abi.encodeWithSelector(PolymarketResultRelay.InvalidV2ConditionId.selector, bad));
        relay.registerMarket(bad, PolymarketResultRelay.PositionSystem.PositionManagerV2, 2);
    }

    function test_Register_V2_RevertsWhenNotConfigured() public {
        vm.prank(curator);
        PolymarketResultRelay bare = new PolymarketResultRelay(
            address(gateway),
            address(gasService),
            address(ctf),
            address(0),
            DEST_CHAIN,
            DEST_ADDR,
            RELAY_GAS
        );
        vm.prank(curator);
        vm.expectRevert(PolymarketResultRelay.V2NotConfigured.selector);
        bare.registerMarket(V2_MARKET, PolymarketResultRelay.PositionSystem.PositionManagerV2, 2);
    }

    function test_Register_AcceptsMultiOutcome() public {
        ctf.setCondition(MARKET, 3);
        vm.prank(curator);
        relay.registerMarket(MARKET, PolymarketResultRelay.PositionSystem.CTF, 3);
        (,, bool registered) = relay.markets(MARKET);
        assertTrue(registered);
    }

    function test_Register_RejectsUnsupportedArity() public {
        ctf.setCondition(MARKET, 1);
        vm.prank(curator);
        vm.expectRevert(abi.encodeWithSelector(PolymarketResultRelay.UnsupportedArity.selector, uint8(1)));
        relay.registerMarket(MARKET, PolymarketResultRelay.PositionSystem.CTF, 1);

        ctf.setCondition(MARKET, 33);
        vm.prank(curator);
        vm.expectRevert(abi.encodeWithSelector(PolymarketResultRelay.UnsupportedArity.selector, uint8(33)));
        relay.registerMarket(MARKET, PolymarketResultRelay.PositionSystem.CTF, 33);
    }

    function test_Register_RejectsUnknownCondition() public {
        // No CTF condition set => getOutcomeSlotCount == 0, mimicking a V2 id.
        vm.prank(curator);
        vm.expectRevert(abi.encodeWithSelector(PolymarketResultRelay.MarketNotInCTF.selector, MARKET));
        relay.registerMarket(MARKET, PolymarketResultRelay.PositionSystem.CTF, 2);
    }

    function test_Register_Succeeds() public {
        ctf.setCondition(MARKET, 2);
        vm.prank(curator);
        relay.registerMarket(MARKET, PolymarketResultRelay.PositionSystem.CTF, 2);

        (PolymarketResultRelay.PositionSystem system, uint8 slots, bool registered) = relay.markets(MARKET);
        assertEq(uint8(system), uint8(PolymarketResultRelay.PositionSystem.CTF));
        assertEq(slots, 2);
        assertTrue(registered);
    }

    function test_Register_RevertsNonOwner() public {
        ctf.setCondition(MARKET, 2);
        vm.prank(alice);
        vm.expectRevert(PolymarketResultRelay.NotOwner.selector);
        relay.registerMarket(MARKET, PolymarketResultRelay.PositionSystem.CTF, 2);
    }

    function test_Register_RevertsWhenAlreadyRegistered() public {
        ctf.setCondition(MARKET, 2);
        vm.startPrank(curator);
        relay.registerMarket(MARKET, PolymarketResultRelay.PositionSystem.CTF, 2);
        vm.expectRevert(abi.encodeWithSelector(PolymarketResultRelay.MarketAlreadyRegistered.selector, MARKET));
        relay.registerMarket(MARKET, PolymarketResultRelay.PositionSystem.CTF, 2);
        vm.stopPrank();
    }

    // ------------------------------------------------------------------
    // Relay: happy paths
    // ------------------------------------------------------------------

    function test_Relay_Outcome0() public {
        _registerResolved(MARKET, 1, 0);

        vm.deal(alice, 1 ether);
        vm.prank(alice);
        uint8 outcome = relay.relayResult{value: 0.1 ether}(MARKET);

        assertEq(outcome, 0);
        assertTrue(relay.relayed(MARKET));
        assertEq(gateway.calls(), 1);
        assertEq(gateway.lastChain(), DEST_CHAIN);
        assertEq(gateway.lastAddress(), DEST_ADDR);
        assertEq(gasService.calls(), 1);
        assertEq(gasService.lastRefund(), alice);
        assertEq(gasService.lastValue(), 0.1 ether);
    }

    function test_Relay_Outcome1() public {
        _registerResolved(MARKET, 0, 1);
        uint8 outcome = relay.relayResult{value: RELAY_GAS}(MARKET);
        assertEq(outcome, 1);
        assertEq(relay.relayedOutcome(MARKET), 1);
    }

    function test_Relay_Void() public {
        _registerResolved(MARKET, 1, 1);
        uint8 outcome = relay.relayResult{value: RELAY_GAS}(MARKET);
        assertEq(outcome, ResultPayload.VOID);
        assertEq(relay.relayedOutcome(MARKET), ResultPayload.VOID);
    }

    // ------------------------------------------------------------------
    // Relay: payload
    // ------------------------------------------------------------------

    function test_Relay_PayloadMatchesPackedLayout() public {
        _registerResolved(MARKET, 1, 0);
        relay.relayResult{value: RELAY_GAS}(MARKET);

        bytes memory expected = abi.encodePacked(uint8(2), MARKET, uint8(2), uint8(0), uint64(NOW));
        assertEq(gateway.lastPayload(), expected);
        assertEq(gateway.lastPayload().length, 43);
    }

    // ------------------------------------------------------------------
    // Relay: rejection paths
    // ------------------------------------------------------------------

    function test_Relay_RevertsWhenUnresolved() public {
        ctf.setCondition(MARKET, 2);
        vm.prank(curator);
        relay.registerMarket(MARKET, PolymarketResultRelay.PositionSystem.CTF, 2);

        vm.expectRevert(abi.encodeWithSelector(PolymarketResultRelay.MarketNotResolved.selector, MARKET));
        relay.relayResult{value: RELAY_GAS}(MARKET);
    }

    function test_Relay_RevertsOnAmbiguousPayout() public {
        _registerResolved(MARKET, 1, 2);
        vm.expectRevert(abi.encodeWithSelector(PolymarketResultRelay.AmbiguousPayout.selector, 1, 2, 3));
        relay.relayResult{value: RELAY_GAS}(MARKET);
    }

    function test_Relay_RevertsWhenUnregistered() public {
        _registerResolved(MARKET, 1, 0);
        vm.expectRevert(abi.encodeWithSelector(PolymarketResultRelay.MarketNotRegistered.selector, MARKET_2));
        relay.relayResult{value: RELAY_GAS}(MARKET_2);
    }

    function test_Relay_RevertsOnSecondCallUntilRetryDelay() public {
        _registerResolved(MARKET, 1, 0);
        relay.relayResult{value: RELAY_GAS}(MARKET);
        uint64 retryAt = relay.relayedAt(MARKET) + relay.RETRY_DELAY();
        vm.expectRevert(
            abi.encodeWithSelector(PolymarketResultRelay.RetryTooSoon.selector, MARKET, retryAt)
        );
        relay.relayResult{value: RELAY_GAS}(MARKET);

        // A failed Axelar delivery must be retryable by anyone after the delay.
        vm.warp(retryAt);
        relay.relayResult{value: RELAY_GAS}(MARKET);
        assertEq(relay.relayedAt(MARKET), retryAt);
    }

    function test_Relay_RevertsOnZeroGas() public {
        _registerResolved(MARKET, 1, 0);
        vm.expectRevert(PolymarketResultRelay.GasRequired.selector);
        relay.relayResult(MARKET);
    }

    function test_Relay_RevertsBelowMinGas() public {
        _registerResolved(MARKET, 1, 0);
        vm.prank(curator);
        relay.setMinGas(0.05 ether);
        vm.expectRevert(abi.encodeWithSelector(PolymarketResultRelay.InsufficientGas.selector, 0.05 ether, RELAY_GAS));
        relay.relayResult{value: RELAY_GAS}(MARKET);
    }

    function test_Relay_RevertsWhenPaused() public {
        _registerResolved(MARKET, 1, 0);
        vm.prank(curator);
        relay.setPaused(true);
        vm.expectRevert(PolymarketResultRelay.Paused.selector);
        relay.relayResult{value: RELAY_GAS}(MARKET);
    }

    function test_Relay_EmitsEvent() public {
        _registerResolved(MARKET, 1, 0);
        bytes memory expectedPayload = abi.encodePacked(uint8(2), MARKET, uint8(2), uint8(0), uint64(NOW));

        vm.expectEmit(true, true, true, true);
        emit ResultRelayed(MARKET, 0, expectedPayload, address(this));
        relay.relayResult{value: RELAY_GAS}(MARKET);
    }

    // ------------------------------------------------------------------
    // Admin
    // ------------------------------------------------------------------

    function test_ProposeDestination_ThenExecute() public {
        vm.startPrank(curator);
        relay.proposeDestination("stellar", "CABC");
        assertEq(relay.pendingChain(), "stellar");
        assertEq(relay.pendingAddress(), "CABC");
        assertEq(relay.destinationEta(), uint64(NOW) + relay.DESTINATION_DELAY());

        vm.warp(NOW + relay.DESTINATION_DELAY());
        vm.expectEmit(true, true, true, true);
        emit DestinationUpdated("stellar", "CABC");
        relay.executeDestination();
        vm.stopPrank();

        assertEq(relay.destinationChain(), "stellar");
        assertEq(relay.destinationAddress(), "CABC");
        assertEq(relay.destinationEta(), 0);
    }

    function test_ExecuteDestination_RevertsBeforeDelay() public {
        vm.startPrank(curator);
        relay.proposeDestination("stellar", "CABC");
        vm.expectRevert(
            abi.encodeWithSelector(
                PolymarketResultRelay.TimelockNotElapsed.selector, uint64(NOW) + relay.DESTINATION_DELAY()
            )
        );
        relay.executeDestination();
        vm.stopPrank();
    }

    function test_ProposeDestination_OnlyOwner() public {
        vm.prank(alice);
        vm.expectRevert(PolymarketResultRelay.NotOwner.selector);
        relay.proposeDestination("stellar", "CABC");
    }

    function test_CancelDestination() public {
        vm.startPrank(curator);
        relay.proposeDestination("stellar", "CABC");
        relay.cancelDestination();
        assertEq(relay.destinationEta(), 0);
        vm.expectRevert(PolymarketResultRelay.NoPendingDestination.selector);
        relay.executeDestination();
        vm.stopPrank();
    }

    function test_TransferOwnership_TwoStep() public {
        vm.prank(curator);
        relay.transferOwnership(alice);
        assertEq(relay.owner(), curator);
        assertEq(relay.pendingOwner(), alice);

        vm.prank(alice);
        relay.acceptOwnership();
        assertEq(relay.owner(), alice);
        assertEq(relay.pendingOwner(), address(0));
    }

    function test_AcceptOwnership_OnlyPending() public {
        vm.prank(alice);
        vm.expectRevert(PolymarketResultRelay.NotPendingOwner.selector);
        relay.acceptOwnership();
    }

    function test_TransferOwnership_RevertsZero() public {
        vm.prank(curator);
        vm.expectRevert(PolymarketResultRelay.ZeroAddress.selector);
        relay.transferOwnership(address(0));
    }

    function test_TransferOwnership_OnlyOwner() public {
        vm.prank(alice);
        vm.expectRevert(PolymarketResultRelay.NotOwner.selector);
        relay.transferOwnership(alice);
    }

    function test_Encode_GoldenVector_MatchRustDecoder() public pure {
        // Must equal the hand-built byte vector decoded by the Rust test
        // `test_decode_matches_solidity_golden_vector`.
        bytes32 mid = bytes32(0x1111111111111111111111111111111111111111111111111111111111111111);
        bytes memory expected = hex"02" hex"1111111111111111111111111111111111111111111111111111111111111111" hex"02"
            hex"01" hex"00000000000003e8";
        assertEq(ResultPayload.encode(mid, 1, 1000), expected);
    }

    // ------------------------------------------------------------------
    // Multi-outcome CTF
    // ------------------------------------------------------------------

    function test_Relay_MultiOutcomeWinner() public {
        _registerResolvedN(MARKET, _payouts(0, 0, 1));
        uint8 outcome = relay.relayResult{value: RELAY_GAS}(MARKET);
        assertEq(outcome, 2);
        assertEq(relay.relayedOutcome(MARKET), 2);
        bytes memory expected = abi.encodePacked(uint8(2), MARKET, uint8(3), uint8(2), uint64(NOW));
        assertEq(gateway.lastPayload(), expected);
    }

    function test_Relay_MultiOutcomeVoid() public {
        _registerResolvedN(MARKET, _payouts(1, 1, 1));
        uint8 outcome = relay.relayResult{value: RELAY_GAS}(MARKET);
        assertEq(outcome, ResultPayload.VOID);
    }

    function test_Relay_BinaryEqualPayoutsMustBeVoid() public {
        ctf.setCondition(MARKET, 2);
        ctf.setPayoutsRaw(MARKET, _payouts2(1, 1), 4);
        vm.prank(curator);
        relay.registerMarket(MARKET, PolymarketResultRelay.PositionSystem.CTF, 2);

        vm.expectRevert(abi.encodeWithSelector(PolymarketResultRelay.AmbiguousPayout.selector, 1, 1, 4));
        relay.relayResult{value: RELAY_GAS}(MARKET);
    }

    function test_Relay_MultiOutcomeEqualPayoutsMustBeVoid() public {
        _registerResolvedRaw(_payouts(1, 1, 1), 4);
        vm.expectRevert(abi.encodeWithSelector(PolymarketResultRelay.AmbiguousMultiPayout.selector, 4, 3));
        relay.relayResult{value: RELAY_GAS}(MARKET);
    }

    function test_Relay_MultiOutcomeAmbiguous() public {
        _registerResolvedN(MARKET, _payouts(1, 2, 0));
        vm.expectRevert(abi.encodeWithSelector(PolymarketResultRelay.AmbiguousMultiPayout.selector, 3, 3));
        relay.relayResult{value: RELAY_GAS}(MARKET);
    }

    // ------------------------------------------------------------------
    // V2 resolution
    // ------------------------------------------------------------------

    function _registerV2(uint256 payout0, uint256 payout1) internal {
        positionManager.setPayout(uint256(V2_MARKET), payout0);
        positionManager.setPayout(uint256(V2_MARKET) | 1, payout1);
        vm.prank(curator);
        relay.registerMarket(V2_MARKET, PolymarketResultRelay.PositionSystem.PositionManagerV2, 2);
    }

    function test_Relay_V2_Outcome0() public {
        _registerV2(1e6, 0);
        uint8 outcome = relay.relayResult{value: RELAY_GAS}(V2_MARKET);
        assertEq(outcome, 0);
        assertEq(gateway.lastPayload(), ResultPayload.encode(V2_MARKET, 0, uint64(NOW)));
    }

    function test_Relay_V2_Outcome1() public {
        _registerV2(0, 1e6);
        uint8 outcome = relay.relayResult{value: RELAY_GAS}(V2_MARKET);
        assertEq(outcome, 1);
        assertEq(gateway.lastPayload(), ResultPayload.encode(V2_MARKET, 1, uint64(NOW)));
    }

    function test_Relay_V2_Void() public {
        _registerV2(500_000, 500_000);
        uint8 outcome = relay.relayResult{value: RELAY_GAS}(V2_MARKET);
        assertEq(outcome, ResultPayload.VOID);
    }

    function test_Relay_V2_UnresolvedReverts() public {
        positionManager.setRevertOnPayout(true);
        vm.prank(curator);
        relay.registerMarket(V2_MARKET, PolymarketResultRelay.PositionSystem.PositionManagerV2, 2);
        vm.expectRevert(abi.encodeWithSelector(PolymarketResultRelay.MarketNotResolved.selector, V2_MARKET));
        relay.relayResult{value: RELAY_GAS}(V2_MARKET);
    }

    function test_Relay_V2_ZeroPayoutsRevert() public {
        _registerV2(0, 0);
        vm.expectRevert(abi.encodeWithSelector(PolymarketResultRelay.MarketNotResolved.selector, V2_MARKET));
        relay.relayResult{value: RELAY_GAS}(V2_MARKET);
    }

    function test_Relay_V2_AmbiguousReverts() public {
        _registerV2(1e6, 1e6);
        vm.expectRevert(
            abi.encodeWithSelector(
                PolymarketResultRelay.AmbiguousPayout.selector, uint256(1e6), uint256(1e6), uint256(1e6)
            )
        );
        relay.relayResult{value: RELAY_GAS}(V2_MARKET);
    }
}
