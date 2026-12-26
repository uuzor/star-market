// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

interface IPositionManager {
    /// @notice pUSD payout (6 decimals) for `amount` shares of `positionId`.
    /// @dev Reverts while the condition is unresolved.
    function getPayout(uint256 positionId, uint256 amount) external view returns (uint256);
}
