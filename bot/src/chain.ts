import { ethers, Contract, Wallet, JsonRpcProvider, EventLog } from "ethers";
import { SPLIT_CHAIN_ABI } from "./abi";
import type { BotConfig } from "./config";
import type { SplitChainDatabase } from "./db";

export interface SettledEventPayload {
  debtId: number;
  debtor: string;
  creditor: string;
  amountWei: bigint;
  txHash: string;
  blockNumber: number;
}

const LAST_BLOCK_KEY = "last_settled_block";
const MAX_BLOCK_RANGE = 500;

export class SplitChainClient {
  public readonly provider: JsonRpcProvider;
  public readonly signer: Wallet;
  public readonly contract: Contract;
  private pollTimer: NodeJS.Timeout | null = null;
  private pollingInFlight = false;

  constructor(private readonly config: BotConfig) {
    this.provider = new JsonRpcProvider(config.rpcUrl);
    this.signer = new Wallet(config.ownerPrivateKey, this.provider);
    this.contract = new Contract(config.contractAddress, SPLIT_CHAIN_ABI, this.signer);
  }

  /**
   * Verifies the RPC is Base Sepolia (84532) and the bot signer is the contract owner.
   */
  async verifySetup(): Promise<void> {
    const network = await this.provider.getNetwork();
    if (Number(network.chainId) !== this.config.chainId) {
      throw new Error(
        `RPC returned chainId ${network.chainId.toString()}, expected Base Sepolia (${this.config.chainId}). Refusing to start.`
      );
    }

    const code = await this.provider.getCode(this.config.contractAddress);
    if (code === "0x") {
      throw new Error(
        `No contract bytecode found at ${this.config.contractAddress} on Base Sepolia.`
      );
    }

    const onChainOwner = (await this.contract.owner()) as string;
    if (ethers.getAddress(onChainOwner) !== ethers.getAddress(this.signer.address)) {
      throw new Error(
        `Signer ${this.signer.address} is not the contract owner (${onChainOwner}). Set BOT_OWNER_PRIVATE_KEY to the owner wallet.`
      );
    }
  }

  /**
   * Calls SplitChain.createDebt() as the owner wallet and extracts the new debtId.
   */
  async createDebt(params: {
    groupIdHex: string;
    debtorWallet: string;
    creditorWallet: string;
    amountWei: bigint;
  }): Promise<{ debtId: number; txHash: string }> {
    const tx = await this.contract.createDebt(
      params.groupIdHex,
      params.debtorWallet,
      params.creditorWallet,
      params.amountWei
    );
    const receipt = await tx.wait();
    if (!receipt || receipt.status !== 1) {
      throw new Error(`createDebt transaction failed: ${tx.hash}`);
    }

    let debtId: number | undefined;
    for (const log of receipt.logs) {
      try {
        const parsed = this.contract.interface.parseLog({
          topics: log.topics as string[],
          data: log.data,
        });
        if (parsed && parsed.name === "DebtCreated") {
          debtId = Number(parsed.args.debtId);
          break;
        }
      } catch {
        // Ignore logs not emitted by SplitChain
      }
    }

    if (debtId === undefined) {
      throw new Error(
        `DebtCreated event not found in receipt for tx ${receipt.hash}.`
      );
    }

    return { debtId, txHash: receipt.hash };
  }

  /**
   * Reads a debt directly from the contract.
   */
  async getDebt(debtId: number): Promise<{
    groupId: string;
    debtor: string;
    creditor: string;
    amount: bigint;
    settled: boolean;
  }> {
    const debt = await this.contract.getDebt(BigInt(debtId));
    return {
      groupId: debt.groupId as string,
      debtor: debt.debtor as string,
      creditor: debt.creditor as string,
      amount: debt.amount as bigint,
      settled: debt.settled as boolean,
    };
  }

  /**
   * Starts a resilient block-polling listener for Settled events.
   * Uses queryFilter instead of fragile eth_newFilter subscriptions so it works
   * reliably over standard HTTPS Alchemy / public Base Sepolia RPCs.
   */
  async startSettledListener(
    db: SplitChainDatabase,
    onSettled: (event: SettledEventPayload) => Promise<void>
  ): Promise<void> {
    const stored = db.getState(LAST_BLOCK_KEY);
    if (!stored) {
      const initialBlock =
        this.config.startBlock !== undefined
          ? this.config.startBlock
          : await this.provider.getBlockNumber();
      db.setState(LAST_BLOCK_KEY, String(initialBlock));
      console.log(`[listener] Initialized Settled cursor at block ${initialBlock}`);
    } else {
      console.log(`[listener] Resuming Settled listener after block ${stored}`);
    }

    const tick = async () => {
      if (this.pollingInFlight) return;
      this.pollingInFlight = true;
      try {
        const lastProcessed = Number(db.getState(LAST_BLOCK_KEY) ?? 0);
        const latest = await this.provider.getBlockNumber();
        if (latest <= lastProcessed) return;

        let fromBlock = lastProcessed + 1;
        while (fromBlock <= latest) {
          const toBlock = Math.min(fromBlock + MAX_BLOCK_RANGE - 1, latest);
          const filter = this.contract.filters.Settled();
          const logs = await this.contract.queryFilter(filter, fromBlock, toBlock);

          for (const rawLog of logs) {
            if (!(rawLog instanceof EventLog)) continue;
            const debtId = Number(rawLog.args.debtId);
            const debtor = rawLog.args.debtor as string;
            const creditor = rawLog.args.creditor as string;
            const amountWei = rawLog.args.amount as bigint;

            await onSettled({
              debtId,
              debtor,
              creditor,
              amountWei,
              txHash: rawLog.transactionHash,
              blockNumber: rawLog.blockNumber,
            });
          }

          db.setState(LAST_BLOCK_KEY, String(toBlock));
          fromBlock = toBlock + 1;
        }
      } catch (err) {
        console.error(
          "[listener] Error polling Settled events:",
          err instanceof Error ? err.message : String(err)
        );
      } finally {
        this.pollingInFlight = false;
      }
    };

    // Run once immediately, then on interval
    await tick();
    this.pollTimer = setInterval(() => {
      void tick();
    }, this.config.eventPollIntervalMs);
  }

  stopListener(): void {
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
  }
}
