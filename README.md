# SplitChain

SplitChain is a Telegram bot for splitting group expenses with **on-chain ETH settlement on Base Sepolia** (Chain ID `84532`).

- **Off-chain ledger (SQLite):** Tracks group members, linked wallets, expenses, and simplifies debts to the fewest possible payments using exact `BigInt` wei math.
- **On-chain settlement (`SplitChain.sol`):** The bot owner registers simplified debts via `createDebt()`. Debtors settle directly from MetaMask via `settle(debtId)` — funds go straight to the creditor with zero custodial holding.
- **Live event confirmations:** The bot polls Base Sepolia for `Settled` events and posts a confirmation with a BaseScan Sepolia link right back into the Telegram group.

> **Testnet Only:** SplitChain is strictly locked to **Base Sepolia (`84532`)**. The Hardhat config, deploy script, bot config, and React payment page all refuse mainnet. Never use real funds or mainnet wallets.

---

## Demo

![SplitChain 1](docs/splitchain_01.png)

![SplitChain 2](docs/splitchain_02.png)

![SplitChain 3](docs/splitchain_03.png)

## How it works (animated)

[Watch the live flow](https://varshithan01.github.io/SplitChain/flow.html)

---

## Project Structure

```text
SplitChain/
├── .env.example                 # Complete env template (contracts, bot, web)
├── .gitignore
├── package.json                 # Root convenience scripts
├── README.md
├── contracts/                   # Solidity 0.8.24 + Hardhat (TypeScript)
│   ├── contracts/
│   │   └── SplitChain.sol       # Ownable + ReentrancyGuard + custom errors
│   ├── scripts/
│   │   ├── deploy.ts            # Base Sepolia deploy script (rejects mainnet)
│   │   └── export-abi.ts        # Syncs compiled ABI to bot/ and web/
│   ├── test/
│   │   └── SplitChain.test.ts   # Hardhat unit tests
│   ├── hardhat.config.ts
│   ├── package.json
│   └── tsconfig.json
├── bot/                         # Node.js + TypeScript + grammY + ethers v6 + SQLite
│   ├── src/
│   │   ├── abi.ts               # Generated SplitChain ABI
│   │   ├── chain.ts             # Base Sepolia client & Settled event poller
│   │   ├── commands.ts          # /start, /wallet, /add, /balances, /settle, /help
│   │   ├── config.ts            # Strict env validation (locked to 84532)
│   │   ├── db.ts                # SQLite schema & repository (better-sqlite3)
│   │   ├── format.ts            # ETH parsing/formatting & HTML helpers
│   │   ├── index.ts             # Bot entrypoint & settlement announcement hook
│   │   ├── simplify.ts          # Exact BigInt min-cash-flow debt simplification
│   │   └── simplify.test.ts     # Unit tests for debt simplification
│   ├── package.json
│   └── tsconfig.json
└── web/                         # Vite + React + TypeScript + wagmi + MetaMask
    ├── index.html
    ├── package.json
    ├── tsconfig.json
    ├── vite.config.ts
    └── src/
        ├── abi.ts               # Generated SplitChain ABI
        ├── App.tsx              # Debt lookup, MetaMask connect, settle(), tx hash
        ├── main.tsx             # Wagmi + React Query providers
        ├── styles.css           # Dark responsive UI styling
        ├── vite-env.d.ts
        └── wagmi.ts             # Base Sepolia-only wagmi config
```

---

## Smart Contract Overview (`SplitChain.sol`)

- Inherits OpenZeppelin `Ownable` and `ReentrancyGuard`.
- Uses custom errors (`InvalidAddress`, `InvalidAmount`, `SameDebtorAndCreditor`, `DebtNotFound`, `AlreadySettled`, `UnauthorizedPayer`, `IncorrectAmount`, `TransferFailed`).
- **`createDebt(bytes32 groupId, address debtor, address creditor, uint256 amount)`**: Callable only by `owner()` (the bot's wallet). Stores a sequential `Debt` starting at ID `1` and emits `DebtCreated`.
- **`settle(uint256 debtId)`**: `payable`, `nonReentrant`. Verifies the debt exists, is unpaid, `msg.sender == debt.debtor`, and `msg.value == debt.amount`. Marks it settled **before** forwarding ETH to `debt.creditor`, then emits `Settled(debtId, debtor, creditor, amount)`.
- **`getDebt(uint256 debtId)`** & **`totalDebts()`**: Read-only helpers for the bot and payment page.

---

## Prerequisites

- **Node.js** `>= 20` (tested with Node 22) and `npm`
- **Telegram** account (for creating a bot and testing in a group chat)
- **MetaMask** browser extension configured with **Base Sepolia** (Chain ID `84532`)
- **Alchemy** free account (for a reliable Base Sepolia RPC endpoint)
- Dedicated **testnet wallets** (at least one for the deployer/bot owner, plus wallets for group members)

---

## Setup Steps

### 1. Create a Telegram Bot (BotFather Token)

1. Open Telegram and message **`@BotFather`**.
2. Send `/newbot` and follow the prompts (display name + unique username ending in `bot`).
3. Copy the HTTP API token (looks like `1234567890:ABCdef...`).
4. Paste it as `TELEGRAM_BOT_TOKEN` in `.env`.
5. *(Optional)* Add your bot to a Telegram test group. Slash commands (`/start`, `/wallet`, `/add`, `/balances`, `/settle`) work even with Group Privacy enabled.

### 2. Get an Alchemy API Key (Base Sepolia)

1. Sign up or log in at <https://dashboard.alchemy.com/>.
2. Click **Create new app** and give it a name (e.g., `SplitChain`).
3. Select network **Base** → **Base Sepolia** (Chain ID `84532`, *not* Base Mainnet).
4. Copy the **HTTPS** RPC URL (`https://base-sepolia.g.alchemy.com/v2/YOUR_KEY`).
5. Paste it into `BASE_SEPOLIA_RPC_URL`, `RPC_URL`, and `VITE_BASE_SEPOLIA_RPC_URL`.

### 3. Fund Testnet Wallets (Base Sepolia Faucet)

You need a small amount of Base Sepolia ETH for:
- The **deployer / bot owner wallet** (pays gas to deploy `SplitChain.sol` and call `createDebt()`).
- Each **debtor wallet** used in your demo (pays the debt amount + gas for `settle()`).

Use any official Base Sepolia faucet:
- Coinbase Developer Platform Faucet: <https://portal.cdp.coinbase.com/products/faucet> (select **Base Sepolia**)
- Alchemy Base Sepolia Faucet: <https://www.alchemy.com/faucets/base-sepolia>
- Superchain Faucet: <https://console.optimism.io/faucet>

Confirm your balance on <https://sepolia.basescan.org/>.

### 4. Add Base Sepolia to MetaMask

If MetaMask doesn't show Base Sepolia yet, the payment page will prompt you to switch automatically — or add it manually:

| Field | Value |
| --- | --- |
| Network Name | Base Sepolia |
| RPC URL | `https://sepolia.base.org` (or your Alchemy URL) |
| Chain ID | `84532` |
| Currency Symbol | `ETH` |
| Block Explorer | `https://sepolia.basescan.org` |

### 5. Install Dependencies & Configure Environment

From the project root:

```bash
npm run install:all
cp .env.example .env
cp .env.example web/.env
```

Edit `.env` (used by `contracts/` and `bot/`):
- `BASE_SEPOLIA_RPC_URL` — your Alchemy Base Sepolia HTTPS URL
- `DEPLOYER_PRIVATE_KEY` — testnet deployer private key (never mainnet)
- `TELEGRAM_BOT_TOKEN` — token from `@BotFather`
- `RPC_URL` — same Alchemy Base Sepolia HTTPS URL
- `BOT_OWNER_PRIVATE_KEY` — same private key as `DEPLOYER_PRIVATE_KEY`
- `PAYMENT_PAGE_URL` — `http://localhost:5173` for local dev (or your public `https://` URL so Telegram attaches an inline button)

Edit `web/.env` (Vite reads `VITE_*` variables from `web/`):
- `VITE_CONTRACT_ADDRESS` — filled after deployment below
- `VITE_BASE_SEPOLIA_RPC_URL` — your Alchemy Base Sepolia HTTPS URL
- `VITE_EXPLORER_URL` — `https://sepolia.basescan.org`

---

## Compile, Test & Build

Run from the project root:

```bash
# Compile SplitChain.sol
npm run compile

# Sync compiled ABI into bot/src/abi.ts and web/src/abi.ts
npm run export-abi

# Run Hardhat smart contract tests + bot debt-simplification tests
npm test

# Type-check and build both bot and payment page
npm run build:bot
npm run build:web
```

Hardhat tests verify:
- Happy path (`createDebt` + `settle`, exact ETH balances, `Settled` & `DebtCreated` events)
- Wrong payer (`UnauthorizedPayer`)
- Wrong amount (`IncorrectAmount` for too little, too much, and zero)
- Double settle (`AlreadySettled`)
- Non-owner `createDebt` (`OwnableUnauthorizedAccount`)
- Unknown debt ID & zero/self-debt validation

---

## Deploy to Base Sepolia

```bash
npm run deploy:base-sepolia
```

The script verifies `chainId === 84532`, deploys `SplitChain` with the deployer as `owner`, writes deployment metadata to `contracts/deployments/baseSepolia.json`, and prints the deployed contract address.

*(Optional)* If `BASESCAN_API_KEY` is set, it also verifies the contract on Base Sepolia Basescan automatically.

Copy the printed contract address into:
1. `CONTRACT_ADDRESS` in `.env`
2. `VITE_CONTRACT_ADDRESS` in `web/.env`

---

## Run Locally

Open two terminals from the project root:

**Terminal 1 — Payment Page (Vite + React)**
```bash
npm run dev:web
```
Runs at `http://localhost:5173`.

**Terminal 2 — Telegram Bot**
```bash
npm run dev:bot
```
On startup, the bot verifies the RPC is Base Sepolia (`84532`), checks the contract bytecode exists, confirms `BOT_OWNER_PRIVATE_KEY` matches `contract.owner()`, begins polling for `Settled` events, and starts grammY long polling.

> **Note on Telegram buttons with localhost:** Telegram's API rejects `http://localhost:...` inside inline keyboard URL buttons. When `PAYMENT_PAGE_URL` is localhost, the bot sends the full clickable URL in the message text. When you deploy `web/` (e.g., to Vercel/Netlify/Cloudflare Pages) and set `PAYMENT_PAGE_URL=https://...`, the bot automatically attaches a **Pay Debt #ID (Base Sepolia)** inline button too.

---

## Demo Flow

Create a Telegram group with your bot and 2–3 test accounts (Alice, Bob, Carol):

1. **Register & link wallets**
   - Alice sends `/start`, then `/wallet 0xAliceTestnetAddress`
   - Bob sends `/start`, then `/wallet 0xBobTestnetAddress`
   - Carol sends `/start`, then `/wallet 0xCarolTestnetAddress`

2. **Add shared expenses**
   - Alice sends `/add 0.003 Dinner` (splits `0.001` each → Bob owes Alice `0.001`, Carol owes Alice `0.001`)
   - Bob sends `/add 0.003 Drinks` (splits `0.001` each → Alice owes Bob `0.001`, Carol owes Bob `0.001`)

3. **Check simplified balances**
   - Anyone sends `/balances`
   - Instead of 4 circular payments, SplitChain cancels Alice ↔ Bob automatically and shows the fewest payments:
     - `Carol owes Alice 0.001 ETH`
     - `Carol owes Bob 0.001 ETH`

4. **Create on-chain debt & get payment link**
   - Carol sends `/settle`
   - The bot calls `SplitChain.createDebt()` on Base Sepolia as the owner and replies with Debt IDs (e.g., `#1`, `#2`) and links like:
     `http://localhost:5173/?debtId=1`

5. **Settle with MetaMask**
   - Carol opens the link in a browser with MetaMask installed.
   - Clicks **Connect MetaMask** (and **Switch to Base Sepolia** if prompted).
   - Verifies the exact amount, debtor wallet badge (`Your wallet`), and creditor address.
   - Clicks **Settle 0.001 ETH** and confirms in MetaMask.
   - The page displays the transaction hash, BaseScan Sepolia link, and flips the status pill to **Settled**.

6. **Automatic Telegram confirmation**
   - Within a few seconds, the bot's `Settled` event listener detects the transaction, marks Debt `#1` as settled in SQLite, and posts a confirmation message with the BaseScan Sepolia tx link in the group.
   - Sending `/balances` again reflects the updated remaining debt!

---

## Troubleshooting

- **`RPC returned chainId ..., expected Base Sepolia (84532)`**: Your RPC URL points to the wrong network. Update it to your Base Sepolia Alchemy URL.
- **`Signer ... is not the contract owner`**: Ensure `BOT_OWNER_PRIVATE_KEY` matches the wallet that deployed `CONTRACT_ADDRESS`.
- **`Wrong wallet` badge on payment page**: Switch MetaMask to the exact wallet address registered via `/wallet` for that debtor.
- **`better-sqlite3` build error on Windows**: Run `npm --prefix bot rebuild better-sqlite3` or ensure you are using Node.js 20/22 LTS.
- **Bot not seeing `Settled` events**: Check `EVENT_POLL_INTERVAL_MS` and verify the Alchemy app is on Base Sepolia. Delete `bot/data/splitchain.db` only if you want to reset the local ledger and cursor.
