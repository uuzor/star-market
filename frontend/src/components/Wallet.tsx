import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { ArrowUpRight, Check, Copy, Loader2, ShieldCheck, Wallet, X } from "lucide-react";
import { getAddress, getNetworkDetails, isAllowed, isConnected, requestAccess } from "@stellar/freighter-api";
import { assertTestnet, fetchUsdcBalance } from "../lib/stellar";

export type WalletKind = "freighter" | "demo";

interface WalletContextValue {
  address: string | null;
  kind: WalletKind | null;
  network: string;
  balance: number | null;
  balanceLoading: boolean;
  open: () => void;
  close: () => void;
  disconnect: () => void;
  refreshBalance: () => Promise<void>;
}

const WalletContext = createContext<WalletContextValue | null>(null);
const DEMO_ADDRESS = "GBBZBVXBGXLXTDXSRQRZDVNVNIAF3PSE5JHYG7W2MBCX5YKIDVJZZV5W";
const STORAGE_KEY = "star-market.wallet.v1";

function withTimeout<T>(promise: Promise<T>, ms: number, message: string): Promise<T> {
  return Promise.race([
    promise,
    new Promise<T>((_, reject) => window.setTimeout(() => reject(new Error(message)), ms)),
  ]);
}

interface SavedWallet {
  kind: WalletKind;
  address: string;
}

function readSavedWallet(): SavedWallet | null {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<SavedWallet>;
    if ((parsed.kind === "freighter" || parsed.kind === "demo") && parsed.address) {
      return { kind: parsed.kind, address: parsed.address };
    }
  } catch {
    // Ignore malformed or unavailable storage.
  }
  return null;
}

function saveWallet(wallet: SavedWallet | null): void {
  try {
    if (!wallet) window.localStorage.removeItem(STORAGE_KEY);
    else window.localStorage.setItem(STORAGE_KEY, JSON.stringify(wallet));
  } catch {
    // Storage is a convenience; the in-memory session still works.
  }
}

