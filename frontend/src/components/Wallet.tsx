import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { ArrowUpRight, Check, Copy, Loader2, Wallet, X } from "lucide-react";
import { getAddress, getNetworkDetails, isAllowed, isConnected, requestAccess } from "@stellar/freighter-api";
import { addUsdcTrustline, assertTestnet, fetchUsdcBalance, hasUsdcTrustline } from "../lib/stellar";

export type WalletKind = "freighter";

interface WalletContextValue {
  address: string | null;
  kind: WalletKind | null;
  network: string;
  balance: number | null;
  balanceLoading: boolean;
  trustline: boolean | null;
  trustlineLoading: boolean;
  addTrustline: () => Promise<void>;
  open: () => void;
  close: () => void;
  disconnect: () => void;
  refreshBalance: () => Promise<void>;
}

const WalletContext = createContext<WalletContextValue | null>(null);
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
    if (parsed.kind === "freighter" && parsed.address) {
      return { kind: "freighter", address: parsed.address };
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
  const [trustline, setTrustline] = useState<boolean | null>(null);
  const [trustlineLoading, setTrustlineLoading] = useState(false);
  const [trustlineNotice, setTrustlineNotice] = useState<string | null>(null);
  const [modalOpen, setModalOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [connecting, setConnecting] = useState(false);

  const clearWallet = useCallback(() => {
    setAddress(null);
    setKind(null);
    setBalance(null);
    setTrustline(null);
    setNetwork("Testnet");
    saveWallet(null);
  }, []);

  const open = () => {
    setError(null);
    setTrustlineNotice(null);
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

  const refreshBalance = useCallback(async () => {
    if (kind !== "freighter" || !address) {
      setBalance(null);
      setTrustline(null);
      setBalanceLoading(false);
      return;
    }
    setBalanceLoading(true);
    try {
      const present = await withTimeout(
        hasUsdcTrustline(address),
        8000,
        "USDC trustline check timed out.",
      );
      setTrustline(present);
      if (!present) {
        setBalance(0);
        return;
      }
      setBalance(await withTimeout(fetchUsdcBalance(address), 8000, "USDC balance timed out."));
    } catch {
      setBalance(null);
      setTrustline(null);
    } finally {
      setBalanceLoading(false);
    }
  }, [address, kind]);

  const addTrustline = useCallback(async () => {
    if (!address) {
      setModalOpen(true);
      return;
    }
    setTrustlineLoading(true);
    setTrustlineNotice(null);
    setError(null);
    try {
      await withTimeout(addUsdcTrustline(address), 120_000, "Trustline transaction timed out.");
      setTrustlineNotice("Official USDC trustline added. The balance will refresh now.");
      await refreshBalance();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not add the official USDC trustline.");
    } finally {
      setTrustlineLoading(false);
    }
  }, [address, refreshBalance]);

  useEffect(() => {
    const saved = readSavedWallet();
    if (!saved) return;

    let cancelled = false;
    void (async () => {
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
        const details = await withTimeout(getNetworkDetails(), 4000, "Freighter did not respond.");
        if (!cancelled && !details.error && details.network) setNetwork(details.network);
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
      trustline,
      trustlineLoading,
      addTrustline,
      open,
      close,
      disconnect,
      refreshBalance,
    }),
    [address, addTrustline, balance, balanceLoading, kind, network, refreshBalance, trustline, trustlineLoading],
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
        <div className="modal-backdrop">
          <section
            className="wallet-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="wallet-modal-title"
          >
            <button className="icon-button modal-close" onClick={close} aria-label="Close">
              <X size={19} />
            </button>
            <span className="eyebrow">STELLAR WALLET</span>
            <h2 id="wallet-modal-title">{address ? "Wallet connected" : "Connect to Star Market"}</h2>
            {address ? (
              <>
                <p className="modal-copy">
                  Freighter signs every split, order, cancel, redeem, and refund transaction. The
                  CLOB now settles in Circle's official testnet USDC.
                </p>
                <div className="wallet-session">
                  <div className="wallet-session__row">
                    <span>Address</span>
                    <code title={address}>{address.slice(0, 8)}…{address.slice(-6)}</code>
                    <button onClick={() => void copy()} aria-label="Copy wallet address">
                      {copied ? <Check size={14} /> : <Copy size={14} />}
                    </button>
                  </div>
                  <div className="wallet-session__row">
                    <span>Network</span>
                    <b>{network}</b>
                  </div>
                  <div className="wallet-session__row">
                    <span>USDC</span>
                    <b>
                      {balanceLoading
                        ? "Reading…"
                        : balance === null
                          ? "Unavailable"
                          : balance.toFixed(2)}
                    </b>
                  </div>
                  <div className="wallet-session__row">
                    <span>USDC trustline</span>
                    <b>
                      {trustlineLoading
                        ? "Checking…"
                        : trustline === null
                          ? "Unknown"
                          : trustline
                            ? "Ready"
                            : "Missing"}
                    </b>
                  </div>
                  {trustline === false && (
                    <button
                      className="button button--dark wallet-session__action"
                      onClick={() => void addTrustline()}
                      disabled={trustlineLoading}
                    >
                      {trustlineLoading ? <Loader2 size={14} className="spin" /> : null}
                      Add official USDC trustline
                    </button>
                  )}
                  {trustlineNotice && <p className="wallet-success">{trustlineNotice}</p>}
                  <button className="button button--dark wallet-session__disconnect" onClick={disconnect}>
                    Disconnect wallet
                  </button>
                </div>
              </>
            ) : (
              <>
                <p className="modal-copy">
                  Connect Freighter on Stellar testnet to sign orders and move USDC into the
                  Stellar CLOB. Star Market never holds your key.
                </p>
                <div className="wallet-options">
                  <button className="wallet-option" onClick={() => void connectFreighter()} disabled={connecting}>
                    <span className="wallet-option__icon wallet-option__icon--blue">
                      {connecting ? <Loader2 size={21} className="spin" /> : <Wallet size={21} />}
                    </span>
                    <span>
                      <strong>{connecting ? "Waiting for Freighter…" : "Freighter"}</strong>
                      <small>Browser extension · Stellar testnet</small>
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
                {trustline === false
                  ? "official USDC trustline missing"
                  : balanceLoading
                    ? "reading USDC…"
                    : balance === null
                      ? "USDC unavailable"
                      : `${balance.toFixed(2)} USDC`}
              </em>
            )}
          </span>
          <button className="wallet-toast__copy" onClick={() => void copy()} aria-label="Copy address">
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
