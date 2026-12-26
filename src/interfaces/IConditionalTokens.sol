// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

/// @notice Subset of Gnosis Conditional Tokens (CTF) used by Polymarket.
/// @dev Polymarket CTF on Polygon: 0x4D97DCd97eC945f40cF65F87097ACe5EA0476045
///
///      This is the "CTF" position system. Polymarket's newer V2 system stores
///      balances in PositionManager (0x006F54F7f9A22e0000CC2AB60031000000ae9fEF)
///      and does not expose payoutNumerators here, so V2 markets resolve to
///      getOutcomeSlotCount == 0 and are rejected by the relay.
interface IConditionalTokens {
    /// @dev Returns 0 for a condition that was never prepared in this CTF.
    function getOutcomeSlotCount(bytes32 conditionId) external view returns (uint256);

    /// @dev 0 while unresolved; non-zero once the oracle reports a payout.
    function payoutDenominator(bytes32 conditionId) external view returns (uint256);

    /// @dev Reverts if `index` >= outcome slot count.
    function payoutNumerators(bytes32 conditionId, uint256 index) external view returns (uint256);
}
