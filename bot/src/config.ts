import path from "path";
import * as dotenv from "dotenv";
import { ethers } from "ethers";

// Load bot/.env first, falling back to root .env
dotenv.config({ path: path.resolve(__dirname, "../.env") });
dotenv.config({ path: path.resolve(__dirname, "../../.env") });

export const BASE_SEPOLIA_CHAIN_ID = 84532;
export const BASE_SEPOLIA_EXPLORER = "https://sepolia.basescan.org";
const FORBIDDEN_MAINNET_CHAIN_IDS = new Set([1, 8453]);

export interface BotConfig {
  telegramBotToken: string;
  rpcUrl: string;
  contractAddress: string;
  ownerPrivateKey: string;
  paymentPageUrl: string;
  databasePath: string;
  eventPollIntervalMs: number;
  startBlock?: number;
  chainId: number;
}

function requireEnv(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) {
    throw new Error(`Missing required environment variable: ${name}`);
  }
  return value;
}

function normalizePrivateKey(name: string, raw: string): string {
  const normalized = raw.startsWith("0x") ? raw : `0x${raw}`;
  if (!/^0x[0-9a-fA-F]{64}$/.test(normalized)) {
    throw new Error(
      `${name} must be a 64-character hex string (with or without 0x prefix).`
    );
  }
  if (/^0x0{64}$/i.test(normalized)) {
    throw new Error(`${name} cannot be the zero placeholder key.`);
  }
  return normalized;
}

export function loadConfig(): BotConfig {
  const telegramBotToken = requireEnv("TELEGRAM_BOT_TOKEN");
  const rpcUrl = requireEnv("RPC_URL");
  const rawContractAddress = requireEnv("CONTRACT_ADDRESS");
  const rawOwnerPrivateKey = requireEnv("BOT_OWNER_PRIVATE_KEY");

  if (!ethers.isAddress(rawContractAddress) || rawContractAddress === ethers.ZeroAddress) {
    throw new Error("CONTRACT_ADDRESS must be a valid deployed Base Sepolia address.");
  }
  const contractAddress = ethers.getAddress(rawContractAddress);
  const ownerPrivateKey = normalizePrivateKey("BOT_OWNER_PRIVATE_KEY", rawOwnerPrivateKey);

  const chainId = Number(process.env.CHAIN_ID?.trim() || BASE_SEPOLIA_CHAIN_ID);
  if (FORBIDDEN_MAINNET_CHAIN_IDS.has(chainId) || chainId !== BASE_SEPOLIA_CHAIN_ID) {
    throw new Error(
      `Invalid CHAIN_ID (${chainId}). SplitChain is locked to Base Sepolia (${BASE_SEPOLIA_CHAIN_ID}) and refuses mainnet.`
    );
  }

  const rawPaymentUrl = (process.env.PAYMENT_PAGE_URL?.trim() || "http://localhost:5173").replace(
    /\/+$/,
    ""
  );
  try {
    new URL(rawPaymentUrl);
  } catch {
    throw new Error(`PAYMENT_PAGE_URL is not a valid URL: ${rawPaymentUrl}`);
  }

  const databasePath = path.resolve(
    process.cwd(),
    process.env.DATABASE_PATH?.trim() || "./data/splitchain.db"
  );

  const eventPollIntervalMs = Math.max(
    2000,
    Number(process.env.EVENT_POLL_INTERVAL_MS?.trim() || 5000)
  );

  const rawStartBlock = process.env.START_BLOCK?.trim();
  const startBlock = rawStartBlock ? Number(rawStartBlock) : undefined;
  if (startBlock !== undefined && (!Number.isInteger(startBlock) || startBlock < 0)) {
    throw new Error("START_BLOCK must be a non-negative integer if specified.");
  }

  return {
    telegramBotToken,
    rpcUrl,
    contractAddress,
    ownerPrivateKey,
    paymentPageUrl: rawPaymentUrl,
    databasePath,
    eventPollIntervalMs,
    startBlock,
    chainId,
  };
}
