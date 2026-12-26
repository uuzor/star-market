import { createContext, useContext, useMemo, useState, type ReactNode } from "react";
import { ArrowUpRight, Check, Copy, Loader2, ShieldCheck, Wallet, X } from "lucide-react";
import { isConnected, requestAccess } from "@stellar/freighter-api";

interface WalletContextValue {
  address: string | null;
  open: () => void;
  disconnect: () => void;
}

const WalletContext = createContext<WalletContextValue | null>(null);
const DEMO_ADDRESS = "GBBZBVXBGXLXTDXSRQRZDVNVNIAF3PSE5JHYG7W2MBCX5YKIDVJZZV5W";

export function WalletProvider({ children }: { children: ReactNode }) {
  const [address, setAddress] = useState<string | null>(null);
  const [modalOpen, setModalOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [connecting, setConnecting] = useState(false);

  const value = useMemo(
    () => ({
      address,
      open: () => setModalOpen(true),
      disconnect: () => setAddress(null),
    }),
    [address],
  );

  const connectDemo = () => {
    setAddress(DEMO_ADDRESS);
    setModalOpen(false);
  };

  const connectFreighter = async () => {
    setConnecting(true);
    setError(null);
    try {
      const availability = await isConnected();
      if (availability.error) throw new Error(availability.error.message);
      if (!availability.isConnected) throw new Error("Freighter was not detected. Install the extension, then try again.");
      const access = await requestAccess();
      if (access.error) throw new Error(access.error.message);
      if (!access.address) throw new Error("Freighter did not return an address.");
      setAddress(access.address);
      setModalOpen(false);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not connect to Freighter.");
    } finally {
      setConnecting(false);
    }
  };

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
        <div className="modal-backdrop" onMouseDown={() => setModalOpen(false)}>
          <section
            className="wallet-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="wallet-modal-title"
            onMouseDown={(event) => event.stopPropagation()}
          >
            <button className="icon-button modal-close" onClick={() => setModalOpen(false)} aria-label="Close">
              <X size={19} />
            </button>
            <span className="eyebrow">STELLAR WALLET</span>
            <h2 id="wallet-modal-title">Connect to Star Market</h2>
            <p className="modal-copy">
              Connect Freighter to use your Stellar testnet address. Trading and pool creation are
              still preview-only; the transaction builder is the next slice.
            </p>
            <div className="wallet-options">
              <button className="wallet-option" onClick={connectFreighter} disabled={connecting}>
                <span className="wallet-option__icon wallet-option__icon--blue">
                  {connecting ? <Loader2 size={21} className="spin" /> : <Wallet size={21} />}
                </span>
                <span>
                  <strong>{connecting ? "Waiting for Freighter…" : "Freighter"}</strong>
                  <small>Browser extension · testnet</small>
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
            {error && <p className="wallet-error">{error}</p>}
            <p className="modal-footnote">Stellar testnet · USDC settlement</p>
          </section>
        </div>
      )}
      {address && (
        <div className="wallet-toast">
          <Check size={15} />
          <span>{`${address.slice(0, 5)}…${address.slice(-4)} connected`}</span>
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
