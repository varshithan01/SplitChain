import { ethers } from "ethers";
import { BASE_SEPOLIA_EXPLORER } from "./config";
import type { UserRecord } from "./db";

export function groupIdForChat(chatId: number): string {
  return ethers.keccak256(ethers.toUtf8Bytes(`group:${chatId}`));
}

export function escapeHtml(input: string): string {
  return input
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export function formatUserLabel(user?: UserRecord, fallbackId?: number): string {
  if (!user) return fallbackId !== undefined ? `User ${fallbackId}` : "Unknown";
  if (user.username) return `@${user.username}`;
  return user.first_name;
}

export function formatUserHtml(user?: UserRecord, fallbackId?: number): string {
  return escapeHtml(formatUserLabel(user, fallbackId));
}

export function shortAddress(address: string): string {
  return `${address.slice(0, 6)}…${address.slice(-4)}`;
}

/**
 * Formats wei into a clean ETH string without excessive trailing zeros.
 * Always preserves full precision when needed.
 */
export function formatEth(wei: bigint): string {
  const formatted = ethers.formatEther(wei);
  if (formatted.includes(".")) {
    const trimmed = formatted.replace(/\.?0+$/, "");
    return trimmed === "" ? "0" : trimmed;
  }
  return formatted;
}

/**
 * Parses a positive decimal ETH string into exact wei.
 * Returns null if invalid or <= 0.
 */
export function parsePositiveEth(raw: string): bigint | null {
  const cleaned = raw.trim();
  if (!/^\d+(\.\d{1,18})?$/.test(cleaned)) {
    return null;
  }
  try {
    const value = ethers.parseEther(cleaned);
    return value > 0n ? value : null;
  } catch {
    return null;
  }
}

export function txExplorerUrl(txHash: string): string {
  return `${BASE_SEPOLIA_EXPLORER}/tx/${txHash}`;
}

export function addressExplorerUrl(address: string): string {
  return `${BASE_SEPOLIA_EXPLORER}/address/${address}`;
}

export function canUseTelegramUrlButton(baseUrl: string): boolean {
  try {
    const parsed = new URL(baseUrl);
    if (parsed.protocol !== "https:") return false;
    const host = parsed.hostname.toLowerCase();
    if (host === "localhost" || host === "127.0.0.1" || host === "0.0.0.0") {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}
