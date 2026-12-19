export interface LedgerExpense {
  payerId: number;
  amountWei: bigint;
  participantIds: number[];
}

export interface LedgerSettlement {
  debtorId: number;
  creditorId: number;
  amountWei: bigint;
}

export interface SimplifiedDebt {
  debtorId: number;
  creditorId: number;
  amountWei: bigint;
}

/**
 * Computes exact net balances in wei for each member.
 * Positive balance = member is owed ETH (creditor).
 * Negative balance = member owes ETH (debtor).
 */
export function computeNetBalances(
  expenses: LedgerExpense[],
  settlements: LedgerSettlement[]
): Map<number, bigint> {
  const balances = new Map<number, bigint>();

  const add = (userId: number, delta: bigint) => {
    balances.set(userId, (balances.get(userId) ?? 0n) + delta);
  };

  for (const expense of expenses) {
    if (expense.amountWei <= 0n || expense.participantIds.length === 0) continue;

    // Deduplicate participants deterministically
    const uniqueParticipants = Array.from(new Set(expense.participantIds)).sort(
      (a, b) => a - b
    );
    const count = BigInt(uniqueParticipants.length);
    const baseShare = expense.amountWei / count;
    const remainder = expense.amountWei % count;

    // Payer fronted the full expense amount
    add(expense.payerId, expense.amountWei);

    // Each participant owes an equal share; remainder wei distributed 1 wei each
    // across the first `remainder` participants (non-payers first, for fairness).
    const ordered = [
      ...uniqueParticipants.filter((id) => id !== expense.payerId),
      ...uniqueParticipants.filter((id) => id === expense.payerId),
    ];

    for (let i = 0; i < ordered.length; i++) {
      const share = baseShare + (BigInt(i) < remainder ? 1n : 0n);
      add(ordered[i], -share);
    }
  }

  // Apply completed on-chain settlements: debtor paid creditor
  for (const s of settlements) {
    if (s.amountWei <= 0n) continue;
    add(s.debtorId, s.amountWei);
    add(s.creditorId, -s.amountWei);
  }

  return balances;
}

/**
 * Simplifies group debts to the fewest payments using greedy min-cash-flow matching.
 * All arithmetic is exact BigInt wei (zero floating-point rounding drift).
 */
export function simplifyBalances(balances: Map<number, bigint>): SimplifiedDebt[] {
  const creditors: Array<{ id: number; amount: bigint }> = [];
  const debtors: Array<{ id: number; amount: bigint }> = [];

  for (const [id, net] of balances.entries()) {
    if (net > 0n) {
      creditors.push({ id, amount: net });
    } else if (net < 0n) {
      debtors.push({ id, amount: -net });
    }
  }

  // Deterministic ordering (largest first, tie-break by user ID)
  const sortDesc = (
    a: { id: number; amount: bigint },
    b: { id: number; amount: bigint }
  ) => (a.amount > b.amount ? -1 : a.amount < b.amount ? 1 : a.id - b.id);

  creditors.sort(sortDesc);
  debtors.sort(sortDesc);

  const transfers: SimplifiedDebt[] = [];
  let i = 0;
  let j = 0;

  while (i < debtors.length && j < creditors.length) {
    const debtor = debtors[i];
    const creditor = creditors[j];
    const payment = debtor.amount < creditor.amount ? debtor.amount : creditor.amount;

    if (payment > 0n) {
      transfers.push({
        debtorId: debtor.id,
        creditorId: creditor.id,
        amountWei: payment,
      });
    }

    debtor.amount -= payment;
    creditor.amount -= payment;

    if (debtor.amount === 0n) i++;
    if (creditor.amount === 0n) j++;
  }

  return transfers;
}

export function computeSimplifiedDebts(
  expenses: LedgerExpense[],
  settlements: LedgerSettlement[]
): { balances: Map<number, bigint>; transfers: SimplifiedDebt[] } {
  const balances = computeNetBalances(expenses, settlements);
  const transfers = simplifyBalances(balances);
  return { balances, transfers };
}
