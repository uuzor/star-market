// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

contract MockAxelarGateway {
    string public lastChain;
    string public lastAddress;
    bytes public lastPayload;
    uint256 public calls;

    function callContract(string calldata destinationChain, string calldata destinationAddress, bytes calldata payload)
        external
    {
        lastChain = destinationChain;
        lastAddress = destinationAddress;
        lastPayload = payload;
        calls += 1;
    }
}

contract MockAxelarGasService {
    address public lastSender;
    string public lastChain;
    string public lastAddress;
    bytes public lastPayload;
    address public lastRefund;
    uint256 public lastValue;
    uint256 public calls;

    function payNativeGasForContractCall(
        address sender,
        string calldata destinationChain,
        string calldata destinationAddress,
        bytes calldata payload,
        address refundAddress
    ) external payable {
        lastSender = sender;
        lastChain = destinationChain;
        lastAddress = destinationAddress;
        lastPayload = payload;
        lastRefund = refundAddress;
        lastValue = msg.value;
        calls += 1;
    }
}

contract MockPositionManager {
    mapping(uint256 => uint256) public payout;
    bool public revertOnPayout;

    function setPayout(uint256 positionId, uint256 amount) external {
        payout[positionId] = amount;
    }

    function setRevertOnPayout(bool v) external {
        revertOnPayout = v;
    }

    function getPayout(uint256 positionId, uint256) external view returns (uint256) {
        require(!revertOnPayout, "unresolved");
        return payout[positionId];
    }
}
