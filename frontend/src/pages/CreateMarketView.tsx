import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  CheckCircle2,
  ChevronDown,
  ExternalLink,
  Loader2,
  Search,
  Wallet,
  X,
} from 'lucide-react';
import {
  fetchApiMarkets,
  fetchAvailableGammaMarkets,
  fetchCuratorRequest,
  fetchHealth,
  previewCuratorReference,
  submitCuratorRequest,
  type CuratorCandidate,
  type CuratorRequest,
  type GammaMarket,
} from '../lib/api';
import { formatCents, formatVolume } from '../utils/format';
import {
  SIDE_SELL,
  centsToRawPrice,
  placeOrder,
  splitUsdc,
  usdcToStroops,
} from '../lib/clob';
import { fetchUsdcBalance } from '../lib/stellar';
import { useStellarWallet } from '../wallet/StellarWallet';
import type { Market } from '../types';
import { GammaMarketPicker } from '../components/GammaMarketPicker';

interface CreateMarketViewProps {
  markets: Market[];
  onCreated: () => Promise<void>;
  onOpenMarket: (marketId: string) => void;
}

const TERMINAL = new Set(['created', 'executed', 'error']);

function normalizeConditionId(value: string | undefined): string | null {
  if (!value) return null;
  const clean = value.replace(/^0x/, '').toLowerCase();
  return /^[0-9a-f]{64}$/.test(clean) ? clean : null;
}

