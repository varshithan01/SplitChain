import fs from "fs";
import path from "path";
import Database from "better-sqlite3";

export interface UserRecord {
  telegram_id: number;
  username: string | null;
  first_name: string;
  wallet_address: string | null;
  created_at: string;
  updated_at: string;
}

export interface ExpenseRecord {
  id: number;
  chat_id: number;
  payer_telegram_id: number;
  amount_wei: string;
  description: string;
  participants_json: string;
  created_at: string;
}

export interface OnChainDebtRecord {
  debt_id: number;
  chat_id: number;
  group_id_hex: string;
  debtor_telegram_id: number;
  creditor_telegram_id: number;
  debtor_wallet: string;
  creditor_wallet: string;
  amount_wei: string;
  status: "pending" | "settled";
  create_tx_hash: string;
  settle_tx_hash: string | null;
  created_at: string;
  settled_at: string | null;
}

export class SplitChainDatabase {
  private readonly db: Database.Database;

  constructor(databasePath: string) {
    fs.mkdirSync(path.dirname(databasePath), { recursive: true });
    this.db = new Database(databasePath);
    this.db.pragma("journal_mode = WAL");
    this.db.pragma("foreign_keys = ON");
    this.migrate();
  }

  private migrate(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS users (
        telegram_id INTEGER PRIMARY KEY,
        username TEXT,
        first_name TEXT NOT NULL,
        wallet_address TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS groups (
        chat_id INTEGER PRIMARY KEY,
        title TEXT,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS group_members (
        chat_id INTEGER NOT NULL,
        telegram_id INTEGER NOT NULL,
        joined_at TEXT NOT NULL,
        PRIMARY KEY (chat_id, telegram_id),
        FOREIGN KEY (chat_id) REFERENCES groups(chat_id) ON DELETE CASCADE,
        FOREIGN KEY (telegram_id) REFERENCES users(telegram_id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS expenses (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        chat_id INTEGER NOT NULL,
        payer_telegram_id INTEGER NOT NULL,
        amount_wei TEXT NOT NULL,
        description TEXT NOT NULL,
        participants_json TEXT NOT NULL,
        created_at TEXT NOT NULL,
        FOREIGN KEY (chat_id) REFERENCES groups(chat_id) ON DELETE CASCADE,
        FOREIGN KEY (payer_telegram_id) REFERENCES users(telegram_id)
      );

      CREATE TABLE IF NOT EXISTS onchain_debts (
        debt_id INTEGER PRIMARY KEY,
        chat_id INTEGER NOT NULL,
        group_id_hex TEXT NOT NULL,
        debtor_telegram_id INTEGER NOT NULL,
        creditor_telegram_id INTEGER NOT NULL,
        debtor_wallet TEXT NOT NULL,
        creditor_wallet TEXT NOT NULL,
        amount_wei TEXT NOT NULL,
        status TEXT NOT NULL CHECK (status IN ('pending', 'settled')),
        create_tx_hash TEXT NOT NULL,
        settle_tx_hash TEXT,
        created_at TEXT NOT NULL,
        settled_at TEXT,
        FOREIGN KEY (chat_id) REFERENCES groups(chat_id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS bot_state (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );
    `);
  }

  upsertUser(params: {
    telegramId: number;
    username?: string | null;
    firstName: string;
  }): UserRecord {
    const now = new Date().toISOString();
    this.db
      .prepare(
        `
        INSERT INTO users (telegram_id, username, first_name, wallet_address, created_at, updated_at)
        VALUES (@telegramId, @username, @firstName, NULL, @now, @now)
        ON CONFLICT(telegram_id) DO UPDATE SET
          username = excluded.username,
          first_name = excluded.first_name,
          updated_at = excluded.updated_at
        `
      )
      .run({
        telegramId: params.telegramId,
        username: params.username ?? null,
        firstName: params.firstName,
        now,
      });

    return this.getUser(params.telegramId)!;
  }

  setUserWallet(telegramId: number, walletAddress: string): void {
    const now = new Date().toISOString();
    this.db
      .prepare(
        `UPDATE users SET wallet_address = @walletAddress, updated_at = @now WHERE telegram_id = @telegramId`
      )
      .run({ telegramId, walletAddress, now });
  }

  getUser(telegramId: number): UserRecord | undefined {
    return this.db
      .prepare(`SELECT * FROM users WHERE telegram_id = ?`)
      .get(telegramId) as UserRecord | undefined;
  }

  ensureGroupAndMember(params: {
    chatId: number;
    title?: string | null;
    telegramId: number;
  }): void {
    const now = new Date().toISOString();
    const tx = this.db.transaction(() => {
      this.db
        .prepare(
          `
          INSERT INTO groups (chat_id, title, created_at)
          VALUES (@chatId, @title, @now)
          ON CONFLICT(chat_id) DO UPDATE SET
            title = COALESCE(excluded.title, groups.title)
          `
        )
        .run({ chatId: params.chatId, title: params.title ?? null, now });

      this.db
        .prepare(
          `
          INSERT OR IGNORE INTO group_members (chat_id, telegram_id, joined_at)
          VALUES (@chatId, @telegramId, @now)
          `
        )
        .run({ chatId: params.chatId, telegramId: params.telegramId, now });
    });
    tx();
  }

  getGroupMembers(chatId: number): UserRecord[] {
    return this.db
      .prepare(
        `
        SELECT u.*
        FROM group_members gm
        JOIN users u ON u.telegram_id = gm.telegram_id
        WHERE gm.chat_id = ?
        ORDER BY gm.joined_at ASC, u.telegram_id ASC
        `
      )
      .all(chatId) as UserRecord[];
  }

  addExpense(params: {
    chatId: number;
    payerTelegramId: number;
    amountWei: bigint;
    description: string;
    participantIds: number[];
  }): number {
    const now = new Date().toISOString();
    const result = this.db
      .prepare(
        `
        INSERT INTO expenses (chat_id, payer_telegram_id, amount_wei, description, participants_json, created_at)
        VALUES (@chatId, @payerTelegramId, @amountWei, @description, @participantsJson, @now)
        `
      )
      .run({
        chatId: params.chatId,
        payerTelegramId: params.payerTelegramId,
        amountWei: params.amountWei.toString(),
        description: params.description,
        participantsJson: JSON.stringify(params.participantIds),
        now,
      });
    return Number(result.lastInsertRowid);
  }

  getGroupExpenses(chatId: number): ExpenseRecord[] {
    return this.db
      .prepare(`SELECT * FROM expenses WHERE chat_id = ? ORDER BY id ASC`)
      .all(chatId) as ExpenseRecord[];
  }

  recordOnChainDebt(params: {
    debtId: number;
    chatId: number;
    groupIdHex: string;
    debtorTelegramId: number;
    creditorTelegramId: number;
    debtorWallet: string;
    creditorWallet: string;
    amountWei: bigint;
    createTxHash: string;
  }): void {
    const now = new Date().toISOString();
    this.db
      .prepare(
        `
        INSERT INTO onchain_debts (
          debt_id, chat_id, group_id_hex,
          debtor_telegram_id, creditor_telegram_id,
          debtor_wallet, creditor_wallet,
          amount_wei, status, create_tx_hash, settle_tx_hash,
          created_at, settled_at
        )
        VALUES (
          @debtId, @chatId, @groupIdHex,
          @debtorTelegramId, @creditorTelegramId,
          @debtorWallet, @creditorWallet,
          @amountWei, 'pending', @createTxHash, NULL,
          @now, NULL
        )
        `
      )
      .run({
        debtId: params.debtId,
        chatId: params.chatId,
        groupIdHex: params.groupIdHex,
        debtorTelegramId: params.debtorTelegramId,
        creditorTelegramId: params.creditorTelegramId,
        debtorWallet: params.debtorWallet,
        creditorWallet: params.creditorWallet,
        amountWei: params.amountWei.toString(),
        createTxHash: params.createTxHash,
        now,
      });
  }

  getOnChainDebt(debtId: number): OnChainDebtRecord | undefined {
    return this.db
      .prepare(`SELECT * FROM onchain_debts WHERE debt_id = ?`)
      .get(debtId) as OnChainDebtRecord | undefined;
  }

  getGroupOnChainDebts(chatId: number): OnChainDebtRecord[] {
    return this.db
      .prepare(`SELECT * FROM onchain_debts WHERE chat_id = ? ORDER BY debt_id ASC`)
      .all(chatId) as OnChainDebtRecord[];
  }

  findPendingDebt(params: {
    chatId: number;
    debtorTelegramId: number;
    creditorTelegramId: number;
    amountWei: bigint;
  }): OnChainDebtRecord | undefined {
    return this.db
      .prepare(
        `
        SELECT * FROM onchain_debts
        WHERE chat_id = @chatId
          AND debtor_telegram_id = @debtorTelegramId
          AND creditor_telegram_id = @creditorTelegramId
          AND amount_wei = @amountWei
          AND status = 'pending'
        ORDER BY debt_id DESC
        LIMIT 1
        `
      )
      .get({
        chatId: params.chatId,
        debtorTelegramId: params.debtorTelegramId,
        creditorTelegramId: params.creditorTelegramId,
        amountWei: params.amountWei.toString(),
      }) as OnChainDebtRecord | undefined;
  }

  markDebtSettled(debtId: number, settleTxHash: string): OnChainDebtRecord | undefined {
    const existing = this.getOnChainDebt(debtId);
    if (!existing) return undefined;
    if (existing.status === "settled") return undefined;

    const now = new Date().toISOString();
    const info = this.db
      .prepare(
        `
        UPDATE onchain_debts
        SET status = 'settled', settle_tx_hash = @settleTxHash, settled_at = @now
        WHERE debt_id = @debtId AND status = 'pending'
        `
      )
      .run({ debtId, settleTxHash, now });

    if (info.changes === 0) return undefined;
    return this.getOnChainDebt(debtId);
  }

  getState(key: string): string | undefined {
    const row = this.db
      .prepare(`SELECT value FROM bot_state WHERE key = ?`)
      .get(key) as { value: string } | undefined;
    return row?.value;
  }

  setState(key: string, value: string): void {
    this.db
      .prepare(
        `
        INSERT INTO bot_state (key, value) VALUES (@key, @value)
        ON CONFLICT(key) DO UPDATE SET value = excluded.value
        `
      )
      .run({ key, value });
  }

  close(): void {
    this.db.close();
  }
}
