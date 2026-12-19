import fs from "fs";
import path from "path";

const artifactPath = path.resolve(
  __dirname,
  "../artifacts/contracts/SplitChain.sol/SplitChain.json"
);

if (!fs.existsSync(artifactPath)) {
  throw new Error(
    `Compiled artifact not found at ${artifactPath}. Run "npm run compile" first.`
  );
}

const artifact = JSON.parse(fs.readFileSync(artifactPath, "utf8")) as {
  abi: unknown[];
};

const abiJson = JSON.stringify(artifact.abi, null, 2);

const botAbiPath = path.resolve(__dirname, "../../bot/src/abi.ts");
const webAbiPath = path.resolve(__dirname, "../../web/src/abi.ts");

const header = `// Auto-generated from contracts/artifacts/contracts/SplitChain.sol/SplitChain.json
// Re-run "npm run export-abi" from the project root after modifying SplitChain.sol.
`;

fs.mkdirSync(path.dirname(botAbiPath), { recursive: true });
fs.writeFileSync(
  botAbiPath,
  `${header}export const SPLIT_CHAIN_ABI = ${abiJson} as const;\n`,
  "utf8"
);

fs.mkdirSync(path.dirname(webAbiPath), { recursive: true });
fs.writeFileSync(
  webAbiPath,
  `${header}export const SPLIT_CHAIN_ABI = ${abiJson} as const;\n`,
  "utf8"
);

console.log(`Exported SplitChain ABI to:\n  - ${botAbiPath}\n  - ${webAbiPath}`);
