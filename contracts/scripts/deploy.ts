import fs from "fs";
import path from "path";
import { ethers, network, run } from "hardhat";

const BASE_SEPOLIA_CHAIN_ID = 84532n;
const FORBIDDEN_MAINNET_CHAIN_IDS = new Set<bigint>([1n, 8453n]);

async function main(): Promise<void> {
  const providerNetwork = await ethers.provider.getNetwork();
  const chainId = providerNetwork.chainId;

  if (FORBIDDEN_MAINNET_CHAIN_IDS.has(chainId)) {
    throw new Error(
      `Refusing to deploy to mainnet (chainId ${chainId.toString()}). SplitChain must only be deployed to Base Sepolia (84532).`
    );
  }

  if (network.name === "baseSepolia" && chainId !== BASE_SEPOLIA_CHAIN_ID) {
    throw new Error(
      `Expected Base Sepolia chainId ${BASE_SEPOLIA_CHAIN_ID.toString()}, got ${chainId.toString()}.`
    );
  }

  const [deployer] = await ethers.getSigners();
  if (!deployer) {
    throw new Error(
      "No deployer account configured. Set DEPLOYER_PRIVATE_KEY in contracts/.env (or root .env)."
    );
  }

  const balance = await ethers.provider.getBalance(deployer.address);
  console.log(`Network:  ${network.name} (chainId ${chainId.toString()})`);
  console.log(`Deployer: ${deployer.address}`);
  console.log(`Balance:  ${ethers.formatEther(balance)} ETH`);

  if (balance === 0n) {
    throw new Error(
      "Deployer balance is 0 ETH. Fund this address with Base Sepolia testnet ETH before deploying."
    );
  }

  const SplitChainFactory = await ethers.getContractFactory("SplitChain");
  const contract = await SplitChainFactory.deploy(deployer.address);
  const deployTx = contract.deploymentTransaction();

  console.log(`Deployment tx submitted: ${deployTx?.hash ?? "unknown"}`);
  await contract.waitForDeployment();

  const contractAddress = await contract.getAddress();
  const owner = await contract.owner();
  const blockNumber = deployTx?.blockNumber ?? (await ethers.provider.getBlockNumber());

  console.log("\n=== SplitChain Deployed ===");
  console.log(`Contract: ${contractAddress}`);
  console.log(`Owner:    ${owner}`);
  console.log(`Block:    ${blockNumber}`);

  if (chainId === BASE_SEPOLIA_CHAIN_ID) {
    console.log(
      `Explorer: https://sepolia.basescan.org/address/${contractAddress}`
    );
  }

  // Persist deployment metadata
  const deploymentsDir = path.resolve(__dirname, "../deployments");
  fs.mkdirSync(deploymentsDir, { recursive: true });
  const deploymentPath = path.join(deploymentsDir, `${network.name}.json`);
  const payload = {
    network: network.name,
    chainId: Number(chainId),
    contractAddress,
    owner,
    txHash: deployTx?.hash ?? null,
    blockNumber,
    deployedAt: new Date().toISOString(),
  };
  fs.writeFileSync(deploymentPath, JSON.stringify(payload, null, 2) + "\n", "utf8");
  console.log(`Saved deployment record to ${deploymentPath}`);

  // Optional contract verification on Base Sepolia when BASESCAN_API_KEY is set
  if (chainId === BASE_SEPOLIA_CHAIN_ID && process.env.BASESCAN_API_KEY) {
    console.log("\nWaiting a few confirmations before Basescan verification...");
    if (deployTx) {
      await deployTx.wait(5);
    }
    try {
      await run("verify:verify", {
        address: contractAddress,
        constructorArguments: [deployer.address],
      });
      console.log("Contract verified on Base Sepolia Basescan!");
    } catch (err) {
      console.warn(
        "Verification did not succeed automatically:",
        err instanceof Error ? err.message : String(err)
      );
    }
  }

  console.log("\nNext steps:");
  console.log(`  1. Set CONTRACT_ADDRESS=${contractAddress} in bot/.env`);
  console.log(`  2. Set VITE_CONTRACT_ADDRESS=${contractAddress} in web/.env`);
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
