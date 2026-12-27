// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

contract MockConditionalTokens {
    struct Cond {
        uint256 slotCount;
        uint256 denominator;
        uint256[] numerators;
    }

    mapping(bytes32 => Cond) internal conds;

    function setCondition(bytes32 id, uint256 slotCount) external {
        conds[id].slotCount = slotCount;
    }

    function setPayout(bytes32 id, uint256 n0, uint256 n1) external {
        uint256[] memory nums = new uint256[](2);
        nums[0] = n0;
        nums[1] = n1;
        setPayouts(id, nums);
    }

    function setPayouts(bytes32 id, uint256[] memory numerators) public {
        uint256 sum;
        for (uint256 i; i < numerators.length; i++) {
            sum += numerators[i];
        }
        setPayoutsRaw(id, numerators, sum);
    }

    function setPayoutsRaw(bytes32 id, uint256[] memory numerators, uint256 denominator) public {
        Cond storage c = conds[id];
        c.numerators = numerators;
        c.denominator = denominator;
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
        return c.numerators[index];
    }
}