export function WalletProvider({ children }: { children: ReactNode }) {
  const [address, setAddress] = useState<string | null>(null);
  const [kind, setKind] = useState<WalletKind | null>(null);
  const [network, setNetwork] = useState("Testnet");
  const [balance, setBalance] = useState<number | null>(null);
  const [balanceLoading, setBalanceLoading] = useState(false);
  const [modalOpen, setModalOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [connecting, setConnecting] = useState(false);

  const clearWallet = useCallback(() => {
    setAddress(null);
    setKind(null);
    setBalance(null);
    setNetwork("Testnet");
    saveWallet(null);
  }, []);

  const open = () => {
    setError(null);
    setModalOpen(true);
  };

  const close = () => setModalOpen(false);

  const disconnect = () => {
    clearWallet();
    setModalOpen(false);
  };

  const connectFreighter = async () => {
    setConnecting(true);
    setError(null);
    try {
      const presence = await withTimeout(
        isConnected(),
        3000,
        "Freighter did not respond. Install or enable the extension, then try again.",
      );
      if (presence.error || !presence.isConnected) {
        throw new Error("Freighter extension not detected. Install or enable it, then reload this page.");
      }

      const access = await withTimeout(
        requestAccess(),
        30_000,
        "Freighter did not return an address. Unlock the extension and try again.",
      );
      if (access.error) throw new Error(access.error.message);
      if (!access.address) throw new Error("Freighter did not return an address.");

      const details = await withTimeout(getNetworkDetails(), 5000, "Could not read the Freighter network.");
      if (details.error) throw new Error(details.error.message);
      assertTestnet(details.networkPassphrase, details.network);

      setAddress(access.address);
      setKind("freighter");
      setNetwork(details.network);
      saveWallet({ kind: "freighter", address: access.address });
      setModalOpen(false);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not connect to Freighter.");
    } finally {
      setConnecting(false);
    }
  };

  const connectDemo = () => {
    setAddress(DEMO_ADDRESS);
    setKind("demo");
    setNetwork("Testnet preview");
    setBalance(null);
    saveWallet({ kind: "demo", address: DEMO_ADDRESS });
    setModalOpen(false);
  };

  const refreshBalance = useCallback(async () => {
    if (kind !== "freighter" || !address) {
      setBalance(null);
      setBalanceLoading(false);
      return;
    }
    setBalanceLoading(true);
    try {
      setBalance(await withTimeout(fetchUsdcBalance(address), 8000, "USDC balance timed out."));
    } catch {
      setBalance(null);
    } finally {
      setBalanceLoading(false);
    }
  }, [address, kind]);

  useEffect(() => {
    const saved = readSavedWallet();
    if (!saved) return;

    if (saved.kind === "demo") {
      setAddress(saved.address);
      setKind("demo");
      setNetwork("Testnet preview");
      return;
    }

    let cancelled = false;
    (async () => {
      try {
        const allowed = await withTimeout(isAllowed(), 3000, "Freighter did not respond.");
        if (allowed.error || !allowed.isAllowed) {
          saveWallet(null);
          return;
        }
        const access = await withTimeout(getAddress(), 4000, "Freighter did not respond.");
        if (access.error || !access.address) {
          saveWallet(null);
          return;
        }
        const details = await withTimeout(getNetworkDetails(), 5000, "Freighter did not respond.");
        if (details.error) {
          saveWallet(null);
          return;
        }
        assertTestnet(details.networkPassphrase, details.network);
        if (!cancelled) {
          setAddress(access.address);
          setKind("freighter");
          setNetwork(details.network);
        }
      } catch {
        saveWallet(null);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    void refreshBalance();
  }, [refreshBalance]);

  useEffect(() => {
    if (kind !== "freighter" || !address) return;
    let cancelled = false;

    const checkAccount = async () => {
      try {
        const current = await withTimeout(getAddress(), 4000, "Freighter did not respond.");
        if (current.error || !current.address) throw new Error("Freighter account unavailable.");
        if (!cancelled && current.address !== address) {
          setAddress(current.address);
          saveWallet({ kind: "freighter", address: current.address });
        }
      } catch {
        if (!cancelled) clearWallet();
      }
    };

    const interval = window.setInterval(checkAccount, 10_000);
    return () => {
      cancelled = true;
      window.clearInterval(interval);
    };
  }, [address, clearWallet, kind]);

  const value = useMemo(
    () => ({
      address,
      kind,
      network,
      balance,
      balanceLoading,
      open,
      close,
      disconnect,
      refreshBalance,
    }),
    [address, balance, balanceLoading, kind, network, refreshBalance],
  );

  const copy = async () => {
    if (!address) return;
    await navigator.clipboard?.writeText(address);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1400);
  };

  return (
    <WalletContext.Provider value={value}>
      {children}
      {modalOpen && (
        <div className="modal-backdrop" onMouseDown={close}>
          <section
            className="wallet-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="wallet-modal-title"
            onMouseDown={(event) => event.stopPropagation()}
          >
            <button className="icon-button modal-close" onClick={close} aria-label="Close">
              <X size={19} />
            </button>
            <span className="eyebrow">STELLAR WALLET</span>
            <h2 id="wallet-modal-title">{address ? "Wallet connected" : "Connect to Star Market"}</h2>
            {address ? (
              <>
                <p className="modal-copy">
                  This session is read-only. Signed trading and pool transactions are the next slice.
                </p>
                <div className="wallet-session">
                  <div className="wallet-session__row">
                    <span>Address</span>
                    <code title={address}>{address.slice(0, 8)}…{address.slice(-6)}</code>
                    <button onClick={copy} aria-label="Copy wallet address">
                      {copied ? <Check size={14} /> : <Copy size={14} />}
                    </button>
                  </div>
                  <div className="wallet-session__row">
                    <span>Network</span>
                    <b>{kind === "demo" ? "Stellar testnet · demo" : network}</b>
                  </div>
                  <div className="wallet-session__row">
                    <span>USDC</span>
                    <b>
                      {kind === "demo"
                        ? "Preview"
                        : balanceLoading
                          ? "Reading…"
                          : balance === null
                            ? "Unavailable"
                            : balance.toFixed(2)}
                    </b>
                  </div>
                  <button className="button button--dark wallet-session__disconnect" onClick={disconnect}>
                    Disconnect wallet
                  </button>
                </div>
              </>
            ) : (
              <>
                <p className="modal-copy">
                  Connect Freighter on Stellar testnet to read your address and USDC balance.
                  Signed trading and pool transactions are the next slice.
                </p>
                <div className="wallet-options">
                  <button className="wallet-option" onClick={connectFreighter} disabled={connecting}>
                    <span className="wallet-option__icon wallet-option__icon--blue">
                      {connecting ? <Loader2 size={21} className="spin" /> : <Wallet size={21} />}
                    </span>
                    <span>
                      <strong>{connecting ? "Waiting for Freighter…" : "Freighter"}</strong>
                      <small>Browser extension · Stellar testnet</small>
                    </span>
                    <ArrowUpRight size={17} />
                  </button>
                  <button className="wallet-option" onClick={connectDemo}>
                    <span className="wallet-option__icon wallet-option__icon--mint">
                      <ShieldCheck size={21} />
                    </span>
                    <span>
                      <strong>Use demo account</strong>
                      <small>Read-only preview · no signature</small>
                    </span>
                    <ArrowUpRight size={17} />
                  </button>
                </div>
              </>
            )}
            {error && <p className="wallet-error">{error}</p>}
            <p className="modal-footnote">Stellar testnet · USDC settlement</p>
          </section>
        </div>
      )}
      {address && (
        <div className="wallet-toast">
          <Check size={15} />
          <span>
            {address.slice(0, 5)}…{address.slice(-4)} connected
            {kind === "freighter" && (
              <em>
                {balanceLoading ? "reading USDC…" : balance === null ? "USDC unavailable" : `${balance.toFixed(2)} USDC`}
              </em>
            )}
            {kind === "demo" && <em>demo</em>}
          </span>
          <button className="wallet-toast__copy" onClick={copy} aria-label="Copy address">
            {copied ? <Check size={14} /> : <Copy size={14} />}
          </button>
        </div>
      )}
    </WalletContext.Provider>
  );
}

export function useWallet(): WalletContextValue {
  const value = useContext(WalletContext);
  if (!value) throw new Error("useWallet must be used inside WalletProvider");
  return value;
}
