// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

/// @notice Subset of Axelar's EVM Gateway used to dispatch a GMP message.
/// @dev Polygon mainnet gateway: 0x6f015F16De9fC8791b234eF68D486d2bF203FBA8
///      Polygon Amoy gateway:     0xe432150cce91c13a887f7D836923d5597adD8E31
interface IAxelarGateway {
    function callContract(
        string calldata destinationChain,
        string calldata destinationContractAddress,
        bytes calldata payload
    ) external;
}
