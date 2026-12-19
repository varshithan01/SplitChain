import { Bot, Context, InlineKeyboard } from "grammy";
import { ethers } from "ethers";
import type { BotConfig } from "./config";
import type { SplitChainDatabase, UserRecord } from "./db";
import type { SplitChainClient } from "./chain";
import { computeSimplifiedDebts } from "./simplify";
import {
  addressExplorerUrl,
  canUseTelegramUrlButton,
  escapeHtml,
  formatEth,
  formatUserHtml,
  groupIdForChat,
  parsePositiveEth,
  shortAddress,
  txExplorerUrl,
} from "./format";

function isGroupChat(ctx: Context): boolean {
  return ctx.chat?.type === "group" || ctx.chat?.type === "supergroup";
}

function extractCommandArgs(text?: string): string {
  if (!text) return "";
  const match = text.match(/^\/\S+\s*([\s\S]*)$/);
  return match ? match[1].trim() : "";
}

function registerUserAndMembership(ctx: Context, db: SplitChainDatabase): UserRecord | null {
  if (!ctx.from) return null;
  const user = db.upsertUser({
    telegramId: ctx.from.id,
    username: ctx.from.username ?? null,
    firstName: ctx.from.first_name,
  });
  if (ctx.chat && isGroupChat(ctx)) {
    db.ensureGroupAndMember({
      chatId: ctx.chat.id,
      title: "title" in ctx.chat ? ctx.chat.title : null,
      telegramId: ctx.from.id,
    });
  }
  return user;
}

function buildPaymentReplyMarkup(
  config: BotConfig,
  debtId: number
): InlineKeyboard | undefined {
  if (!canUseTelegramUrlButton(config.paymentPageUrl)) return undefined;
  return new InlineKeyboard().url(
    `Pay Debt #${debtId} (Base Sepolia)`,
    `${config.paymentPageUrl}/?debtId=${debtId}`
  );
}

function getGroupLedger(db: SplitChainDatabase, chatId: number) {
  const expenses = db.getGroupExpenses(chatId).map((e) => ({
    payerId: e.payer_telegram_id,
    amountWei: BigInt(e.amount_wei),
    participantIds: JSON.parse(e.participants_json) as number[],
  }));

  const settlements = db
    .getGroupOnChainDebts(chatId)
    .filter((d) => d.status === "settled")
    .map((d) => ({
      debtorId: d.debtor_telegram_id,
      creditorId: d.creditor_telegram_id,
      amountWei: BigInt(d.amount_wei),
    }));

  return computeSimplifiedDebts(expenses, settlements);
}

