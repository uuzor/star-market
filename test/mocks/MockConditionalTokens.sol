// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

contract MockConditionalTokens {
    struct Cond {
        uint256 slotCount;
        uint256 denominator;
        uint256 n0;
        uint256 n1;
    }

    mapping(bytes32 => Cond) internal conds;

    function setCondition(bytes32 id, uint256 slotCount) external {
        conds[id].slotCount = slotCount;
    }

    /// @dev Sets numerators and derives denominator = n0 + n1 (unresolved => both 0).
    function setPayout(bytes32 id, uint256 n0, uint256 n1) external {
        Cond storage c = conds[id];
        c.n0 = n0;
        c.n1 = n1;
        c.denominator = n0 + n1;
    }

    function getOutcomeSlotCount(bytes32 id) external view returns (uint256) {
        return conds[id].slotCount;
    }

    function payoutDenominator(bytes32 id) external view returns (uint256) {
        return conds[id].denominator;
    }

    function payoutNumerators(bytes32 id, uint256 index) external view returns (uint256) {
        Cond storage c = conds[id];
        require(index < c.slotCount, "index out of range");
        return index == 0 ? c.n0 : c.n1;
    }
}
