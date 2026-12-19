// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

/**
 * @title SplitChain
 * @notice Minimal on-chain debt registry and ETH settlement contract for the
 *         SplitChain Telegram expense-splitting bot on Base Sepolia.
 * @dev The bot's owner address creates debts calculated off-chain. Only the
 *      designated debtor can settle a debt by sending the exact ETH amount.
 */
contract SplitChain is Ownable, ReentrancyGuard {
    struct Debt {
        bytes32 groupId;
        address debtor;
        address creditor;
        uint256 amount;
        bool settled;
    }

    /// @notice Sequential ID assigned to the next created debt (starts at 1).
    uint256 public nextDebtId = 1;

    /// @notice Mapping from debtId to its Debt record.
    mapping(uint256 debtId => Debt) public debts;

    event DebtCreated(
        uint256 indexed debtId,
        bytes32 indexed groupId,
        address indexed debtor,
        address creditor,
        uint256 amount
    );

    event Settled(
        uint256 indexed debtId,
        address indexed debtor,
        address indexed creditor,
        uint256 amount
    );

    error InvalidAddress();
    error InvalidAmount();
    error SameDebtorAndCreditor();
    error DebtNotFound(uint256 debtId);
    error AlreadySettled(uint256 debtId);
    error UnauthorizedPayer(address caller, address expectedDebtor);
    error IncorrectAmount(uint256 sent, uint256 expected);
    error TransferFailed();

    constructor(address initialOwner) Ownable(initialOwner) {
        if (initialOwner == address(0)) revert InvalidAddress();
    }

    /**
     * @notice Record a new settleable debt on-chain. Callable by the bot owner only.
     * @param groupId Deterministic identifier for the Telegram group (e.g. keccak256 hash).
     * @param debtor Address that must pay the debt.
     * @param creditor Address that receives the ETH upon settlement.
     * @param amount Exact settlement amount in wei.
     * @return debtId Newly assigned unique debt ID.
     */
    function createDebt(
        bytes32 groupId,
        address debtor,
        address creditor,
        uint256 amount
    ) external onlyOwner returns (uint256 debtId) {
        if (debtor == address(0) || creditor == address(0)) revert InvalidAddress();
        if (debtor == creditor) revert SameDebtorAndCreditor();
        if (amount == 0) revert InvalidAmount();

        debtId = nextDebtId++;
        debts[debtId] = Debt({
            groupId: groupId,
            debtor: debtor,
            creditor: creditor,
            amount: amount,
            settled: false
        });

        emit DebtCreated(debtId, groupId, debtor, creditor, amount);
    }

    /**
     * @notice Settle an existing debt by forwarding the exact ETH amount to the creditor.
     * @param debtId ID of the debt to settle.
     */
    function settle(uint256 debtId) external payable nonReentrant {
        Debt storage debt = debts[debtId];

        if (debt.debtor == address(0)) revert DebtNotFound(debtId);
        if (debt.settled) revert AlreadySettled(debtId);
        if (msg.sender != debt.debtor) {
            revert UnauthorizedPayer(msg.sender, debt.debtor);
        }
        if (msg.value != debt.amount) {
            revert IncorrectAmount(msg.value, debt.amount);
        }

        // Effects before interaction
        debt.settled = true;

        // Forward ETH to creditor
        (bool success, ) = payable(debt.creditor).call{value: debt.amount}("");
        if (!success) revert TransferFailed();

        emit Settled(debtId, debt.debtor, debt.creditor, debt.amount);
    }

    /**
     * @notice Fetch the full Debt struct for a given debtId.
     * @param debtId ID of the debt to inspect.
     */
    function getDebt(uint256 debtId) external view returns (Debt memory) {
        Debt memory debt = debts[debtId];
        if (debt.debtor == address(0)) revert DebtNotFound(debtId);
        return debt;
    }

    /**
     * @notice Total number of debts created so far.
     */
    function totalDebts() external view returns (uint256) {
        return nextDebtId - 1;
    }
}
