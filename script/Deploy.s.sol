// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Script, console2} from "forge-std/Script.sol";
import {PolymarketResultRelay} from "../src/PolymarketResultRelay.sol";
import {MockConditionalTokens} from "../test/mocks/MockConditionalTokens.sol";

/// @notice Deploy the Polygon result relay.
/// @dev Env:
///   PRIVATE_KEY      deployer key (broadcast)
///   DEST_CHAIN       Axelar destination chain name, e.g. stellar-2026-q1-2
///   DEST_ADDRESS     Stellar settlement contract (C...) string
///   AXELAR_GATEWAY   optional override
///   AXELAR_GAS_SERVICE optional override
///   CTF              optional override (required on Amoy, which has no Polymarket CTF)
///   POSITION_MANAGER optional override (V2; zero disables V2 registration)
contract Deploy is Script {
    function run() external returns (PolymarketResultRelay relay) {
        uint256 pk = vm.envUint("PRIVATE_KEY");
        string memory destChain = vm.envString("DEST_CHAIN");
        string memory destAddress = vm.envString("DEST_ADDRESS");

        (address gateway, address gasService, address defaultCtf, address defaultPositionManager) =
            _defaults(block.chainid);
        gateway = vm.envOr("AXELAR_GATEWAY", gateway);
        gasService = vm.envOr("AXELAR_GAS_SERVICE", gasService);
        address ctf = vm.envOr("CTF", defaultCtf);
        address positionManager = vm.envOr("POSITION_MANAGER", defaultPositionManager);
        require(ctf != address(0), "CTF address required on this chain (no Polymarket CTF here)");

        vm.startBroadcast(pk);
        relay = new PolymarketResultRelay(gateway, gasService, ctf, positionManager, destChain, destAddress);
        // Configure a defensible minimum Axelar gas so the relay cannot be
        // triggered with an effectively unfunded (zero-value) message. The
        // constructor leaves minGas at zero, so a post-deployment configuration
        // transaction is required to make the GasRequired/InsufficientGas checks
        // meaningful.
        uint256 minGas = 1_000_000_000_000_000; // 0.001 ETH
        relay.setMinGas(minGas);
        vm.stopBroadcast();

        console2.log("Chain ID      :", block.chainid);
        console2.log("Gateway       :", gateway);
        console2.log("Gas service   :", gasService);
        console2.log("CTF           :", ctf);
        console2.log("PositionManager:", positionManager);
        console2.log("Dest chain    :", destChain);
        console2.log("Dest address  :", destAddress);
        console2.log("Relay deployed:", address(relay));
    }

    function _defaults(uint256 chainId)
        internal
        pure
        returns (address gateway, address gasService, address ctf, address positionManager)
    {
        if (chainId == 137) {
            // Polygon mainnet
            return (
                0x6f015F16De9fC8791b234eF68D486d2bF203FBA8,
                0x2d5d7d31F671F86C782533cc367F14109a082712,
                0x4D97DCd97eC945f40cF65F87097ACe5EA0476045,
                0x006F54F7f9A22e0000CC2AB60031000000ae9fEF
            );
        }
        if (chainId == 80002) {
            // Polygon Amoy: Axelar addresses known, but Polymarket CTF/PM are mainnet-only.
            return (
                0xe432150cce91c13a887f7D836923d5597adD8E31,
                0xbE406F0189A0B4cf3A05C286473D23791Dd44Cc6,
                address(0),
                address(0)
            );
        }
        revert("unsupported chain: set addresses via env");
    }
}

/// @notice Testnet helper: deploy a CTF-compatible contract on Amoy so the relay
///         can be exercised end-to-end without Polymarket. Records payouts via
///         `setPayout`, mirroring ConditionalTokens semantics.
contract DeployMockCtf is Script {
    function run() external returns (MockConditionalTokens ctf) {
        uint256 pk = vm.envUint("PRIVATE_KEY");
        vm.startBroadcast(pk);
        ctf = new MockConditionalTokens();
        vm.stopBroadcast();
        console2.log("MockConditionalTokens:", address(ctf));
    }
}
