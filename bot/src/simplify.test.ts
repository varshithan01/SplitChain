import test from "node:test";
import assert from "node:assert/strict";
import { computeSimplifiedDebts } from "./simplify";

test("splits equally and handles odd wei remainders without losing a wei", () => {
  const { balances, transfers } = computeSimplifiedDebts(
    [{ payerId: 1, amountWei: 100n, participantIds: [1, 2, 3] }],
    []
  );

  // Sum of net balances must always equal zero
  let total = 0n;
  for (const v of balances.values()) total += v;
  assert.equal(total, 0n);

  assert.equal(balances.get(1), 67n);
  assert.equal(balances.get(2), -34n);
  assert.equal(balances.get(3), -33n);

  assert.equal(transfers.length, 2);
  const transferSum = transfers.reduce((acc, t) => acc + t.amountWei, 0n);
  assert.equal(transferSum, 67n);
});

test("simplifies transitive debts to minimum number of payments", () => {
  // Alice (1) pays 30 for Alice, Bob, Carol -> Alice +20, Bob -10, Carol -10
  // Bob (2) pays 30 for Bob, Carol -> Bob +15, Carol -15
  // Net: Alice +20, Bob +5, Carol -25 -> Carol pays Alice 20 and Bob 5 (2 tx instead of 3)
  const { transfers } = computeSimplifiedDebts(
    [
      { payerId: 1, amountWei: 30n, participantIds: [1, 2, 3] },
      { payerId: 2, amountWei: 30n, participantIds: [2, 3] },
    ],
    []
  );

  assert.deepEqual(transfers, [
    { debtorId: 3, creditorId: 1, amountWei: 20n },
    { debtorId: 3, creditorId: 2, amountWei: 5n },
  ]);
});

test("subtracts settled on-chain debts accurately", () => {
  const { transfers } = computeSimplifiedDebts(
    [{ payerId: 1, amountWei: 300n, participantIds: [1, 2, 3] }],
    [{ debtorId: 2, creditorId: 1, amountWei: 100n }]
  );

  assert.deepEqual(transfers, [{ debtorId: 3, creditorId: 1, amountWei: 100n }]);
});

test("returns empty transfers when circular expenses cancel out", () => {
  const { transfers } = computeSimplifiedDebts(
    [
      { payerId: 1, amountWei: 20n, participantIds: [1, 2] },
      { payerId: 2, amountWei: 20n, participantIds: [2, 3] },
      { payerId: 3, amountWei: 20n, participantIds: [1, 3] },
    ],
    []
  );

  assert.deepEqual(transfers, []);
});
