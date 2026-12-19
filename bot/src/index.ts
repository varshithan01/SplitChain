import { Bot } from "grammy";
import { loadConfig } from "./config";
import { SplitChainDatabase } from "./db";
import { SplitChainClient } from "./chain";
import { registerCommands } from "./commands";
import {
  formatEth,
  formatUserHtml,
  shortAddress,
  txExplorerUrl,
} from "./format";

async function main(): Promise<void> {
  const config = loadConfig();
  const db = new SplitChainDatabase(config.databasePath);
  const chain = new SplitChainClient(config);

  console.log("Verifying Base Sepolia connection and contract ownership...");
  await chain.verifySetup();
  console.log(
    `Connected to Base Sepolia (${config.chainId}). Contract: ${config.contractAddress}, Owner: ${chain.signer.address}`
  );

  const bot = new Bot(config.telegramBotToken);

  registerCommands(bot, db, chain, config);

  bot.catch((err) => {
    console.error("[bot] Unhandled error:", err.error);
  });

  // Register command hints in Telegram UI
  await bot.api.setMyCommands([
    { command: "start", description: "Register and join this group" },
    { command: "wallet", description: "Link your Base Sepolia wallet address" },
    { command: "add", description: "Split an ETH expense equally" },
    { command: "balances", description: "Show simplified group balances" },
    { command: "settle", description: "Create on-chain debt & get payment link" },
    { command: "help", description: "Show SplitChain help" },
  ]);

  // Listen for Settled events and post confirmations to the Telegram group
  await chain.startSettledListener(db, async (event) => {
    const updated = db.markDebtSettled(event.debtId, event.txHash);
    if (!updated) {
      // Either unknown debtId (not created by this DB) or already announced
      return;
    }

    const debtor = db.getUser(updated.debtor_telegram_id);
    const creditor = db.getUser(updated.creditor_telegram_id);

    const message = [
      `<b>Debt #${event.debtId} Settled On-Chain!</b>`,
      "",
      `${formatUserHtml(debtor, updated.debtor_telegram_id)} paid ${formatUserHtml(
        creditor,
        updated.creditor_telegram_id
      )} <b>${formatEth(event.amountWei)} ETH</b>`,
      `From: <code>${shortAddress(event.debtor)}</code> → To: <code>${shortAddress(event.creditor)}</code>`,
      `Tx: <a href="${txExplorerUrl(event.txHash)}">${shortAddress(event.txHash)}</a>`,
      "",
      "Run /balances to see updated group debts.",
    ].join("\n");

    try {
      await bot.api.sendMessage(updated.chat_id, message, {
        parse_mode: "HTML",
        link_preview_options: { is_disabled: true },
      });
      console.log(
        `[listener] Posted settlement confirmation for debt #${event.debtId} in chat ${updated.chat_id}`
      );
    } catch (err) {
      console.error(
        `[listener] Failed to post confirmation for debt #${event.debtId}:`,
        err instanceof Error ? err.message : String(err)
      );
    }
  });

  const shutdown = () => {
    console.log("Shutting down SplitChain bot...");
    chain.stopListener();
    void bot.stop();
    db.close();
    process.exit(0);
  };

  process.once("SIGINT", shutdown);
  process.once("SIGTERM", shutdown);

  console.log("SplitChain Telegram bot is running (long polling)...");
  await bot.start();
}

main().catch((err) => {
  console.error("Fatal startup error:", err);
  process.exit(1);
});
