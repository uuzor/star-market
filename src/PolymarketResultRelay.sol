// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {IAxelarGateway} from "./interfaces/IAxelarGateway.sol";
import {IAxelarGasService} from "./interfaces/IAxelarGasService.sol";
import {IConditionalTokens} from "./interfaces/IConditionalTokens.sol";
import {IPositionManager} from "./interfaces/IPositionManager.sol";
import {ResultPayload} from "./ResultPayload.sol";

/// @title PolymarketResultRelay
/// @notice On Polygon, reads a resolved Polymarket market's final on-chain
///         result from Conditional Tokens and relays it to a settlement contract
///         on Stellar over Axelar GMP.
/// @dev Trust model:
///      - Registration is curator-gated (direct CTF markets, 2..32 outcomes).
///      - Relaying is permissionless once resolved; the caller pays Axelar gas.
///      - The result is read directly from CTF, so no off-chain input is trusted.
///      - Owner actions that redirect funds or ownership are delayed/two-step.
///
///      Scope: direct CTF conditions with 2..32 outcomes. Polymarket V2
///      PositionManager markets remain binary-only.
contract PolymarketResultRelay {
    enum PositionSystem {
        CTF,
        PositionManagerV2
    }

    struct Market {
        PositionSystem system;
        uint8 outcomeSlotCount;
        bool registered;
    }

    uint64 public constant DESTINATION_DELAY = 2 days;
    uint64 public constant RETRY_DELAY = 1 hours;
    uint256 private constant V2_PAYOUT_UNIT = 1e6;

    IAxelarGateway public immutable gateway;
    IAxelarGasService public immutable gasService;
    IConditionalTokens public immutable conditionalTokens;
    IPositionManager public immutable positionManager;

    address public owner;
    address public pendingOwner;
    string public destinationChain;
    string public destinationAddress;

    bool public paused;
    uint256 public minGas;

    string public pendingChain;
    string public pendingAddress;
    uint64 public destinationEta;

    mapping(bytes32 => Market) public markets;
    mapping(bytes32 => bool) public relayed;
    mapping(bytes32 => uint64) public relayedAt;
    mapping(bytes32 => uint8) public relayedOutcome;

    event MarketRegistered(bytes32 indexed marketId, PositionSystem system, uint8 outcomeSlotCount);
    event ResultRelayed(bytes32 indexed marketId, uint8 indexed outcome, bytes payload, address indexed caller);
    event DestinationProposed(string chain, string address_, uint64 eta);
    event DestinationUpdated(string chain, string address_);
    event DestinationCancelled();
    event PausedSet(bool paused);
    event MinGasSet(uint256 minGas);
    event OwnershipTransferStarted(address indexed previousOwner, address indexed newOwner);
    event OwnershipTransferred(address indexed previousOwner, address indexed newOwner);

    error NotOwner();
    error NotPendingOwner();
    error ZeroAddress();
    error EmptyDestination();
    error NoPendingDestination();
    error TimelockNotElapsed(uint64 eta);
    error Paused();
    error GasRequired();
    error InsufficientGas(uint256 required, uint256 supplied);
    error NotSupportedSystem(PositionSystem system);
    error UnsupportedArity(uint8 slotCount);
    error MarketNotInCTF(bytes32 marketId);
    error MarketAlreadyRegistered(bytes32 marketId);
    error MarketNotRegistered(bytes32 marketId);
    error RetryTooSoon(bytes32 marketId, uint64 retryAt);
    error MarketNotResolved(bytes32 marketId);
    error V2NotConfigured();
    error InvalidV2ConditionId(bytes32 marketId);
    error AmbiguousPayout(uint256 n0, uint256 n1, uint256 denominator);
    error AmbiguousMultiPayout(uint256 denominator, uint8 outcomeCount);

    modifier onlyOwner() {
        if (msg.sender != owner) revert NotOwner();
        _;
    }

    constructor(
        address gateway_,
        address gasService_,
        address conditionalTokens_,
        address positionManager_,
        string memory destinationChain_,
        string memory destinationAddress_,
        uint256 minGas_
    ) {
        if (gateway_ == address(0) || gasService_ == address(0) || conditionalTokens_ == address(0)) {
            revert ZeroAddress();
        }
        if (bytes(destinationChain_).length == 0 || bytes(destinationAddress_).length == 0) {
            revert EmptyDestination();
        }
        if (minGas_ == 0) revert GasRequired();
        gateway = IAxelarGateway(gateway_);
        gasService = IAxelarGasService(gasService_);
        conditionalTokens = IConditionalTokens(conditionalTokens_);
        positionManager = IPositionManager(positionManager_);
        owner = msg.sender;
        destinationChain = destinationChain_;
        destinationAddress = destinationAddress_;
        minGas = minGas_;
        emit OwnershipTransferred(address(0), msg.sender);
        emit MinGasSet(minGas_);
    }

    // ---------------------------------------------------------------------
    // Curator
    // ---------------------------------------------------------------------

    /// @notice Register a verified direct CTF condition with 2..32 outcomes.
    ///         V2 PositionManager markets remain binary-only.
    function registerMarket(bytes32 marketId, PositionSystem system, uint8 outcomeSlotCount) external onlyOwner {
        if (outcomeSlotCount < ResultPayload.MIN_OUTCOME_COUNT || outcomeSlotCount > ResultPayload.MAX_OUTCOME_COUNT) {
            revert UnsupportedArity(outcomeSlotCount);
        }
        if (system == PositionSystem.CTF) {
            if (conditionalTokens.getOutcomeSlotCount(marketId) != outcomeSlotCount) {
                revert MarketNotInCTF(marketId);
            }
        } else if (system == PositionSystem.PositionManagerV2) {
            if (outcomeSlotCount != ResultPayload.BINARY_OUTCOME_COUNT) revert UnsupportedArity(outcomeSlotCount);
            if (address(positionManager) == address(0)) revert V2NotConfigured();
            // V2 condition IDs are bytes31 with a zero low byte; position IDs are
            // conditionId (outcome 0) and conditionId | 1 (outcome 1).
            if (uint256(marketId) & 0xff != 0) revert InvalidV2ConditionId(marketId);
        } else {
            revert NotSupportedSystem(system);
        }
        if (markets[marketId].registered) revert MarketAlreadyRegistered(marketId);

        markets[marketId] = Market({system: system, outcomeSlotCount: outcomeSlotCount, registered: true});
        emit MarketRegistered(marketId, system, outcomeSlotCount);
    }

    /// @notice Propose a new Axelar destination. Takes effect after DESTINATION_DELAY.
    function proposeDestination(string calldata chain, string calldata address_) external onlyOwner {
        if (bytes(chain).length == 0 || bytes(address_).length == 0) revert EmptyDestination();
        pendingChain = chain;
        pendingAddress = address_;
        destinationEta = uint64(block.timestamp) + DESTINATION_DELAY;
        emit DestinationProposed(chain, address_, destinationEta);
    }

    function executeDestination() external onlyOwner {
        if (destinationEta == 0) revert NoPendingDestination();
        if (block.timestamp < destinationEta) revert TimelockNotElapsed(destinationEta);

        destinationChain = pendingChain;
        destinationAddress = pendingAddress;
        emit DestinationUpdated(pendingChain, pendingAddress);
        _clearPendingDestination();
    }

    function cancelDestination() external onlyOwner {
        if (destinationEta == 0) revert NoPendingDestination();
        _clearPendingDestination();
        emit DestinationCancelled();
    }

    /// @notice Start a two-step ownership transfer. The new owner must accept.
    function transferOwnership(address newOwner) external onlyOwner {
        if (newOwner == address(0)) revert ZeroAddress();
        pendingOwner = newOwner;
        emit OwnershipTransferStarted(owner, newOwner);
    }

    function acceptOwnership() external {
        if (msg.sender != pendingOwner) revert NotPendingOwner();
        address previous = owner;
        owner = pendingOwner;
        pendingOwner = address(0);
        emit OwnershipTransferred(previous, owner);
    }

    function cancelOwnershipTransfer() external onlyOwner {
        pendingOwner = address(0);
    }

    function setPaused(bool paused_) external onlyOwner {
        paused = paused_;
        emit PausedSet(paused_);
    }

    function setMinGas(uint256 minGas_) external onlyOwner {
        if (minGas_ == 0) revert GasRequired();
        minGas = minGas_;
        emit MinGasSet(minGas_);
    }

    // ---------------------------------------------------------------------
    // Permissionless relay
    // ---------------------------------------------------------------------

    /// @notice Read the resolved result and send it to Stellar over Axelar.
    ///         Callable by anyone once resolved. `msg.value` must cover Axelar
    ///         gas; a zero-value call would set `relayed` without delivering.
    function relayResult(bytes32 marketId) external payable returns (uint8 outcome) {
        if (paused) revert Paused();
        if (!markets[marketId].registered) revert MarketNotRegistered(marketId);
        if (relayed[marketId]) {
            uint64 retryAt = relayedAt[marketId] + RETRY_DELAY;
            if (block.timestamp < retryAt) revert RetryTooSoon(marketId, retryAt);
        }
        if (msg.value == 0) revert GasRequired();
        if (msg.value < minGas) revert InsufficientGas(minGas, msg.value);

        uint8 outcomeCount = markets[marketId].outcomeSlotCount;
        outcome = _resolve(marketId, outcomeCount);
        bytes memory payload = ResultPayload.encode(marketId, outcomeCount, outcome, uint64(block.timestamp));

        // Keep a retry window open: Axelar can accept the gateway call but fail
        // to deliver it. A later caller can resend after RETRY_DELAY; the
        // Stellar contract rejects the duplicate once the first result lands.
        relayed[marketId] = true;
        relayedAt[marketId] = uint64(block.timestamp);
        relayedOutcome[marketId] = outcome;

        gasService.payNativeGasForContractCall{value: msg.value}(
            address(this), destinationChain, destinationAddress, payload, msg.sender
        );
        gateway.callContract(destinationChain, destinationAddress, payload);

        emit ResultRelayed(marketId, outcome, payload, msg.sender);
    }

    function _clearPendingDestination() private {
        delete pendingChain;
        delete pendingAddress;
        destinationEta = 0;
    }

    /// @dev V2 payout per 1e6 shares; 1e6 is one full winner, equal halves are void.
    function _resolveV2(bytes32 marketId) internal view returns (uint8) {
        uint256 position0 = uint256(marketId);
        uint256 position1 = position0 | 1;
        uint256 payout0;
        uint256 payout1;

        try positionManager.getPayout(position0, V2_PAYOUT_UNIT) returns (uint256 p) {
            payout0 = p;
        } catch {
            revert MarketNotResolved(marketId);
        }
        try positionManager.getPayout(position1, V2_PAYOUT_UNIT) returns (uint256 p) {
            payout1 = p;
        } catch {
            revert MarketNotResolved(marketId);
        }

        if (payout0 == 0 && payout1 == 0) revert MarketNotResolved(marketId);
        if (payout0 == V2_PAYOUT_UNIT && payout1 == 0) return 0;
        if (payout1 == V2_PAYOUT_UNIT && payout0 == 0) return 1;
        if (payout0 == payout1 && payout0 + payout1 == V2_PAYOUT_UNIT) return ResultPayload.VOID;
        revert AmbiguousPayout(payout0, payout1, V2_PAYOUT_UNIT);
    }

    /// @dev Reads the final payout. Only a single full winner or an equal
    ///      (void) split is accepted; any partial split is rejected.
    function _resolve(bytes32 marketId, uint8 outcomeCount) internal view returns (uint8) {
        if (markets[marketId].system == PositionSystem.PositionManagerV2) {
            return _resolveV2(marketId);
        }
        uint256 denominator = conditionalTokens.payoutDenominator(marketId);
        if (denominator == 0) revert MarketNotResolved(marketId);

        if (outcomeCount == ResultPayload.BINARY_OUTCOME_COUNT) {
            uint256 n0 = conditionalTokens.payoutNumerators(marketId, 0);
            uint256 n1 = conditionalTokens.payoutNumerators(marketId, 1);
            if (n0 == denominator && n1 == 0) return 0;
            if (n1 == denominator && n0 == 0) return 1;
            if (n0 == n1) {
                if (n0 == 0 || n0 + n1 != denominator) {
                    revert AmbiguousPayout(n0, n1, denominator);
                }
                return ResultPayload.VOID;
            }
            revert AmbiguousPayout(n0, n1, denominator);
        }

        uint256 winner = type(uint256).max;
        uint256 first;
        bool equal = true;
        bool hasPartial;
        for (uint8 i; i < outcomeCount; i++) {
            uint256 n = conditionalTokens.payoutNumerators(marketId, i);
            if (i == 0) first = n;
            if (n != first) equal = false;
            if (n == denominator) {
                if (winner != type(uint256).max) revert AmbiguousMultiPayout(denominator, outcomeCount);
                winner = i;
            } else if (n != 0) {
                hasPartial = true;
            }
        }
        if (equal) {
            if (first == 0 || denominator % outcomeCount != 0 || first != denominator / outcomeCount) {
                revert AmbiguousMultiPayout(denominator, outcomeCount);
            }
            return ResultPayload.VOID;
        }
        if (hasPartial) revert AmbiguousMultiPayout(denominator, outcomeCount);
        if (winner != type(uint256).max) return uint8(winner);
        revert AmbiguousMultiPayout(denominator, outcomeCount);
    }
}
