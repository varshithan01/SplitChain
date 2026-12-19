import { FormEvent, useEffect, useMemo, useState } from "react";
import {
  useAccount,
  useConnect,
  useDisconnect,
  useReadContract,
  useSwitchChain,
  useWaitForTransactionReceipt,
  useWriteContract,
} from "wagmi";
import { baseSepolia } from "wagmi/chains";
import { BaseError, formatEther, isAddressEqual } from "viem";
import { SPLIT_CHAIN_ABI } from "./abi";
import { CONTRACT_ADDRESS, EXPLORER_URL } from "./wagmi";

function shortAddr(addr: string): string {
  return `${addr.slice(0, 6)}…${addr.slice(-4)}`;
}

function getInitialDebtId(): string {
  const params = new URLSearchParams(window.location.search);
  const raw = params.get("debtId")?.trim() ?? "";
  return /^\d+$/.test(raw) && BigInt(raw) > 0n ? raw : "";
}

function formatErrorMessage(err: unknown): string {
  if (!err) return "";
  if (err instanceof BaseError) {
    if (err.shortMessage) return err.shortMessage;
  }
  if (err instanceof Error) {
    return err.message;
  }
  return String(err);
}

export default function App() {
  const [inputDebtId, setInputDebtId] = useState<string>(getInitialDebtId);
  const [activeDebtId, setActiveDebtId] = useState<bigint | undefined>(() => {
    const initial = getInitialDebtId();
    return initial ? BigInt(initial) : undefined;
  });
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const { address, isConnected, chainId } = useAccount();
  const {
    connect,
    connectors,
    isPending: isConnecting,
    error: connectError,
  } = useConnect();
  const { disconnect } = useDisconnect();
  const { switchChain, isPending: isSwitching } = useSwitchChain();

  const onWrongNetwork = isConnected && chainId !== baseSepolia.id;

  const {
    data: debt,
    isLoading: isDebtLoading,
    isError: isDebtError,
    error: debtError,
    refetch: refetchDebt,
  } = useReadContract({
    address: CONTRACT_ADDRESS ?? undefined,
    abi: SPLIT_CHAIN_ABI,
    functionName: "getDebt",
    args: activeDebtId !== undefined ? [activeDebtId] : undefined,
    chainId: baseSepolia.id,
    query: {
      enabled: Boolean(CONTRACT_ADDRESS) && activeDebtId !== undefined,
    },
  });

  const {
    writeContract,
    data: txHash,
    isPending: isWritePending,
    error: writeError,
    reset: resetWrite,
  } = useWriteContract();

  const {
    isLoading: isConfirming,
    isSuccess: isConfirmed,
    error: receiptError,
  } = useWaitForTransactionReceipt({
    hash: txHash,
    chainId: baseSepolia.id,
  });

  useEffect(() => {
    if (isConfirmed) {
      void refetchDebt();
    }
  }, [isConfirmed, refetchDebt]);

  const isDebtorMatch = useMemo(() => {
    if (!address || !debt) return false;
    return isAddressEqual(address, debt.debtor);
  }, [address, debt]);

  const debtNotFound =
    isDebtError && formatErrorMessage(debtError).includes("DebtNotFound");

  const handleLookup = (e: FormEvent) => {
    e.preventDefault();
    const cleaned = inputDebtId.trim();
    if (!/^\d+$/.test(cleaned) || BigInt(cleaned) <= 0n) return;
    resetWrite();
    const nextUrl = new URL(window.location.href);
    nextUrl.searchParams.set("debtId", cleaned);
    window.history.replaceState({}, "", nextUrl.toString());
    setActiveDebtId(BigInt(cleaned));
  };

  const handleConnect = () => {
    const metaMaskConnector = connectors[0];
    if (metaMaskConnector) {
      connect({ connector: metaMaskConnector, chainId: baseSepolia.id });
    }
  };

  const handleSettle = () => {
    if (!CONTRACT_ADDRESS || activeDebtId === undefined || !debt) return;
    writeContract({
      address: CONTRACT_ADDRESS,
      abi: SPLIT_CHAIN_ABI,
      functionName: "settle",
      args: [activeDebtId],
      value: debt.amount,
      chainId: baseSepolia.id,
    });
  };

  const handleCopy = async (key: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey(null), 1800);
    } catch {
      // Clipboard API may be blocked in insecure contexts
    }
  };

  const canPay =
    Boolean(CONTRACT_ADDRESS) &&
    isConnected &&
    !onWrongNetwork &&
    debt !== undefined &&
    !debt.settled &&
    isDebtorMatch &&
    !isWritePending &&
    !isConfirming &&
    !isConfirmed;

  const combinedError = writeError || receiptError || connectError;

  return (
    <div className="page">
      <header className="topbar">
        <div className="brand">
          <div className="logo">SC</div>
          <div>
            <div className="brand-name">SplitChain</div>
            <div className="brand-sub">Base Sepolia Testnet Settlement</div>
          </div>
        </div>

        <div className="topbar-actions">
          <span className="net-badge">Base Sepolia · 84532</span>
          {isConnected && address ? (
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => disconnect()}
              title={address}
            >
              {shortAddr(address)} · Disconnect
            </button>
          ) : (
            <button
              type="button"
              className="btn btn-primary"
              onClick={handleConnect}
              disabled={isConnecting}
            >
              {isConnecting ? "Connecting…" : "Connect MetaMask"}
            </button>
          )}
        </div>
      </header>

      <main className="container">
        {!CONTRACT_ADDRESS && (
          <div className="alert alert-error">
            <strong>Contract address not configured.</strong> Set{" "}
            <code>VITE_CONTRACT_ADDRESS</code> in <code>web/.env</code> to your
            deployed Base Sepolia SplitChain contract and restart Vite.
          </div>
        )}

        {onWrongNetwork && (
          <div className="alert alert-warning">
            <div>
              <strong>Wrong network detected.</strong> SplitChain only supports{" "}
              <strong>Base Sepolia (Chain ID 84532)</strong>. Never settle on
              mainnet.
            </div>
            <button
              type="button"
              className="btn btn-warning"
              onClick={() => switchChain({ chainId: baseSepolia.id })}
              disabled={isSwitching}
            >
              {isSwitching ? "Switching…" : "Switch to Base Sepolia"}
            </button>
          </div>
        )}

        <section className="card">
          <div className="card-header">
            <h1>Settle On-Chain Debt</h1>
            <p className="muted">
              Review your group expense debt below and settle it directly to the
              creditor&apos;s wallet using MetaMask on Base Sepolia.
            </p>
          </div>

          <form className="lookup-form" onSubmit={handleLookup}>
            <label htmlFor="debtIdInput" className="field-label">
              Debt ID
            </label>
            <div className="lookup-row">
              <input
                id="debtIdInput"
                type="text"
                inputMode="numeric"
                placeholder="e.g. 1"
                value={inputDebtId}
                onChange={(e) => setInputDebtId(e.target.value)}
              />
              <button type="submit" className="btn btn-secondary">
                Load Debt
              </button>
            </div>
          </form>

          {activeDebtId === undefined && (
            <div className="empty-state">
              Open a payment link from the SplitChain Telegram bot (
              <code>?debtId=1</code>) or enter a Debt ID above.
            </div>
          )}

          {activeDebtId !== undefined && isDebtLoading && (
            <div className="empty-state">Loading Debt #{activeDebtId.toString()}…</div>
          )}

          {activeDebtId !== undefined && isDebtError && (
            <div className="alert alert-error">
              {debtNotFound
                ? `Debt #${activeDebtId.toString()} does not exist on this contract.`
                : `Failed to load debt: ${formatErrorMessage(debtError)}`}
            </div>
          )}

          {activeDebtId !== undefined && debt && (
            <div className="debt-panel">
              <div className="debt-top">
                <div>
                  <span className="muted small">Debt ID</span>
                  <div className="debt-id">#{activeDebtId.toString()}</div>
                </div>
                <span
                  className={`status-pill ${
                    debt.settled ? "status-settled" : "status-pending"
                  }`}
                >
                  {debt.settled ? "Settled" : "Pending Payment"}
                </span>
              </div>

              <div className="amount-box">
                <div className="muted small">Exact Amount Due</div>
                <div className="amount-eth">{formatEther(debt.amount)} ETH</div>
                <div className="muted mono small">{debt.amount.toString()} wei</div>
              </div>

              <dl className="detail-grid">
                <div>
                  <dt>Debtor (must pay)</dt>
                  <dd className="mono">
                    <a
                      href={`${EXPLORER_URL}/address/${debt.debtor}`}
                      target="_blank"
                      rel="noreferrer"
                    >
                      {debt.debtor}
                    </a>
                    {isConnected && (
                      <span
                        className={`inline-tag ${
                          isDebtorMatch ? "tag-ok" : "tag-bad"
                        }`}
                      >
                        {isDebtorMatch ? "Your wallet" : "Wrong wallet"}
                      </span>
                    )}
                  </dd>
                </div>
                <div>
                  <dt>Creditor (recipient)</dt>
                  <dd className="mono">
                    <a
                      href={`${EXPLORER_URL}/address/${debt.creditor}`}
                      target="_blank"
                      rel="noreferrer"
                    >
                      {debt.creditor}
                    </a>
                  </dd>
                </div>
                <div>
                  <dt>Group ID</dt>
                  <dd className="mono break">{debt.groupId}</dd>
                </div>
                {CONTRACT_ADDRESS && (
                  <div>
                    <dt>SplitChain Contract</dt>
                    <dd className="mono">
                      <a
                        href={`${EXPLORER_URL}/address/${CONTRACT_ADDRESS}`}
                        target="_blank"
                        rel="noreferrer"
                      >
                        {CONTRACT_ADDRESS}
                      </a>
                    </dd>
                  </div>
                )}
              </dl>

              {!debt.settled && isConnected && !isDebtorMatch && (
                <div className="alert alert-warning">
                  Switch MetaMask to the debtor wallet (
                  <code>{shortAddr(debt.debtor)}</code>) to settle this debt.
                </div>
              )}

              <div className="action-area">
                {!isConnected ? (
                  <button
                    type="button"
                    className="btn btn-primary btn-lg"
                    onClick={handleConnect}
                    disabled={isConnecting}
                  >
                    {isConnecting
                      ? "Connecting MetaMask…"
                      : "Connect MetaMask to Settle"}
                  </button>
                ) : debt.settled ? (
                  <div className="settled-banner">
                    This debt is already settled on Base Sepolia.
                  </div>
                ) : (
                  <button
                    type="button"
                    className="btn btn-primary btn-lg"
                    onClick={handleSettle}
                    disabled={!canPay}
                  >
                    {isWritePending
                      ? "Confirm in MetaMask…"
                      : isConfirming
                      ? "Confirming on Base Sepolia…"
                      : `Settle ${formatEther(debt.amount)} ETH`}
                  </button>
                )}
              </div>
            </div>
          )}

          {txHash && (
            <div className="tx-box">
              <div className="tx-header">
                <strong>
                  {isConfirmed
                    ? "Settlement Confirmed!"
                    : isConfirming
                    ? "Transaction Submitted — Waiting for Confirmation…"
                    : "Transaction Sent"}
                </strong>
                <span className="muted small">
                  {isConfirmed
                    ? "The Telegram bot will post confirmation shortly."
                    : "Base Sepolia testnet"}
                </span>
              </div>
              <div className="tx-hash-row">
                <code className="tx-hash">{txHash}</code>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => void handleCopy("tx", txHash)}
                >
                  {copiedKey === "tx" ? "Copied" : "Copy"}
                </button>
              </div>
              <a
                className="tx-link"
                href={`${EXPLORER_URL}/tx/${txHash}`}
                target="_blank"
                rel="noreferrer"
              >
                View transaction on Base Sepolia Basescan ↗
              </a>
            </div>
          )}

          {combinedError && (
            <div className="alert alert-error">
              {formatErrorMessage(combinedError)}
            </div>
          )}
        </section>

        <footer className="footer">
          Testnet only — Base Sepolia (Chain ID 84532). Do not send real ETH or
          use mainnet wallets.
        </footer>
      </main>
    </div>
  );
}
