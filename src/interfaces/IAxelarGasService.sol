// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

/// @notice Subset of Axelar's EVM Gas Service.
/// @dev Polygon mainnet gas service: 0x2d5d7d31F671F86C782533cc367F14109a082712
///      Polygon Amoy gas service:     0xbE406F0189A0B4cf3A05C286473D23791Dd44Cc6
interface IAxelarGasService {
    function payNativeGasForContractCall(
        address sender,
        string calldata destinationChain,
        string calldata destinationAddress,
        bytes calldata payload,
        address refundAddress
    ) external payable;
}
