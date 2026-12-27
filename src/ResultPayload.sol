// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

/// @title ResultPayload
/// @notice Versioned wire format for a resolved Polymarket market, sent over Axelar
///         GMP from Polygon to the Stellar market contract.
/// @dev Fixed 43-byte big-endian layout with no ABI envelope. The Stellar receiver
///      decodes these exact offsets, so this library and
///      `stellar/contracts/prediction-market/src/lib.rs::decode_payload` must stay in
///      lockstep. Bump VERSION on any layout change.
///
///      offset  size  field
///      0       1     version            (== VERSION)
///      1       32    market_id          (Polymarket CTF conditionId)
///      33      1     outcome_count      (2..32)
///      34      1     winning_outcome    (0..outcome_count-1, or VOID)
///      35      8     resolved_at        (unix seconds, big-endian)
library ResultPayload {
    uint8 internal constant VERSION = 2;
    uint256 internal constant LENGTH = 43;
    uint8 internal constant MIN_OUTCOME_COUNT = 2;
    uint8 internal constant MAX_OUTCOME_COUNT = 32;
    uint8 internal constant BINARY_OUTCOME_COUNT = 2;

    /// @notice Sentinel winning outcome meaning "no outcome won; refund".
    uint8 internal constant VOID = 0xFF;

    error InvalidOutcome(uint8 outcome);
    error InvalidOutcomeCount(uint8 outcomeCount);

    function encode(bytes32 marketId, uint8 outcomeCount, uint8 winningOutcome, uint64 resolvedAt)
        internal
        pure
        returns (bytes memory)
    {
        if (outcomeCount < MIN_OUTCOME_COUNT || outcomeCount > MAX_OUTCOME_COUNT) {
            revert InvalidOutcomeCount(outcomeCount);
        }
        if (winningOutcome != VOID && winningOutcome >= outcomeCount) {
            revert InvalidOutcome(winningOutcome);
        }
        return abi.encodePacked(VERSION, marketId, outcomeCount, winningOutcome, resolvedAt);
    }

    /// @notice Binary compatibility helper.
    function encode(bytes32 marketId, uint8 winningOutcome, uint64 resolvedAt) internal pure returns (bytes memory) {
        return encode(marketId, BINARY_OUTCOME_COUNT, winningOutcome, resolvedAt);
    }
}
