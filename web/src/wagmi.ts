import { createConfig, http } from "wagmi";
import { baseSepolia } from "wagmi/chains";
import { injected } from "wagmi/connectors";
import { isAddress, zeroAddress, type Address } from "viem";

const rawContractAddress = import.meta.env.VITE_CONTRACT_ADDRESS?.trim() ?? "";

export const CONTRACT_ADDRESS: Address | null =
  isAddress(rawContractAddress) && rawContractAddress !== zeroAddress
    ? rawContractAddress
    : null;

export const EXPLORER_URL = (
  import.meta.env.VITE_EXPLORER_URL?.trim() || "https://sepolia.basescan.org"
).replace(/\/+$/, "");

const rpcUrl =
  import.meta.env.VITE_BASE_SEPOLIA_RPC_URL?.trim() || "https://sepolia.base.org";

// Strictly Base Sepolia testnet (84532). Never mainnet.
export const wagmiConfig = createConfig({
  chains: [baseSepolia],
  connectors: [injected({ target: "metaMask" })],
  transports: {
    [baseSepolia.id]: http(rpcUrl),
  },
});
