import { expect } from "chai";
import { ethers } from "hardhat";
import { loadFixture } from "@nomicfoundation/hardhat-toolbox/network-helpers";

describe("SplitChain", function () {
  const GROUP_ID = ethers.keccak256(ethers.toUtf8Bytes("group:-1001234567890"));
  const DEBT_AMOUNT = ethers.parseEther("0.025");

  async function deployFixture() {
    const [owner, debtor, creditor, stranger] = await ethers.getSigners();
    const SplitChain = await ethers.getContractFactory("SplitChain");
    const splitChain = await SplitChain.deploy(owner.address);
    await splitChain.waitForDeployment();
    return { splitChain, owner, debtor, creditor, stranger };
  }

  async function deployWithDebtFixture() {
    const base = await deployFixture();
    await base.splitChain
      .connect(base.owner)
      .createDebt(GROUP_ID, base.debtor.address, base.creditor.address, DEBT_AMOUNT);
    return { ...base, debtId: 1n };
  }

  describe("Happy path", function () {
    it("allows owner to create a debt and debtor to settle it with exact ETH", async function () {
      const { splitChain, owner, debtor, creditor } = await loadFixture(deployFixture);

      await expect(
        splitChain
          .connect(owner)
          .createDebt(GROUP_ID, debtor.address, creditor.address, DEBT_AMOUNT)
      )
        .to.emit(splitChain, "DebtCreated")
        .withArgs(1n, GROUP_ID, debtor.address, creditor.address, DEBT_AMOUNT);

      expect(await splitChain.totalDebts()).to.equal(1n);

      const before = await splitChain.getDebt(1n);
      expect(before.groupId).to.equal(GROUP_ID);
      expect(before.debtor).to.equal(debtor.address);
      expect(before.creditor).to.equal(creditor.address);
      expect(before.amount).to.equal(DEBT_AMOUNT);
      expect(before.settled).to.equal(false);

      const settleTx = splitChain.connect(debtor).settle(1n, { value: DEBT_AMOUNT });

      await expect(settleTx)
        .to.emit(splitChain, "Settled")
        .withArgs(1n, debtor.address, creditor.address, DEBT_AMOUNT);

      await expect(settleTx).to.changeEtherBalances(
        [debtor, creditor, splitChain],
        [-DEBT_AMOUNT, DEBT_AMOUNT, 0n]
      );

      const after = await splitChain.getDebt(1n);
      expect(after.settled).to.equal(true);
    });
  });

  describe("Access control and validation", function () {
    it("reverts when a non-owner calls createDebt", async function () {
      const { splitChain, debtor, creditor, stranger } = await loadFixture(deployFixture);

      await expect(
        splitChain
          .connect(stranger)
          .createDebt(GROUP_ID, debtor.address, creditor.address, DEBT_AMOUNT)
      )
        .to.be.revertedWithCustomError(splitChain, "OwnableUnauthorizedAccount")
        .withArgs(stranger.address);
    });

    it("reverts when the wrong payer calls settle", async function () {
      const { splitChain, debtor, stranger, debtId } = await loadFixture(
        deployWithDebtFixture
      );

      await expect(
        splitChain.connect(stranger).settle(debtId, { value: DEBT_AMOUNT })
      )
        .to.be.revertedWithCustomError(splitChain, "UnauthorizedPayer")
        .withArgs(stranger.address, debtor.address);

      const record = await splitChain.getDebt(debtId);
      expect(record.settled).to.equal(false);
    });

    it("reverts when settle is called with the wrong ETH amount", async function () {
      const { splitChain, debtor, debtId } = await loadFixture(deployWithDebtFixture);

      const tooLittle = DEBT_AMOUNT - 1n;
      await expect(
        splitChain.connect(debtor).settle(debtId, { value: tooLittle })
      )
        .to.be.revertedWithCustomError(splitChain, "IncorrectAmount")
        .withArgs(tooLittle, DEBT_AMOUNT);

      const tooMuch = DEBT_AMOUNT + 1n;
      await expect(
        splitChain.connect(debtor).settle(debtId, { value: tooMuch })
      )
        .to.be.revertedWithCustomError(splitChain, "IncorrectAmount")
        .withArgs(tooMuch, DEBT_AMOUNT);

      await expect(splitChain.connect(debtor).settle(debtId, { value: 0n }))
        .to.be.revertedWithCustomError(splitChain, "IncorrectAmount")
        .withArgs(0n, DEBT_AMOUNT);

      const record = await splitChain.getDebt(debtId);
      expect(record.settled).to.equal(false);
    });

    it("reverts on double settle", async function () {
      const { splitChain, debtor, debtId } = await loadFixture(deployWithDebtFixture);

      await expect(
        splitChain.connect(debtor).settle(debtId, { value: DEBT_AMOUNT })
      ).to.emit(splitChain, "Settled");

      await expect(
        splitChain.connect(debtor).settle(debtId, { value: DEBT_AMOUNT })
      )
        .to.be.revertedWithCustomError(splitChain, "AlreadySettled")
        .withArgs(debtId);
    });

    it("reverts on unknown debtId", async function () {
      const { splitChain, debtor } = await loadFixture(deployFixture);

      await expect(splitChain.connect(debtor).settle(999n, { value: DEBT_AMOUNT }))
        .to.be.revertedWithCustomError(splitChain, "DebtNotFound")
        .withArgs(999n);

      await expect(splitChain.getDebt(999n))
        .to.be.revertedWithCustomError(splitChain, "DebtNotFound")
        .withArgs(999n);
    });

    it("reverts createDebt for zero address, identical parties, or zero amount", async function () {
      const { splitChain, owner, debtor, creditor } = await loadFixture(deployFixture);

      await expect(
        splitChain
          .connect(owner)
          .createDebt(GROUP_ID, ethers.ZeroAddress, creditor.address, DEBT_AMOUNT)
      ).to.be.revertedWithCustomError(splitChain, "InvalidAddress");

      await expect(
        splitChain
          .connect(owner)
          .createDebt(GROUP_ID, debtor.address, ethers.ZeroAddress, DEBT_AMOUNT)
      ).to.be.revertedWithCustomError(splitChain, "InvalidAddress");

      await expect(
        splitChain
          .connect(owner)
          .createDebt(GROUP_ID, debtor.address, debtor.address, DEBT_AMOUNT)
      ).to.be.revertedWithCustomError(splitChain, "SameDebtorAndCreditor");

      await expect(
        splitChain
          .connect(owner)
          .createDebt(GROUP_ID, debtor.address, creditor.address, 0n)
      ).to.be.revertedWithCustomError(splitChain, "InvalidAmount");
    });

    it("assigns sequential debt IDs across multiple debts", async function () {
      const { splitChain, owner, debtor, creditor } = await loadFixture(deployFixture);

      await splitChain
        .connect(owner)
        .createDebt(GROUP_ID, debtor.address, creditor.address, ethers.parseEther("0.01"));
      await splitChain
        .connect(owner)
        .createDebt(GROUP_ID, creditor.address, debtor.address, ethers.parseEther("0.02"));

      expect(await splitChain.totalDebts()).to.equal(2n);
      expect((await splitChain.getDebt(1n)).amount).to.equal(ethers.parseEther("0.01"));
      expect((await splitChain.getDebt(2n)).amount).to.equal(ethers.parseEther("0.02"));
    });
  });
});