export function CreateMarketView({ markets, onCreated, onOpenMarket }: CreateMarketViewProps) {
  const [reference, setReference] = useState('');
  const [candidates, setCandidates] = useState<CuratorCandidate[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const [previewing, setPreviewing] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [request, setRequest] = useState<CuratorRequest | null>(null);
  const [fundAmount, setFundAmount] = useState('10');
  const [funding, setFunding] = useState(false);
  const [fundError, setFundError] = useState<string | null>(null);
  const [fundedTx, setFundedTx] = useState<string | null>(null);
  const [usdcBalance, setUsdcBalance] = useState<number | null>(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [gammaMarkets, setGammaMarkets] = useState<GammaMarket[]>([]);
  const [gammaLoading, setGammaLoading] = useState(false);
  const [gammaError, setGammaError] = useState<string | null>(null);
  const [apiKnownConditionIds, setApiKnownConditionIds] = useState<string[]>([]);
  const [testnetMode, setTestnetMode] = useState(false);
  const gammaLoaded = useRef(false);
  const gammaRequest = useRef(false);
  const pickerRef = useRef<HTMLDivElement | null>(null);
  const { address, open: openWallet } = useStellarWallet();

  const knownConditionIds = useMemo(() => {
    const known = new Set<string>(apiKnownConditionIds);
    for (const market of markets) {
      for (const value of [market.conditionId, market.id]) {
        const normalized = normalizeConditionId(value);
        if (normalized) known.add(normalized);
      }
    }
    return known;
  }, [apiKnownConditionIds, markets]);

  const availableGammaMarkets = useMemo(() => {
    const seen = new Set<string>();
    return gammaMarkets.filter((market) => {
      const normalized = normalizeConditionId(market.conditionId);
      if (!normalized || knownConditionIds.has(normalized) || seen.has(normalized)) return false;
      if ((market.version ?? '').toLowerCase() === 'v2') return false;
      if (market.negRisk || market.negRiskOther || market.closed || market.archived) return false;
      seen.add(normalized);
      return true;
    });
  }, [gammaMarkets, knownConditionIds]);

  const selectedCandidate = useMemo(
    () => candidates.find((candidate) => candidate.condition_id === selected) ?? null,
    [candidates, selected],
  );

  useEffect(() => {
    if (!address) {
      setUsdcBalance(null);
      return;
    }
    let cancelled = false;
    void fetchUsdcBalance(address)
      .then((value) => {
        if (!cancelled) setUsdcBalance(value);
      })
      .catch(() => {
        if (!cancelled) setUsdcBalance(null);
      });
    return () => {
      cancelled = true;
    };
  }, [address]);

  useEffect(() => {
    let cancelled = false;
    void fetchHealth()
      .then((health) => {
        if (!cancelled) setTestnetMode(Boolean(health.testnet_mirror));
      })
      .catch(() => {
        if (!cancelled) setTestnetMode(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    void fetchApiMarkets(200, true)
      .then((rows) => {
        if (!cancelled) {
          setApiKnownConditionIds(rows.map((row) => row.market_id.toLowerCase()));
        }
      })
      .catch(() => {
        if (!cancelled) setApiKnownConditionIds([]);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!pickerOpen) return;
    const handleClick = (event: MouseEvent) => {
      if (pickerRef.current && !pickerRef.current.contains(event.target as Node)) {
        setPickerOpen(false);
      }
    };
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setPickerOpen(false);
    };
    document.addEventListener('mousedown', handleClick);
    document.addEventListener('keydown', handleKey);
    return () => {
      document.removeEventListener('mousedown', handleClick);
      document.removeEventListener('keydown', handleKey);
    };
  }, [pickerOpen]);

  useEffect(() => {
    if (!request || TERMINAL.has(request.status)) return;
    const timer = window.setInterval(async () => {
      try {
        const next = await fetchCuratorRequest(request.condition_id);
        setRequest({ ...next, market_id: next.market_id ?? request.market_id ?? null });
        if (next.status === 'created' || next.status === 'executed') {
          await onCreated();
        }
      } catch {
        // Keep the last known status; the queue is polled again.
      }
    }, 5_000);
    return () => window.clearInterval(timer);
  }, [request, onCreated]);

  const loadGammaMarkets = async (force = false) => {
    if (gammaRequest.current || (!force && gammaLoaded.current)) return;
    gammaRequest.current = true;
    setGammaLoading(true);
    setGammaError(null);
    try {
      const rows = await fetchAvailableGammaMarkets(150);
      setGammaMarkets(rows);
      gammaLoaded.current = true;
    } catch (cause) {
      setGammaError(cause instanceof Error ? cause.message : 'Could not load Gamma markets.');
      gammaLoaded.current = false;
    } finally {
      gammaRequest.current = false;
      setGammaLoading(false);
    }
  };

  const openPicker = () => {
    setPickerOpen(true);
    if (!gammaLoaded.current) void loadGammaMarkets();
  };

  const handlePreview = async (override?: string) => {
    const target = (override ?? reference).trim();
    setError(null);
    setCandidates([]);
    setSelected(null);
    setRequest(null);
    setFundError(null);
    setFundedTx(null);
    if (!target) {
      setError('Paste a Polymarket URL or condition id.');
      return;
    }
    setPickerOpen(false);
    setPreviewing(true);
    try {
      const preview = await previewCuratorReference(target);
      setTestnetMode(Boolean(preview.testnet_mode || preview.candidates.some((candidate) => candidate.testnet_only)));
      setCandidates(preview.candidates);
      const eligible = preview.candidates.find((candidate) => candidate.eligible);
      setSelected(eligible?.condition_id ?? null);
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : 'Could not preview this market';
      setError(
        message.includes('Condition must be a direct CTF market')
          ? `${message} Real Polymarket conditions are on Polygon mainnet; this deployment is checking the Amoy mock CTF.`
          : message,
      );
    } finally {
      setPreviewing(false);
    }
  };

  const handleSelectGamma = (market: GammaMarket) => {
    const normalized = normalizeConditionId(market.conditionId);
    if (!normalized) return;
    const conditionId = `0x${normalized}`;
    setReference(conditionId);
    setPickerOpen(false);
    void handlePreview(conditionId);
  };

  const handleSubmit = async () => {
    if (!selectedCandidate) return;
    setSubmitting(true);
    setError(null);
    setFundError(null);
    setFundedTx(null);
    try {
      const response = await submitCuratorRequest(selectedCandidate.condition_id, note);
      const next = await fetchCuratorRequest(selectedCandidate.condition_id).catch(() => null);
      setRequest(
        next
          ? { ...next, market_id: response.market_id }
          : {
              condition_id: response.condition_id,
              question: response.question,
              market_id: response.market_id,
              status: response.status,
              note: note || null,
              close_at: response.close_at ?? null,
              refund_after: response.refund_after ?? null,
              stellar_tx: null,
              relay_tx: null,
              error: null,
              created_at: null,
              updated_at: null,
            },
      );
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not submit this market');
    } finally {
      setSubmitting(false);
    }
  };

  const handleFund = async () => {
    if (!address) {
      openWallet();
      return;
    }
    if (!request?.market_id) return;
    const amount = Number(fundAmount);
    if (!Number.isFinite(amount) || amount <= 0) {
      setFundError('Enter a USDC amount greater than zero.');
      return;
    }
    setFunding(true);
    setFundError(null);
    try {
      const market = markets.find((item) => item.id === request.market_id);
      if (!market) {
        throw new Error('Wait for this market to appear in the index before funding it.');
      }
      const amountStroops = usdcToStroops(amount);
      const result = await splitUsdc(request.market_id, amountStroops, address);
      setFundedTx(result.hash);

      const seedCents =
        market.type === 'binary' ? 50 : Math.max(1, Math.floor(100 / market.outcomes.length));
      for (let index = 0; index < market.outcomes.length; index += 1) {
        await placeOrder({
          marketId: market.id,
          outcome: index,
          side: SIDE_SELL,
          priceRaw: centsToRawPrice(seedCents),
          amountStroops,
          address,
        });
      }

      setUsdcBalance(await fetchUsdcBalance(address).catch(() => null));
      await onCreated();
    } catch (cause) {
      setFundError(cause instanceof Error ? cause.message : 'Could not fund this market.');
    } finally {
      setFunding(false);
    }
  };

  const canFund =
    Boolean(request?.market_id) &&
    (request?.status === 'created' || request?.status === 'ready') &&
    (!request?.close_at || request.close_at * 1_000 > Date.now());

  return (
    <div className="max-w-[1120px] mx-auto px-4 lg:px-6 py-6">
      <div className="max-w-[720px]">
        <div className="text-[11px] font-semibold uppercase tracking-wider text-[#1652F0] dark:text-[#60A5FA]">
          Market creation
        </div>
        <h1 className="mt-1 text-2xl font-bold tracking-tight text-[#15181C] dark:text-white">
          Create a market on Stellar
        </h1>
        <p className="mt-1 text-sm text-[#6B7280] dark:text-[#94A3B8]">
          Choose an active Polymarket Gamma market, preview it, then create and fund the Stellar
          market. The Polygon result is relayed through Axelar; USDC stays on Stellar.
        </p>
      </div>

      {testnetMode && (
        <div className="mt-4 rounded-xl border border-[#F59E0B]/40 bg-[#FFFBEB] px-4 py-3 text-[#92400E] shadow-sm dark:border-[#F59E0B]/30 dark:bg-[#3A2A12] dark:text-[#FCD34D]">
          <div className="flex items-start gap-2.5">
            <span className="mt-0.5 rounded-md bg-[#FEF3C7] px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-[#92400E] dark:bg-[#5A3D15] dark:text-[#FDE68A]">
              Testnet
            </span>
            <div className="min-w-0 text-xs leading-relaxed">
              <span className="font-semibold">Testnet limitation.</span> This curator is
              using the Amoy mock CTF. Real Polymarket conditions exist only on Polygon
              mainnet. The keeper can create and fund the Stellar market here, but no
              Polygon result can be relayed, so this market is refund-only after its refund
              deadline.
            </div>
          </div>
        </div>
      )}

      <div className="mt-5 rounded-2xl border border-[#E5E7EB] bg-white p-4 shadow-sm dark:border-[#2C3E50] dark:bg-[#233242]">
        <div className="flex items-center justify-between gap-3">
          <label htmlFor="curator-reference" className="text-xs font-semibold text-[#374151] dark:text-[#E2E8F0]">
            Choose a market
          </label>
          <span className="text-[10px] font-medium uppercase tracking-wider text-[#6B7280] dark:text-[#94A3B8]">
            Gamma API
          </span>
        </div>
        <div className="mt-1.5 flex flex-col gap-2 sm:flex-row">
          <div ref={pickerRef} className="relative min-w-0 flex-1">
            <div className="relative">
              <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#6B7280] dark:text-[#94A3B8]" />
              <input
                id="curator-reference"
                value={reference}
                onChange={(event) => {
                  setReference(event.target.value);
                  setPickerOpen(false);
                }}
                onFocus={openPicker}
                onClick={openPicker}
                placeholder="Search or paste a Polymarket URL"
                aria-haspopup="listbox"
                aria-expanded={pickerOpen}
                className="h-11 w-full rounded-xl border border-[#D1D5DB] bg-[#F9FAFB] pl-10 pr-10 text-sm text-[#15181C] shadow-sm outline-none transition-colors placeholder:text-[#6B7280] hover:border-[#B8C0CC] focus:border-[#1652F0] focus:bg-white focus:ring-2 focus:ring-[#1652F0]/10 dark:border-[#394D63] dark:bg-[#16222E] dark:text-white dark:placeholder:text-[#94A3B8] dark:hover:border-[#4A627A] dark:focus:bg-[#16222E]"
              />
              {reference ? (
                <button
                  type="button"
                  onClick={() => {
                    setReference('');
                    setCandidates([]);
                    setSelected(null);
                    setRequest(null);
                    setPickerOpen(true);
                    if (!gammaLoaded.current) void loadGammaMarkets();
                  }}
                  aria-label="Clear market reference"
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-md p-1 text-[#6B7280] hover:bg-[#F0F1F3] hover:text-[#15181C] dark:hover:bg-[#2C3F54] dark:hover:text-white"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              ) : (
                <ChevronDown className="pointer-events-none absolute right-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#6B7280] dark:text-[#94A3B8]" />
              )}
            </div>
            {pickerOpen && (
              <GammaMarketPicker
                markets={availableGammaMarkets}
                loading={gammaLoading}
                error={gammaError}
                onClose={() => setPickerOpen(false)}
                onRetry={() => void loadGammaMarkets(true)}
                onSelect={handleSelectGamma}
              />
            )}
          </div>
          <button
            type="button"
            onClick={() => void handlePreview()}
            disabled={previewing}
            className="h-11 shrink-0 rounded-xl bg-[#1652F0] px-4 text-sm font-semibold text-white shadow-sm transition-colors hover:bg-[#1040C8] disabled:opacity-60 inline-flex items-center justify-center gap-1.5"
          >
            {previewing ? <Loader2 className="w-4 h-4 animate-spin" /> : <Search className="w-4 h-4" />}
            Preview
          </button>
        </div>
        <p className="mt-2 text-[11px] leading-relaxed text-[#6B7280] dark:text-[#94A3B8]">
          Pick an active direct CTF Gamma market that is not on Stellar yet, or paste a
          Polymarket URL or condition id. V2, neg-risk, closed, and already-listed markets
          are hidden.
        </p>
        {error && <p className="mt-2 text-xs text-[#DC3545]">{error}</p>}
      </div>

      {candidates.length > 0 && (
        <div className="mt-5 grid grid-cols-1 lg:grid-cols-[1fr_340px] gap-4">
          <div className="space-y-3">
            {candidates.map((candidate) => {
              const isSelected = candidate.condition_id === selected;
              return (
                <button
                  key={candidate.condition_id}
                  type="button"
                  disabled={!candidate.eligible}
                  onClick={() => setSelected(candidate.condition_id)}
                  className={`w-full rounded-xl border bg-white dark:bg-[#233242] p-4 text-left transition-colors ${
                    isSelected
                      ? 'border-[#1652F0] ring-2 ring-[#1652F0]/15'
                      : 'border-[#E5E7EB] dark:border-[#2C3E50] hover:border-[#CFD5DD] dark:hover:border-[#3E556E]'
                  } disabled:opacity-60`}
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="text-sm font-semibold text-[#15181C] dark:text-white">
                        {candidate.question}
                      </div>
                      <div className="mt-1 flex flex-wrap items-center gap-2 text-[11px] text-[#6B7280] dark:text-[#94A3B8]">
                        <span>{formatVolume(candidate.volume)} Vol.</span>
                        <span>·</span>
                        <span>{formatVolume(candidate.liquidity)} Liquidity</span>
                        <span>·</span>
                        <span>Closes {new Date(candidate.close_at * 1_000).toLocaleString()}</span>
                      </div>
                    </div>
                    {isSelected && <CheckCircle2 className="w-5 h-5 text-[#1652F0] shrink-0" />}
                  </div>

                  <div className="mt-3 flex flex-wrap gap-2">
                    {candidate.outcomes.map((outcome) => (
                      <span
                        key={outcome.label}
                        className="inline-flex items-center gap-1 rounded-md bg-[#F4F5F7] dark:bg-[#16222E] px-2 py-1 text-xs font-semibold text-[#374151] dark:text-[#E2E8F0]"
                      >
                        <span className="truncate max-w-[180px]">{outcome.label}</span>
                        <span className="font-mono-tabular text-[#6B7280] dark:text-[#94A3B8]">
                          {outcome.price === null
                            ? '—'
                            : outcome.price <= 0
                              ? '<1¢'
                              : outcome.price >= 100
                                ? '>99¢'
                                : formatCents(outcome.price)}
                        </span>
                      </span>
                    ))}
                  </div>

                  {!candidate.eligible && (
                    <div className="mt-3 text-xs font-medium text-[#DC3545]">
                      {candidate.reason || 'This market is not eligible.'}
                    </div>
                  )}
                  {candidate.testnet_only && (
                    <div className="mt-3 rounded-lg border border-[#F59E0B]/30 bg-[#FFFBEB] px-2.5 py-2 text-[11px] font-medium text-[#92400E] dark:border-[#F59E0B]/20 dark:bg-[#3A2A12] dark:text-[#FCD34D]">
                      Testnet mirror only — no Polygon result relay. This market is
                      refund-only after the refund deadline.
                    </div>
                  )}
                  {candidate.eligible && (
                    <div className="mt-3 flex items-center gap-2 text-[11px] text-[#6B7280] dark:text-[#94A3B8]">
                      <span>Refund after {new Date(candidate.refund_after * 1_000).toLocaleString()}</span>
                      <a
                        href={candidate.source_url}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 font-semibold text-[#1652F0] dark:text-[#60A5FA]"
                      >
                        Source <ExternalLink className="w-3 h-3" />
                      </a>
                    </div>
                  )}
                </button>
              );
            })}
          </div>

          <aside className="rounded-xl border border-[#E5E7EB] dark:border-[#2C3E50] bg-white dark:bg-[#233242] p-4 h-fit lg:sticky lg:top-[88px]">
            <h2 className="text-sm font-bold text-[#15181C] dark:text-white">Create and fund</h2>
            <div className="mt-3 text-xs text-[#6B7280] dark:text-[#94A3B8]">
              Queue the Stellar market, then seed its YES/NO book with USDC. The Polygon result
              is relayed through Axelar and holders settle in Stellar USDC.
            </div>

            <label htmlFor="curator-note" className="mt-4 block text-xs font-semibold text-[#374151] dark:text-[#E2E8F0]">
              Curator note (optional)
            </label>
            <textarea
              id="curator-note"
              value={note}
              onChange={(event) => setNote(event.target.value)}
              rows={3}
              className="mt-1.5 w-full rounded-lg border border-[#D1D5DB] dark:border-[#394D63] bg-white dark:bg-[#16222E] px-3 py-2 text-sm text-[#15181C] dark:text-white outline-none focus:border-[#1652F0]"
              placeholder="Rules, source, or contact (optional)"
            />

            <button
              type="button"
              onClick={() => void handleSubmit()}
              disabled={!selectedCandidate || submitting}
              className="mt-3 w-full h-10 rounded-lg bg-[#0F9D58] hover:bg-[#0B7A43] text-white text-sm font-semibold inline-flex items-center justify-center gap-1.5 disabled:opacity-60"
            >
              {submitting ? <Loader2 className="w-4 h-4 animate-spin" /> : <ArrowRight className="w-4 h-4" />}
              Queue market
            </button>

            {request && (
              <div className="mt-4 rounded-lg border border-[#E5E7EB] dark:border-[#33465D] p-3">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-[#15181C] dark:text-white">Create status</span>
                  <span className="capitalize text-[#1652F0] dark:text-[#93C5FD]">{request.status}</span>
                </div>
                {request.market_id &&
                  ['created', 'ready', 'relayed', 'executed'].includes(request.status) && (
                    <button
                      type="button"
                      onClick={() => onOpenMarket(request.market_id as string)}
                      className="mt-2 inline-flex items-center gap-1 text-xs font-semibold text-[#0F9D58]"
                    >
                      Open market <ArrowRight className="w-3 h-3" />
                    </button>
                  )}
                {request.error && <div className="mt-2 text-xs text-[#DC3545]">{request.error}</div>}
              </div>
            )}

            {canFund && (
              <div className="mt-4 rounded-lg border border-[#BBE5C8] dark:border-[#1F6B45] bg-[#F0FBF4] dark:bg-[#143527] p-3">
                <div className="flex items-center gap-1.5 text-xs font-bold text-[#0F7A42] dark:text-[#6EE7A8]">
                  <Wallet className="w-3.5 h-3.5" />
                  Fund the book
                </div>
                <p className="mt-1 text-[11px] text-[#4B5563] dark:text-[#CBD5E1]">
                  Split USDC and seed resting asks at {markets.find((item) => item.id === request?.market_id)?.type === 'binary' ? '50¢' : 'equal prices'} so users can trade immediately.
                  {usdcBalance !== null ? ` Available: ${usdcBalance.toFixed(2)} USDC.` : ''}
                </p>
                <div className="mt-2 flex gap-2">
                  <input
                    type="number"
                    min="0.01"
                    step="0.01"
                    value={fundAmount}
                    onChange={(event) => setFundAmount(event.target.value)}
                    aria-label="USDC amount to fund"
                    className="h-9 min-w-0 flex-1 rounded-lg border border-[#BBE5C8] dark:border-[#2A6B4B] bg-white dark:bg-[#16222E] px-2.5 text-xs text-[#15181C] dark:text-white outline-none focus:border-[#0F9D58]"
                  />
                  <button
                    type="button"
                    onClick={() => void handleFund()}
                    disabled={funding}
                    className="h-9 px-3 rounded-lg bg-[#0F9D58] hover:bg-[#0B7A43] text-white text-xs font-semibold inline-flex items-center justify-center gap-1 disabled:opacity-60"
                  >
                    {funding ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Wallet className="w-3.5 h-3.5" />
                    )}
                    {address ? 'Fund & seed' : 'Connect wallet'}
                  </button>
                </div>
                {fundError && <div className="mt-2 text-[11px] text-[#DC3545]">{fundError}</div>}
                {fundedTx && (
                  <a
                    href={`https://stellar.expert/explorer/testnet/tx/${fundedTx}`}
                    target="_blank"
                    rel="noreferrer"
                    className="mt-2 inline-flex items-center gap-1 text-[11px] font-semibold text-[#0F7D45] dark:text-[#6EE7A8]"
                  >
                    Funded <ExternalLink className="w-3 h-3" />
                  </a>
                )}
              </div>
            )}
          </aside>
        </div>
      )}
    </div>
  );
}
