import path from "path";
import * as dotenv from "dotenv";
import { HardhatUserConfig } from "hardhat/config";
import "@nomicfoundation/hardhat-toolbox";

// Load contracts/.env first, falling back to root .env for convenience
dotenv.config({ path: path.resolve(__dirname, ".env") });
dotenv.config({ path: path.resolve(__dirname, "../.env") });

function normalizePrivateKey(raw?: string): string[] {
  if (!raw) return [];
  const trimmed = raw.trim();
  if (!trimmed) return [];
  const normalized = trimmed.startsWith("0x") ? trimmed : `0x${trimmed}`;
  // Ignore obvious zero placeholder so compile/test still work cleanly
  if (/^0x0{64}$/i.test(normalized)) return [];
  if (!/^0x[0-9a-fA-F]{64}$/.test(normalized)) {
    throw new Error(
      "DEPLOYER_PRIVATE_KEY must be a 64-character hex string (with or without 0x prefix)."
    );
  }
  return [normalized];
}

const BASE_SEPOLIA_RPC_URL =
  process.env.BASE_SEPOLIA_RPC_URL || "https://sepolia.base.org";
const DEPLOYER_ACCOUNTS = normalizePrivateKey(process.env.DEPLOYER_PRIVATE_KEY);
const BASESCAN_API_KEY = process.env.BASESCAN_API_KEY || "";

// NOTE: Mainnet networks are intentionally NOT configured. Base Sepolia (84532) only.
const config: HardhatUserConfig = {
  solidity: {
    version: "0.8.24",
    settings: {
      optimizer: {
        enabled: true,
        runs: 200,
      },
      evmVersion: "cancun",
    },
  },
  networks: {
    hardhat: {
      chainId: 31337,
    },
    localhost: {
      url: "http://127.0.0.1:8545",
      chainId: 31337,
    },
    baseSepolia: {
      url: BASE_SEPOLIA_RPC_URL,
      chainId: 84532,
      accounts: DEPLOYER_ACCOUNTS,
    },
  },
  etherscan: {
    apiKey: {
      baseSepolia: BASESCAN_API_KEY,
    },
    customChains: [
      {
        network: "baseSepolia",
        chainId: 84532,
        urls: {
          apiURL: "https://api-sepolia.basescan.org/api",
          browserURL: "https://sepolia.basescan.org",
        },
      },
    ],
  },
  paths: {
    sources: "./contracts",
    tests: "./test",
    cache: "./cache",
    artifacts: "./artifacts",
  },
};

export default config;
