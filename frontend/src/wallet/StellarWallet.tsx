import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import {
  getAddress,
  getNetworkDetails,
  isAllowed,
  isConnected,
  requestAccess,
} from '@stellar/freighter-api';
import { Check, Copy, ExternalLink, Loader2, RefreshCw, Wallet, X } from 'lucide-react';
import {
  addUsdcTrustline,
  fetchTestnetAccount,
  TESTNET_USDC_FAUCET_URL,
  TESTNET_XLM_FAUCET_URL,
  type TestnetAccountState,
} from '../lib/stellar';

const TESTNET_PASSPHRASE = 'Test SDF Network ; September 2015';
const STORAGE_KEY = 'star-market.wallet.v1';

interface SavedWallet {
  address: string;
}

interface StellarWalletContextValue {
  address: string | null;
  network: string;
  connecting: boolean;
  error: string | null;
  open: () => void;
  close: () => void;
  connect: () => Promise<void>;
  disconnect: () => void;
}

const StellarWalletContext = createContext<StellarWalletContextValue | null>(null);

function withTimeout<T>(promise: Promise<T>, ms: number, message: string): Promise<T> {
  return Promise.race([
    promise,
    new Promise<T>((_, reject) => window.setTimeout(() => reject(new Error(message)), ms)),
  ]);
}

function readSavedWallet(): SavedWallet | null {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<SavedWallet>;
    return parsed.address ? { address: parsed.address } : null;
  } catch {
    return null;
  }
}

function saveWallet(wallet: SavedWallet | null): void {
  try {
    if (!wallet) window.localStorage.removeItem(STORAGE_KEY);
    else window.localStorage.setItem(STORAGE_KEY, JSON.stringify(wallet));
  } catch {
    // Storage is a convenience; the in-memory session still works.
  }
}

function networkLabel(network: string): string {
  if (!network) return 'Stellar';
  return network.toUpperCase().includes('TEST') ? 'Stellar testnet' : network;
}

export function shortAddress(value: string): string {
  return `${value.slice(0, 5)}…${value.slice(-4)}`;
}