export function registerCommands(
  bot: Bot<Context>,
  db: SplitChainDatabase,
  chain: SplitChainClient,
  config: BotConfig
): void {
  const helpText = [
    "<b>SplitChain Commands</b> (Base Sepolia testnet)",
    "",
    "/start — Register and join this group",
    "/wallet &lt;0xAddress&gt; — Link your Base Sepolia wallet address",
    "/add &lt;amount&gt; &lt;description&gt; — Split an ETH expense equally",
    "/balances — Show simplified debts (fewest payments)",
    "/settle [debtId] — Create an on-chain debt &amp; get a payment link",
    "/help — Show this message",
  ].join("\n");

  bot.command("help", async (ctx) => {
    await ctx.reply(helpText, { parse_mode: "HTML" });
  });

  // /start: register user, add to group if applicable, prompt to link wallet
  bot.command("start", async (ctx) => {
    const user = registerUserAndMembership(ctx, db);
    if (!user) return;

    const lines = [
      `Welcome to <b>SplitChain</b>, ${formatUserHtml(user)}!`,
      isGroupChat(ctx)
        ? "You are now registered as a member of this group."
        : "You are registered. Add me to a Telegram group to start splitting expenses.",
      "",
    ];

    if (user.wallet_address) {
      lines.push(
        `Linked wallet: <code>${user.wallet_address}</code>`,
        "Use /wallet &lt;0xAddress&gt; anytime to update it."
      );
    } else {
      lines.push(
        "Please link your <b>Base Sepolia</b> wallet address so you can send or receive settlements:",
        "<code>/wallet 0xYourMetaMaskAddress</code>"
      );
    }

    lines.push("", "<i>Testnet only: Base Sepolia (Chain ID 84532). Never send mainnet funds.</i>");

    await ctx.reply(lines.join("\n"), { parse_mode: "HTML" });
  });

  // /wallet (and /link alias): save checksummed Ethereum address
  const handleWallet = async (ctx: Context) => {
    const user = registerUserAndMembership(ctx, db);
    if (!user) return;

    const addressInput = extractCommandArgs(ctx.message?.text);
    if (!addressInput) {
      const current = user.wallet_address
        ? `Current wallet: <code>${user.wallet_address}</code>\n\n`
        : "";
      await ctx.reply(
        `${current}Usage: <code>/wallet 0xYourMetaMaskAddress</code>`,
        { parse_mode: "HTML" }
      );
      return;
    }

    if (!ethers.isAddress(addressInput) || addressInput === ethers.ZeroAddress) {
      await ctx.reply(
        "That doesn't look like a valid Ethereum address. Please provide a 42-character <code>0x...</code> address.",
        { parse_mode: "HTML" }
      );
      return;
    }

    const checksummed = ethers.getAddress(addressInput);
    db.setUserWallet(user.telegram_id, checksummed);

    await ctx.reply(
      [
        `Wallet linked for ${formatUserHtml(user)}:`,
        `<a href="${addressExplorerUrl(checksummed)}">${checksummed}</a>`,
        "",
        isGroupChat(ctx)
          ? "You're ready to split and settle expenses in this group."
          : "Now run /start in your group chat to join the expense ledger.",
      ].join("\n"),
      { parse_mode: "HTML", link_preview_options: { is_disabled: true } }
    );
  };

  bot.command("wallet", handleWallet);
  bot.command("link", handleWallet);

  // Also allow pasting a bare 0x address in private chat with the bot
  bot.on("message:text", async (ctx, next) => {
    if (!isGroupChat(ctx)) {
      const text = ctx.message.text.trim();
      if (!text.startsWith("/") && ethers.isAddress(text) && text !== ethers.ZeroAddress) {
        const user = registerUserAndMembership(ctx, db);
        if (user) {
          const checksummed = ethers.getAddress(text);
          db.setUserWallet(user.telegram_id, checksummed);
          await ctx.reply(
            `Wallet linked: <code>${checksummed}</code>\nHead back to your group chat to split expenses!`,
            { parse_mode: "HTML" }
          );
          return;
        }
      }
    }
    await next();
  });

  // /add <amount> <description>: split expense equally among current group members
  bot.command("add", async (ctx) => {
    if (!isGroupChat(ctx) || !ctx.chat) {
      await ctx.reply("Please use /add inside a group chat.");
      return;
    }

    const payer = registerUserAndMembership(ctx, db);
    if (!payer) return;

    const args = extractCommandArgs(ctx.message?.text);
    const match = args.match(/^(\S+)\s+([\s\S]+)$/);
    if (!match) {
      await ctx.reply(
        "Usage: <code>/add &lt;amount_eth&gt; &lt;description&gt;</code>\nExample: <code>/add 0.03 Team pizza</code>",
        { parse_mode: "HTML" }
      );
      return;
    }

    const [, amountRaw, descriptionRaw] = match;
    const amountWei = parsePositiveEth(amountRaw);
    if (amountWei === null) {
      await ctx.reply(
        "Amount must be a positive ETH value (up to 18 decimal places).\nExample: <code>/add 0.015 Coffee run</code>",
        { parse_mode: "HTML" }
      );
      return;
    }

    const description = descriptionRaw.trim();
    const members = db.getGroupMembers(ctx.chat.id);
    if (members.length < 2) {
      await ctx.reply(
        "At least 2 group members need to register first. Ask everyone to run /start (and /wallet 0x...) in this group, then try /add again."
      );
      return;
    }

    const participantIds = members.map((m) => m.telegram_id);
    const expenseId = db.addExpense({
      chatId: ctx.chat.id,
      payerTelegramId: payer.telegram_id,
      amountWei,
      description,
      participantIds,
    });

    const perPersonApprox = amountWei / BigInt(members.length);
    const missingWallets = members.filter((m) => !m.wallet_address);

    const lines = [
      `<b>Expense #${expenseId} added</b>`,
      `Description: ${escapeHtml(description)}`,
      `Amount: <b>${formatEth(amountWei)} ETH</b>`,
      `Paid by: ${formatUserHtml(payer)}`,
      `Split equally across ${members.length} members (~${formatEth(perPersonApprox)} ETH each)`,
    ];

    if (missingWallets.length > 0) {
      const names = missingWallets.map((m) => formatUserHtml(m)).join(", ");
      lines.push(
        "",
        `<i>Reminder: ${names} still need to link a wallet with /wallet &lt;0xAddress&gt; before settling.</i>`
      );
    }

    lines.push("", "Run /balances to view simplified debts.");

    await ctx.reply(lines.join("\n"), { parse_mode: "HTML" });
  });

  // /balances: show net positions + simplified transfers (fewest payments)
  bot.command("balances", async (ctx) => {
    if (!isGroupChat(ctx) || !ctx.chat) {
      await ctx.reply("Please use /balances inside a group chat.");
      return;
    }

    registerUserAndMembership(ctx, db);
    const members = db.getGroupMembers(ctx.chat.id);
    const memberMap = new Map(members.map((m) => [m.telegram_id, m]));
    const { balances, transfers } = getGroupLedger(db, ctx.chat.id);

    if (transfers.length === 0) {
      await ctx.reply("All settled up! No outstanding balances in this group.");
      return;
    }

    const lines = ["<b>Simplified Balances (fewest payments)</b>", ""];
    for (const t of transfers) {
      const debtor = memberMap.get(t.debtorId);
      const creditor = memberMap.get(t.creditorId);
      lines.push(
        `• ${formatUserHtml(debtor, t.debtorId)} owes ${formatUserHtml(
          creditor,
          t.creditorId
        )} <b>${formatEth(t.amountWei)} ETH</b>`
      );
    }

    lines.push("", "<b>Net Positions</b>");
    for (const [userId, net] of balances.entries()) {
      if (net === 0n) continue;
      const member = memberMap.get(userId);
      const sign = net > 0n ? "+" : "-";
      const abs = net > 0n ? net : -net;
      lines.push(`• ${formatUserHtml(member, userId)}: ${sign}${formatEth(abs)} ETH`);
    }

    const pending = db
      .getGroupOnChainDebts(ctx.chat.id)
      .filter((d) => d.status === "pending");
    if (pending.length > 0) {
      lines.push("", "<b>Pending On-Chain Debts</b>");
      for (const d of pending) {
        const debtor = memberMap.get(d.debtor_telegram_id);
        const creditor = memberMap.get(d.creditor_telegram_id);
        lines.push(
          `• #${d.debt_id}: ${formatUserHtml(debtor, d.debtor_telegram_id)} → ${formatUserHtml(
            creditor,
            d.creditor_telegram_id
          )} (${formatEth(BigInt(d.amount_wei))} ETH)`
        );
      }
    }

    lines.push("", "Debtors can run /settle to get a Base Sepolia payment link.");

    await ctx.reply(lines.join("\n"), { parse_mode: "HTML" });
  });

  // /settle [debtId]: create (or reuse) on-chain debt(s) and return payment page link
  bot.command("settle", async (ctx) => {
    if (!isGroupChat(ctx) || !ctx.chat) {
      await ctx.reply("Please use /settle inside a group chat.");
      return;
    }

    const caller = registerUserAndMembership(ctx, db);
    if (!caller) return;

    const arg = extractCommandArgs(ctx.message?.text);
    const chatId = ctx.chat.id;

    // Optional: /settle <debtId> to re-send an existing pending link
    if (arg) {
      const requestedId = Number(arg);
      if (!Number.isInteger(requestedId) || requestedId <= 0) {
        await ctx.reply("Usage: <code>/settle</code> or <code>/settle &lt;debtId&gt;</code>", {
          parse_mode: "HTML",
        });
        return;
      }

      const existing = db.getOnChainDebt(requestedId);
      if (!existing || existing.chat_id !== chatId) {
        await ctx.reply(`Debt #${requestedId} was not found for this group.`);
        return;
      }
      if (existing.status === "settled") {
        const txLink = existing.settle_tx_hash
          ? `\nTx: <a href="${txExplorerUrl(existing.settle_tx_hash)}">${shortAddress(existing.settle_tx_hash)}</a>`
          : "";
        await ctx.reply(`Debt #${requestedId} is already settled.${txLink}`, {
          parse_mode: "HTML",
          link_preview_options: { is_disabled: true },
        });
        return;
      }
      if (existing.debtor_telegram_id !== caller.telegram_id) {
        await ctx.reply(`Only the debtor can request settlement for Debt #${requestedId}.`);
        return;
      }

      const payUrl = `${config.paymentPageUrl}/?debtId=${existing.debt_id}`;
      await ctx.reply(
        [
          `<b>Payment Link for Debt #${existing.debt_id}</b>`,
          `Amount: <b>${formatEth(BigInt(existing.amount_wei))} ETH</b> (Base Sepolia)`,
          `Pay from: <code>${existing.debtor_wallet}</code>`,
          `To: <code>${existing.creditor_wallet}</code>`,
          "",
          payUrl,
        ].join("\n"),
        {
          parse_mode: "HTML",
          reply_markup: buildPaymentReplyMarkup(config, existing.debt_id),
          link_preview_options: { is_disabled: true },
        }
      );
      return;
    }

    const members = db.getGroupMembers(chatId);
    const memberMap = new Map(members.map((m) => [m.telegram_id, m]));
    const { transfers } = getGroupLedger(db, chatId);
    const callerDebts = transfers.filter((t) => t.debtorId === caller.telegram_id);

    if (callerDebts.length === 0) {
      await ctx.reply(`Nice! ${formatUserHtml(caller)} doesn't owe anyone in this group.`, {
        parse_mode: "HTML",
      });
      return;
    }

    if (!caller.wallet_address) {
      await ctx.reply(
        "Please link your Base Sepolia wallet first:\n<code>/wallet 0xYourMetaMaskAddress</code>",
        { parse_mode: "HTML" }
      );
      return;
    }

    const groupIdHex = groupIdForChat(chatId);
    const pendingInGroup = db
      .getGroupOnChainDebts(chatId)
      .filter((d) => d.status === "pending" && d.debtor_telegram_id === caller.telegram_id);

    for (const debt of callerDebts) {
      const creditor = memberMap.get(debt.creditorId);
      if (!creditor?.wallet_address) {
        await ctx.reply(
          `${formatUserHtml(creditor, debt.creditorId)} hasn't linked a wallet address yet. Ask them to run <code>/wallet 0x...</code> first.`,
          { parse_mode: "HTML" }
        );
        continue;
      }

      // Reuse an exact matching pending on-chain debt to avoid duplicates
      const existingMatch = db.findPendingDebt({
        chatId,
        debtorTelegramId: caller.telegram_id,
        creditorTelegramId: creditor.telegram_id,
        amountWei: debt.amountWei,
      });

      let debtId: number;
      let createTxHash: string;
      let reused = false;

      if (existingMatch) {
        debtId = existingMatch.debt_id;
        createTxHash = existingMatch.create_tx_hash;
        reused = true;
      } else {
        const statusMsg = await ctx.reply(
          `Creating on-chain debt for ${formatEth(debt.amountWei)} ETH to ${formatUserHtml(creditor)} on Base Sepolia…`,
          { parse_mode: "HTML" }
        );

        try {
          const created = await chain.createDebt({
            groupIdHex,
            debtorWallet: caller.wallet_address,
            creditorWallet: creditor.wallet_address,
            amountWei: debt.amountWei,
          });
          debtId = created.debtId;
          createTxHash = created.txHash;

          db.recordOnChainDebt({
            debtId,
            chatId,
            groupIdHex,
            debtorTelegramId: caller.telegram_id,
            creditorTelegramId: creditor.telegram_id,
            debtorWallet: caller.wallet_address,
            creditorWallet: creditor.wallet_address,
            amountWei: debt.amountWei,
            createTxHash,
          });

          try {
            await ctx.api.deleteMessage(chatId, statusMsg.message_id);
          } catch {
            // Non-critical if bot lacks delete permission
          }
        } catch (err) {
          console.error("[settle] createDebt failed:", err);
          await ctx.reply(
            `Failed to create debt on Base Sepolia: <code>${escapeHtml(
              err instanceof Error ? err.message : String(err)
            )}</code>`,
            { parse_mode: "HTML" }
          );
          continue;
        }
      }

      const staleWarning = pendingInGroup
        .filter((p) => p.creditor_telegram_id === creditor.telegram_id && p.debt_id !== debtId)
        .map((p) => `#${p.debt_id} (${formatEth(BigInt(p.amount_wei))} ETH)`);

      const payUrl = `${config.paymentPageUrl}/?debtId=${debtId}`;
      const lines = [
        `<b>${reused ? "Existing" : "New"} On-Chain Debt #${debtId}</b>`,
        `Debtor: ${formatUserHtml(caller)} (<code>${shortAddress(caller.wallet_address)}</code>)`,
        `Creditor: ${formatUserHtml(creditor)} (<code>${shortAddress(creditor.wallet_address)}</code>)`,
        `Amount: <b>${formatEth(debt.amountWei)} ETH</b>`,
        `Create Tx: <a href="${txExplorerUrl(createTxHash)}">${shortAddress(createTxHash)}</a>`,
        "",
        `Pay here (Base Sepolia + MetaMask):`,
        payUrl,
      ];

      if (staleWarning.length > 0) {
        lines.push(
          "",
          `<i>Note: Ignore older pending debt(s) ${staleWarning.join(", ")} — this link reflects your latest simplified balance.</i>`
        );
      }

      await ctx.reply(lines.join("\n"), {
        parse_mode: "HTML",
        reply_markup: buildPaymentReplyMarkup(config, debtId),
        link_preview_options: { is_disabled: true },
      });
    }
  });
}