export function StellarWalletProvider({ children }: { children: ReactNode }) {
  const [address, setAddress] = useState<string | null>(null);
  const [network, setNetwork] = useState('Testnet');
  const [connecting, setConnecting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [accountState, setAccountState] = useState<TestnetAccountState | null>(null);
  const [accountLoading, setAccountLoading] = useState(false);
  const [setupError, setSetupError] = useState<string | null>(null);
  const [trustlineBusy, setTrustlineBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [modalOpen, setModalOpen] = useState(false);

  const clearWallet = useCallback(() => {
    setAddress(null);
    setNetwork('Testnet');
    saveWallet(null);
  }, []);

  const open = () => {
    setError(null);
    setModalOpen(true);
  };

  const close = () => setModalOpen(false);

  const refreshAccount = useCallback(async () => {
    if (!address) {
      setAccountState(null);
      return;
    }
    setAccountLoading(true);
    setSetupError(null);
    try {
      setAccountState(await fetchTestnetAccount(address));
    } finally {
      setAccountLoading(false);
    }
  }, [address]);

  useEffect(() => {
    void refreshAccount();
  }, [refreshAccount]);

  useEffect(() => {
    if (!address || !modalOpen) return;
    const refresh = () => void refreshAccount();
    window.addEventListener('focus', refresh);
    return () => window.removeEventListener('focus', refresh);
  }, [address, modalOpen, refreshAccount]);

  const handleAddTrustline = async () => {
    if (!address) return;
    setTrustlineBusy(true);
    setSetupError(null);
    try {
      await addUsdcTrustline(address);
      await refreshAccount();
      window.dispatchEvent(new Event('star-market:refresh-balance'));
    } catch (cause) {
      setSetupError(cause instanceof Error ? cause.message : 'Could not add the USDC trustline.');
    } finally {
      setTrustlineBusy(false);
    }
  };

  const handleCopyAddress = () => {
    if (!address) return;
    navigator.clipboard?.writeText(address).catch(() => undefined);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1_600);
  };

  const disconnect = () => {
    clearWallet();
    setModalOpen(false);
  };

  const connect = async () => {
    setConnecting(true);
    setError(null);
    try {
      const presence = await withTimeout(
        isConnected(),
        3000,
        'Freighter did not respond. Install or enable the extension, then try again.',
      );
      if (presence.error || !presence.isConnected) {
        throw new Error('Freighter extension not detected. Install or enable it, then reload this page.');
      }

      const access = await withTimeout(
        requestAccess(),
        30_000,
        'Freighter did not return an address. Unlock the extension and try again.',
      );
      if (access.error) throw new Error(access.error.message);
      if (!access.address) throw new Error('Freighter did not return an address.');

      const details = await withTimeout(
        getNetworkDetails(),
        5_000,
        'Could not read the Freighter network.',
      );
      if (details.error) throw new Error(details.error.message);
      if (details.networkPassphrase !== TESTNET_PASSPHRASE) {
        throw new Error(`Switch Freighter to Stellar Testnet. It is currently on ${details.network || 'another network'}.`);
      }

      setAddress(access.address);
      setNetwork(details.network || 'Testnet');
      saveWallet({ address: access.address });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not connect to Freighter.');
    } finally {
      setConnecting(false);
    }
  };

  useEffect(() => {
    const saved = readSavedWallet();
    if (!saved) return;

    let cancelled = false;
    void (async () => {
      try {
        const allowed = await withTimeout(isAllowed(), 3_000, 'Freighter did not respond.');
        if (allowed.error || !allowed.isAllowed) {
          saveWallet(null);
          return;
        }
        const access = await withTimeout(getAddress(), 4_000, 'Freighter did not respond.');
        if (access.error || !access.address) {
          saveWallet(null);
          return;
        }
        const details = await withTimeout(getNetworkDetails(), 5_000, 'Freighter did not respond.');
        if (details.error || details.networkPassphrase !== TESTNET_PASSPHRASE) {
          saveWallet(null);
          return;
        }
        if (!cancelled) {
          setAddress(access.address);
          setNetwork(details.network || 'Testnet');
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
    if (!address) return;
    let cancelled = false;

    const checkAccount = async () => {
      try {
        const current = await withTimeout(getAddress(), 4_000, 'Freighter did not respond.');
        if (current.error || !current.address) throw new Error('Freighter account unavailable.');
        const details = await withTimeout(getNetworkDetails(), 4_000, 'Freighter did not respond.');
        if (details.error || details.networkPassphrase !== TESTNET_PASSPHRASE) {
          throw new Error('Freighter is not on Stellar Testnet.');
        }
        if (!cancelled) {
          setAddress(current.address);
          setNetwork(details.network || 'Testnet');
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
  }, [address, clearWallet]);

  const value = useMemo(
    () => ({ address, network, connecting, error, open, close, connect, disconnect }),
    [address, network, connecting, error],
  );

  return (
    <StellarWalletContext.Provider value={value}>
      {children}
      {modalOpen && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center p-4">
          <div
            className="absolute inset-0 bg-black/50 backdrop-blur-[2px]"
            onClick={close}
            aria-hidden="true"
          />
          <section
            role="dialog"
            aria-modal="true"
            aria-labelledby="wallet-modal-title"
            className="relative w-full max-w-[420px] max-h-[90vh] overflow-y-auto rounded-2xl border border-[#E5E7EB] dark:border-[#2F4156] bg-white dark:bg-[#1E2E3F] p-6 shadow-2xl animate-modal-in"
          >
            <button
              type="button"
              onClick={close}
              aria-label="Close wallet dialog"
              className="absolute right-4 top-4 p-1.5 rounded-lg text-[#6B7280] hover:bg-[#F4F5F7] dark:hover:bg-[#2C3F54] cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>

            <div className="flex items-center gap-2.5">
              <span className="w-9 h-9 rounded-xl bg-[#1652F0] text-white flex items-center justify-center">
                <Wallet className="w-4 h-4" />
              </span>
              <div>
                <div className="text-[11px] font-semibold uppercase tracking-wider text-[#1652F0]">
                  Stellar wallet
                </div>
                <h2
                  id="wallet-modal-title"
                  className="text-lg font-bold leading-tight text-[#15181C] dark:text-white"
                >
                  {address ? 'Wallet connected' : 'Connect your wallet'}
                </h2>
              </div>
            </div>

            {address ? (
              <div className="mt-5 space-y-3">
                <div className="rounded-xl border border-[#E5E7EB] dark:border-[#2F4156] bg-[#F8FAFC] dark:bg-[#16222E] p-3.5">
                  <div className="flex items-center justify-between gap-3">
                    <span className="text-xs text-[#6B7280] dark:text-[#94A3B8]">Address</span>
                    <code className="text-xs font-semibold text-[#15181C] dark:text-white">
                      {shortAddress(address)}
                    </code>
                  </div>
                  <div className="flex items-center justify-between gap-3 mt-2">
                    <span className="text-xs text-[#6B7280] dark:text-[#94A3B8]">Network</span>
                    <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#0F9D58]">
                      <Check className="w-3.5 h-3.5" />
                      {networkLabel(network)}
                    </span>
                  </div>
                </div>
                <div className="rounded-xl border border-[#E5E7EB] dark:border-[#2F4156] bg-[#F8FAFC] dark:bg-[#16222E] p-3.5">
                  <div className="flex items-center justify-between gap-3">
                    <span className="text-xs font-semibold text-[#15181C] dark:text-white">
                      Testnet funding
                    </span>
                    <button
                      type="button"
                      onClick={() => void refreshAccount()}
                      disabled={accountLoading}
                      aria-label="Refresh testnet balances"
                      className="p-1 rounded-md text-[#6B7280] hover:bg-white dark:hover:bg-[#27384B] disabled:opacity-50 cursor-pointer"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${accountLoading ? 'animate-spin' : ''}`} />
                    </button>
                  </div>

                  {accountLoading && !accountState ? (
                    <p className="mt-2 text-xs text-[#6B7280] dark:text-[#94A3B8]">Reading account…</p>
                  ) : (
                    <div className="mt-2 grid grid-cols-2 gap-2">
                      <div>
                        <div className="text-[10px] uppercase tracking-wide text-[#6B7280] dark:text-[#94A3B8]">XLM</div>
                        <div className="text-sm font-semibold tabular-nums text-[#15181C] dark:text-white">
                          {accountState ? (accountState.exists ? accountState.xlm.toFixed(2) : 'Not funded') : '—'}
                        </div>
                      </div>
                      <div>
                        <div className="text-[10px] uppercase tracking-wide text-[#6B7280] dark:text-[#94A3B8]">USDC</div>
                        <div className="text-sm font-semibold tabular-nums text-[#15181C] dark:text-white">
                          {accountState
                            ? accountState.trustline
                              ? accountState.usdc?.toFixed(2) ?? '0.00'
                              : 'No trustline'
                            : '—'}
                        </div>
                      </div>
                    </div>
                  )}

                  {accountState && !accountState.trustline && accountState.exists && (
                    <button
                      type="button"
                      onClick={() => void handleAddTrustline()}
                      disabled={trustlineBusy}
                      className="mt-2.5 w-full h-8 rounded-lg bg-[#1652F0] hover:bg-[#1040C8] disabled:opacity-60 text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      {trustlineBusy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                      {trustlineBusy ? 'Adding trustline…' : 'Add USDC trustline'}
                    </button>
                  )}

                  <div className="mt-2.5 grid grid-cols-2 gap-2">
                    <a
                      href={TESTNET_USDC_FAUCET_URL}
                      target="_blank"
                      rel="noreferrer"
                      className="h-8 rounded-lg border border-[#D1D5DB] dark:border-[#394D63] text-[11px] font-semibold text-[#15181C] dark:text-white hover:bg-white dark:hover:bg-[#27384B] inline-flex items-center justify-center gap-1"
                    >
                      Get testnet USDC <ExternalLink className="w-3 h-3" />
                    </a>
                    <a
                      href={`${TESTNET_XLM_FAUCET_URL}?addr=${encodeURIComponent(address)}`}
                      target="_blank"
                      rel="noreferrer"
                      className="h-8 rounded-lg border border-[#D1D5DB] dark:border-[#394D63] text-[11px] font-semibold text-[#15181C] dark:text-white hover:bg-white dark:hover:bg-[#27384B] inline-flex items-center justify-center gap-1"
                    >
                      Fund with XLM <ExternalLink className="w-3 h-3" />
                    </a>
                  </div>

                  <button
                    type="button"
                    onClick={handleCopyAddress}
                    className="mt-2 w-full h-8 rounded-lg text-[11px] font-semibold text-[#1652F0] dark:text-[#93C5FD] hover:bg-white dark:hover:bg-[#27384B] inline-flex items-center justify-center gap-1 cursor-pointer"
                  >
                    <Copy className="w-3 h-3" />
                    {copied ? 'Address copied' : 'Copy address for Circle faucet'}
                  </button>
                  <p className="mt-1 text-[10px] leading-relaxed text-[#6B7280] dark:text-[#94A3B8]">
                    Circle gives testnet USDC only after the USDC trustline exists. Funds are testnet-only.
                  </p>
                  {setupError && (
                    <p className="mt-2 text-[10px] font-medium leading-relaxed text-[#B91C2C] dark:text-[#F87171]">
                      {setupError}
                    </p>
                  )}
                </div>
                <button
                  type="button"
                  onClick={disconnect}
                  className="w-full h-10 rounded-lg border border-[#D1D5DB] dark:border-[#394D63] text-sm font-semibold text-[#B91C2C] hover:bg-[#FCECEE] dark:hover:bg-[#DC3545]/10 transition-colors cursor-pointer"
                >
                  Disconnect wallet
                </button>
              </div>
            ) : (
              <div className="mt-5">
                <p className="text-sm leading-relaxed text-[#4B5563] dark:text-[#CBD5E1]">
                  Connect Freighter on Stellar testnet to sign orders and move USDC into the
                  Stellar CLOB. Star Market never holds your key.
                </p>
                <button
                  type="button"
                  onClick={() => void connect()}
                  disabled={connecting}
                  className="mt-4 w-full h-11 rounded-lg bg-[#1652F0] hover:bg-[#1040C8] disabled:opacity-60 text-white text-sm font-semibold transition-colors cursor-pointer flex items-center justify-center gap-2"
                >
                  {connecting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Wallet className="w-4 h-4" />}
                  {connecting ? 'Waiting for Freighter…' : 'Connect Freighter'}
                </button>
                <p className="mt-3 text-[11px] leading-relaxed text-[#6B7280] dark:text-[#94A3B8]">
                  Freighter is a browser extension. Use the Stellar Testnet network.
                </p>
              </div>
            )}

            {error && (
              <p className="mt-4 rounded-lg bg-[#FCECEE] dark:bg-[#DC3545]/10 px-3 py-2 text-xs font-medium leading-relaxed text-[#B91C2C] dark:text-[#F87171]">
                {error}
              </p>
            )}

            <p className="mt-4 border-t border-[#F0F1F3] dark:border-[#2C3E50] pt-3 text-[10px] font-medium text-[#6B7280] dark:text-[#94A3B8]">
              Stellar testnet · Official USDC · Non-custodial
            </p>
          </section>
        </div>
      )}
    </StellarWalletContext.Provider>
  );
}

export function useStellarWallet(): StellarWalletContextValue {
  const value = useContext(StellarWalletContext);
  if (!value) throw new Error('useStellarWallet must be used inside StellarWalletProvider');
  return value;
}
