import { useEffect, useState } from 'react';
import {
  ArrowLeft,
  BadgeCheck,
  Bookmark,
  Check,
  ChevronDown,
  ChevronUp,
  RotateCcw,
  Share2,
  ThumbsUp,
  X,
} from 'lucide-react';
import type {
  Market,
  MarketComment,
  MarketOutcome,
  OrderBook,
  Position,
  Timeframe,
  TradeActivity,
} from '../types';
import { bookForOutcome, shortAddress } from '../lib/adapters';
import { fetchApiBook, type ApiBookResponse } from '../lib/api';
import { isTradingClosed } from '../lib/marketStatus';
import {
  formatCents,
  formatCurrency,
  formatProb,
  formatShares,
  formatVolume,
} from '../utils/format';
import { MarketThumb } from './MarketThumb';
import { OrderBookPanel } from './OrderBookPanel';
import { ProbabilityChart } from './ProbabilityChart';
import { TradePanel } from './TradePanel';

interface MarketDetailProps {
  market: Market;
  isBookmarked: boolean;
  cashBalance: number;
  positions: Position[];
  activity: TradeActivity[];
  onBack: () => void;
  onToggleBookmark: (marketId: string) => void;
  onAddComment: (marketId: string, body: string) => void;
  onToggleLikeComment: (marketId: string, commentId: string) => void;
  onExecuteTrade: (params: {
    market: Market;
    outcome: MarketOutcome;
    outcomeIndex: number;
    action: 'Buy' | 'Sell';
    side: 'Yes' | 'No';
    orderType: 'Market' | 'Limit';
    amountUsd: number;
    shares: number;
    priceCents: number;
  }) => Promise<boolean>;
  onRedeem: (market: Market) => Promise<boolean>;
  onRefund: (market: Market) => Promise<boolean>;
  onRefresh: () => Promise<void>;
}

const EMPTY_BOOK: OrderBook = { asks: [], bids: [], spread: 0, lastPrice: 0 };

export function MarketDetail({
  market,
  isBookmarked,
  cashBalance,
  positions,
  activity,
  onBack,
  onToggleBookmark,
  onAddComment,
  onToggleLikeComment,
  onExecuteTrade,
  onRedeem,
  onRefund,
  onRefresh,
}: MarketDetailProps) {
  const [timeframe, setTimeframe] = useState<Timeframe>('1M');
  const [selectedOutcomeId, setSelectedOutcomeId] = useState(market.outcomes[0]?.id ?? '');
  const [tradeSide, setTradeSide] = useState<'Yes' | 'No'>('Yes');
  const [orderType, setOrderType] = useState<'Market' | 'Limit'>('Market');
  const [limitPriceOverride, setLimitPriceOverride] = useState<number | null>(null);
  const [bookSide, setBookSide] = useState<'Yes' | 'No'>('Yes');
  const [apiBook, setApiBook] = useState<ApiBookResponse | null>(null);
  const [bookLoading, setBookLoading] = useState(true);
  const [now, setNow] = useState(() => Math.floor(Date.now() / 1_000));
  const [busy, setBusy] = useState(false);
  const [expandedOutcomeId, setExpandedOutcomeId] = useState<string | null>(
    market.type === 'multi' ? market.outcomes[0]?.id ?? null : null,
  );
  const [rulesExpanded, setRulesExpanded] = useState(true);
  const [lowerTab, setLowerTab] = useState<'comments' | 'holders' | 'activity'>('comments');
  const [commentInput, setCommentInput] = useState('');
  const [copied, setCopied] = useState(false);
  const [mobileSheetOpen, setMobileSheetOpen] = useState(false);
  const [visibleChartIds, setVisibleChartIds] = useState<string[]>(
    market.outcomes.slice(0, 4).map((o) => o.id),
  );

  const activeOutcome =
    market.outcomes.find((o) => o.id === selectedOutcomeId) ?? market.outcomes[0];
  const activeOutcomeIndex =
    market.type === 'binary'
      ? tradeSide === 'Yes'
        ? 0
        : 1
      : (activeOutcome.index ?? market.outcomes.findIndex((outcome) => outcome.id === activeOutcome.id));
  const tradeOutcome =
    market.type === 'binary'
      ? market.outcomes[activeOutcomeIndex] ?? activeOutcome
      : activeOutcome;
  const tradeBook = apiBook ? bookForOutcome(apiBook, activeOutcomeIndex) : EMPTY_BOOK;
  const bookOutcomeIndex =
    market.type === 'binary'
      ? bookSide === 'Yes'
        ? 0
        : 1
      : activeOutcomeIndex;
  const bookPanel = apiBook ? bookForOutcome(apiBook, bookOutcomeIndex) : EMPTY_BOOK;

  const ownedPosition = positions.find(
    (p) => p.marketId === market.id && p.outcomeId === tradeOutcome.id,
  );

  const marketActivity = activity.filter((a) => a.marketId === market.id);

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Math.floor(Date.now() / 1_000)), 1_000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    let cancelled = false;
    let inFlight = false;

    const load = async (showLoading: boolean) => {
      if (inFlight) return;
      inFlight = true;
      if (showLoading) setBookLoading(true);
      try {
        const next = await fetchApiBook(market.id);
        if (!cancelled) setApiBook(next);
      } catch {
        if (!cancelled && showLoading) setApiBook(null);
      } finally {
        inFlight = false;
        if (!cancelled && showLoading) setBookLoading(false);
      }
    };

    void load(true);
    const timer = window.setInterval(() => {
      if (!isTradingClosed(market)) void load(false);
    }, 5_000);

    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [market.id, market.closeAt, market.paused, market.resolved, market.status]);

  const refreshBook = async () => {
    setBookLoading(true);
    try {
      setApiBook(await fetchApiBook(market.id));
    } catch {
      setApiBook(null);
    } finally {
      setBookLoading(false);
    }
    await onRefresh().catch(() => undefined);
  };

  const handleShare = () => {
    navigator.clipboard?.writeText(window.location.href).catch(() => undefined);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  const handleOrderBookPricePick = (priceCents: number) => {
    setOrderType('Limit');
    setTradeSide(bookSide);
    setLimitPriceOverride(priceCents);
    if (window.innerWidth < 1024) {
      setMobileSheetOpen(true);
    }
  };

  const execute = async (params: Parameters<MarketDetailProps['onExecuteTrade']>[0]) => {
    setBusy(true);
    try {
      const ok = await onExecuteTrade(params);
      if (ok) await refreshBook();
      return ok;
    } finally {
      setBusy(false);
    }
  };

  const redeem = async () => {
    setBusy(true);
    try {
      const ok = await onRedeem(market);
      if (ok) await refreshBook();
    } finally {
      setBusy(false);
    }
  };

  const refund = async () => {
    setBusy(true);
    try {
      const ok = await onRefund(market);
      if (ok) await refreshBook();
    } finally {
      setBusy(false);
    }
  };

  const handleToggleChartOutcome = (outcomeId: string) => {
    setVisibleChartIds((prev) => {
      if (prev.includes(outcomeId)) {
        return prev.length === 1 ? prev : prev.filter((id) => id !== outcomeId);
      }
      return [...prev, outcomeId];
    });
  };

  const handlePostComment = (e: React.FormEvent) => {
    e.preventDefault();
    if (!commentInput.trim()) return;
    onAddComment(market.id, commentInput.trim());
    setCommentInput('');
  };

  const delta = activeOutcome.change24h;
  const isUp = delta >= 0;
  const winnerLabel =
    market.winningOutcome != null
      ? (market.outcomes[market.winningOutcome]?.label ?? `Outcome ${market.winningOutcome + 1}`)
      : null;
  const refundOpen =
    !market.resolved &&
    typeof market.refundAfter === 'number' &&
    now >= market.refundAfter;
  const canClaim = market.resolved === true || refundOpen;
  const hasClaimablePosition = positions.some(
    (position) => position.marketId === market.id && position.shares > 0,
  );

  return (
    <div className="max-w-[1280px] mx-auto px-4 lg:px-6 pt-4 pb-24 lg:pb-16">
      {/* Top Breadcrumb / Back */}
      <div className="flex items-center justify-between gap-3 mb-4">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-1.5 text-sm font-medium text-[#6B7280] dark:text-[#94A3B8] hover:text-[#15181C] dark:hover:text-white transition-colors cursor-pointer"
        >
          <ArrowLeft className="w-4 h-4" />
          <span>Markets</span>
          <span className="text-[#CBD5E1] dark:text-[#475569]">/</span>
          <span className="text-[#15181C] dark:text-white">{market.category}</span>
        </button>

        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => onToggleBookmark(market.id)}
            aria-label={isBookmarked ? 'Remove bookmark' : 'Bookmark market'}
            className={`w-9 h-9 rounded-lg flex items-center justify-center transition-colors cursor-pointer ${
              isBookmarked
                ? 'bg-[#1652F0]/10 text-[#1652F0] dark:text-[#60A5FA]'
                : 'text-[#6B7280] dark:text-[#94A3B8] hover:bg-[#F4F5F7] dark:hover:bg-[#233242]'
            }`}
          >
            <Bookmark className="w-4 h-4" fill={isBookmarked ? 'currentColor' : 'none'} />
          </button>
          <button
            type="button"
            onClick={handleShare}
            aria-label="Share market"
            className="w-9 h-9 rounded-lg flex items-center justify-center text-[#6B7280] dark:text-[#94A3B8] hover:bg-[#F4F5F7] dark:hover:bg-[#233242] transition-colors cursor-pointer"
          >
            {copied ? (
              <Check className="w-4 h-4 text-[#0F9D58]" />
            ) : (
              <Share2 className="w-4 h-4" />
            )}
          </button>
        </div>
      </div>

      {canClaim && (
        <div className="mb-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-xl border border-[#BBE5C8] dark:border-[#1F6B45] bg-[#F0FBF4] dark:bg-[#143527] px-4 py-3">
          <div className="flex items-start gap-2.5 min-w-0">
            {market.resolved ? (
              <BadgeCheck className="w-5 h-5 text-[#0F9D58] dark:text-[#34D399] shrink-0 mt-0.5" />
            ) : (
              <RotateCcw className="w-5 h-5 text-[#1652F0] dark:text-[#60A5FA] shrink-0 mt-0.5" />
            )}
            <div className="min-w-0">
              <div className="text-sm font-bold text-[#15181C] dark:text-white">
                {market.resolved
                  ? market.winningOutcome === 255
                    ? 'Market resolved as void'
                    : `Resolved: ${winnerLabel}`
                  : 'Refund window is open'}
              </div>
              <div className="text-xs text-[#4B5563] dark:text-[#CBD5E1] mt-0.5">
                {market.resolved && market.winningOutcome !== 255
                  ? 'Redeem your winning shares in Stellar USDC.'
                  : 'Claim your position back in Stellar USDC.'}
              </div>
            </div>
          </div>
          {hasClaimablePosition ? (
            <button
              type="button"
              onClick={() => void (market.resolved && market.winningOutcome !== 255 ? redeem() : refund())}
              disabled={busy}
              className="h-9 px-4 rounded-lg bg-[#0F9D58] hover:bg-[#0B7A43] text-white text-xs font-bold disabled:opacity-60 shrink-0"
            >
              {busy
                ? 'Confirm in Freighter…'
                : market.resolved && market.winningOutcome !== 255
                  ? 'Redeem winnings'
                  : 'Refund position'}
            </button>
          ) : (
            <span className="text-xs font-medium text-[#6B7280] dark:text-[#94A3B8] shrink-0">
              No position to claim
            </span>
          )}
        </div>
      )}

      {/* Main 2-column layout (1fr content + 360px sticky right rail) */}
      <div className="grid grid-cols-1 lg:grid-cols-[1fr_360px] gap-8 items-start">
        {/* LEFT COLUMN */}
        <div className="min-w-0 space-y-6">
          {/* Header */}
          <div className="flex items-start gap-4">
            <MarketThumb
              imageUrl={market.imageUrl}
              monogram={market.iconMonogram}
              bg={market.iconBg}
              alt={market.title}
              size="lg"
            />
            <div className="min-w-0 flex-1">
              <h1 className="text-[22px] sm:text-[28px] font-bold tracking-tight leading-[1.2] text-[#15181C] dark:text-white text-balance">
                {market.title}
              </h1>
              <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 mt-2 text-xs font-medium text-[#6B7280] dark:text-[#94A3B8]">
                <span className="tabular-nums font-semibold text-[#15181C] dark:text-[#E2E8F0]">
                  {formatVolume(market.volumeTotal)} Vol.
                </span>
                <span aria-hidden="true">·</span>
                <span>Ends {market.endDate}</span>
                <span aria-hidden="true">·</span>
                <span className="tabular-nums">Liquidity {formatVolume(market.liquidity)}</span>
              </div>
            </div>
          </div>

          {/* Probability Big Display for Binary */}
          {market.type === 'binary' && (
            <div className="flex items-baseline gap-2.5">
              <span className="text-3xl font-bold tabular-nums text-[#1652F0] dark:text-[#60A5FA]">
                {formatProb(activeOutcome.probability)} {market.priceSource === 'gamma' ? 'Polymarket chance' : 'chance'}
              </span>
              <span
                className={`text-sm font-semibold tabular-nums ${
                  isUp ? 'text-[#0F9D58] dark:text-[#34D399]' : 'text-[#DC3545] dark:text-[#F87171]'
                }`}
              >
                {isUp ? '▲' : '▼'} {Math.abs(delta).toFixed(2)}% today
              </span>
            </div>
          )}

          {/* Chart */}
          <div className="pt-1">
            <ProbabilityChart
              history={market.history[timeframe]}
              outcomes={market.outcomes}
              isBinary={market.type === 'binary'}
              timeframe={timeframe}
              onTimeframeChange={setTimeframe}
              height={280}
              selectedOutcomeIds={market.type === 'multi' ? visibleChartIds : undefined}
              onToggleOutcome={handleToggleChartOutcome}
              historySource={market.historySource}
            />
          </div>

          {/* Binary Order Book */}
          {market.type === 'binary' && (
            <OrderBookPanel
              book={bookPanel}
              side={bookSide}
              onSideChange={setBookSide}
              onPickPrice={handleOrderBookPricePick}
              loading={bookLoading}
            />
          )}

          {/* Multi-Outcome Interactive Rows + Expandable Order Book */}
          {market.type === 'multi' && (
            <section className="rounded-xl border border-[#E5E7EB] dark:border-[#2C3E50] bg-white dark:bg-[#233242] overflow-hidden">
              <div className="grid grid-cols-[1fr_auto_auto] items-center gap-4 px-4 py-2.5 text-[11px] font-semibold text-[#6B7280] dark:text-[#94A3B8] border-b border-[#E5E7EB] dark:border-[#2C3E50]">
                <span>Outcome</span>
                <span className="text-right">Chance</span>
                <span className="w-[152px] sm:w-[180px] text-right">Trade</span>
              </div>

              <div className="divide-y divide-[#F0F1F3] dark:divide-[#2C3E50]">
                {market.outcomes.map((out) => {
                  const isExpanded = expandedOutcomeId === out.id;
                  const isSelected = selectedOutcomeId === out.id;
                  const up = out.change24h >= 0;
                  return (
                    <div
                      key={out.id}
                      className={isSelected ? 'bg-[#F8FAFF] dark:bg-[#1E2E3F]' : ''}
                    >
                      <div className="flex flex-wrap sm:flex-nowrap items-center justify-between gap-3 px-4 py-3.5">
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedOutcomeId(out.id);
                            setExpandedOutcomeId(isExpanded ? null : out.id);
                          }}
                          className="flex items-center gap-2.5 min-w-0 flex-1 text-left cursor-pointer"
                        >
                          <span
                            className="w-2.5 h-2.5 rounded-full shrink-0"
                            style={{ backgroundColor: out.color }}
                          />
                          <div className="min-w-0">
                            <div className="text-sm font-semibold text-[#15181C] dark:text-white truncate">
                              {out.label}
                            </div>
                            <div className="text-xs text-[#6B7280] dark:text-[#94A3B8] tabular-nums">
                              {formatVolume(out.volume)} Vol.
                            </div>
                          </div>
                          {isExpanded ? (
                            <ChevronUp className="w-4 h-4 text-[#9CA3AF] shrink-0 ml-1" />
                          ) : (
                            <ChevronDown className="w-4 h-4 text-[#9CA3AF] shrink-0 ml-1" />
                          )}
                        </button>

                        <div className="flex items-center gap-3 shrink-0 w-full sm:w-auto justify-between sm:justify-end">
                          <div className="text-left sm:text-right min-w-[60px]">
                            <div className="text-base font-bold tabular-nums text-[#15181C] dark:text-white leading-tight">
                              {formatProb(out.probability)}
                            </div>
                            <div
                              className={`text-[11px] font-semibold tabular-nums ${
                                up
                                  ? 'text-[#0F9D58] dark:text-[#34D399]'
                                  : 'text-[#DC3545] dark:text-[#F87171]'
                              }`}
                            >
                              {up ? '▲' : '▼'} {Math.abs(out.change24h).toFixed(2)}%
                            </div>
                          </div>

                          <div className="flex items-center gap-1.5">
                            {market.type === 'binary' ? (
                              <>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setSelectedOutcomeId(out.id);
                                    setTradeSide('Yes');
                                    if (window.innerWidth < 1024) setMobileSheetOpen(true);
                                  }}
                                  className="h-9 px-3 rounded-lg bg-[#E8F5EE] dark:bg-[#0F9D58]/15 hover:bg-[#0F9D58] text-[#0B7A43] dark:text-[#34D399] hover:text-white text-xs font-bold transition-colors whitespace-nowrap cursor-pointer"
                                >
                                  Buy Yes {formatCents(out.probability)}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setSelectedOutcomeId(out.id);
                                    setTradeSide('No');
                                    if (window.innerWidth < 1024) setMobileSheetOpen(true);
                                  }}
                                  className="h-9 px-3 rounded-lg bg-[#FCECEE] dark:bg-[#DC3545]/15 hover:bg-[#DC3545] text-[#B91C2C] dark:text-[#F87171] hover:text-white text-xs font-bold transition-colors whitespace-nowrap cursor-pointer"
                                >
                                  Buy No {formatCents(100 - out.probability)}
                                </button>
                              </>
                            ) : (
                              <button
                                type="button"
                                onClick={() => {
                                  setSelectedOutcomeId(out.id);
                                  setTradeSide('Yes');
                                  if (window.innerWidth < 1024) setMobileSheetOpen(true);
                                }}
                                className="h-9 px-3 rounded-lg bg-[#E8F5EE] dark:bg-[#0F9D58]/15 hover:bg-[#0F9D58] text-[#0B7A43] dark:text-[#34D399] hover:text-white text-xs font-bold transition-colors whitespace-nowrap cursor-pointer"
                              >
                                Buy {out.label} {formatCents(out.probability)}
                              </button>
                            )}
                          </div>
                        </div>
                      </div>

                      {isExpanded && (
                        <div className="px-4 pb-4">
                          <OrderBookPanel
                            book={bookPanel}
                            side={bookSide}
                            onSideChange={setBookSide}
                            onPickPrice={handleOrderBookPricePick}
                            loading={bookLoading}
                            showSideToggle={market.type === 'binary'}
                          />
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </section>
          )}

          {/* Resolution Rules */}
          <section className="border-t border-[#E5E7EB] dark:border-[#2C3E50] pt-5">
            <button
              type="button"
              onClick={() => setRulesExpanded((v) => !v)}
              className="w-full flex items-center justify-between text-left cursor-pointer"
            >
              <h2 className="text-base font-bold text-[#15181C] dark:text-white">Rules</h2>
              {rulesExpanded ? (
                <ChevronUp className="w-4 h-4 text-[#6B7280]" />
              ) : (
                <ChevronDown className="w-4 h-4 text-[#6B7280]" />
              )}
            </button>
            {rulesExpanded && (
              <div className="mt-2.5 text-sm leading-relaxed text-[#4B5563] dark:text-[#CBD5E1] space-y-2 max-w-[70ch]">
                <p>{market.rules}</p>
                <p className="text-xs text-[#6B7280] dark:text-[#94A3B8]">
                  Resolution source: <strong className="text-[#374151] dark:text-[#E2E8F0]">{market.resolutionSource}</strong>
                </p>
              </div>
            )}
          </section>

          {/* Lower Tabs: Comments / Top Holders / Activity */}
          <section className="border-t border-[#E5E7EB] dark:border-[#2C3E50] pt-5">
            <div className="flex items-center gap-6 border-b border-[#E5E7EB] dark:border-[#2C3E50] mb-4">
              {(
                [
                  { id: 'comments', label: `Comments (${market.comments.length})` },
                  { id: 'holders', label: 'Top Holders' },
                  { id: 'activity', label: 'Activity' },
                ] as const
              ).map((tab) => {
                const active = lowerTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setLowerTab(tab.id)}
                    className={`relative pb-2.5 text-sm font-semibold whitespace-nowrap transition-colors cursor-pointer ${
                      active
                        ? 'text-[#15181C] dark:text-white'
                        : 'text-[#6B7280] dark:text-[#94A3B8] hover:text-[#15181C] dark:hover:text-white'
                    }`}
                  >
                    {tab.label}
                    {active && (
                      <span className="absolute bottom-0 left-0 right-0 h-[2px] bg-[#1652F0] rounded-t-full" />
                    )}
                  </button>
                );
              })}
            </div>

            {lowerTab === 'comments' && (
              <div className="space-y-4">
                <form onSubmit={handlePostComment} className="flex items-center gap-2">
                  <input
                    type="text"
                    value={commentInput}
                    onChange={(e) => setCommentInput(e.target.value)}
                    placeholder="Add a comment on this market..."
                    className="flex-1 h-10 px-3.5 rounded-lg border border-[#D1D5DB] dark:border-[#33465D] bg-white dark:bg-[#16222E] text-sm text-[#15181C] dark:text-white placeholder:text-[#6B7280] outline-none focus:border-[#1652F0]"
                  />
                  <button
                    type="submit"
                    disabled={!commentInput.trim()}
                    className="h-10 px-4 rounded-lg bg-[#1652F0] hover:bg-[#1040C8] disabled:opacity-45 text-white text-sm font-semibold transition-colors cursor-pointer whitespace-nowrap"
                  >
                    Post
                  </button>
                </form>

                <div className="divide-y divide-[#F0F1F3] dark:divide-[#2C3E50]">
                  {market.comments.map((comment: MarketComment) => (
                    <div key={comment.id} className="py-3.5 flex items-start gap-3">
                      <span
                        className="w-8 h-8 rounded-full shrink-0 text-white text-[11px] font-bold flex items-center justify-center"
                        style={{ backgroundColor: comment.avatarBg }}
                      >
                        {comment.initials}
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2 text-xs">
                          <span className="font-semibold text-[#15181C] dark:text-white">
                            {comment.author}
                          </span>
                          {comment.position && (
                            <span
                              className={`font-semibold ${
                                comment.position.side === 'Yes'
                                  ? 'text-[#0F9D58] dark:text-[#34D399]'
                                  : 'text-[#DC3545] dark:text-[#F87171]'
                              }`}
                            >
                              {formatShares(comment.position.shares)} {comment.position.side}
                            </span>
                          )}
                          <span className="text-[#6B7280] dark:text-[#94A3B8]">
                            · {comment.timestamp}
                          </span>
                        </div>
                        <p className="text-sm text-[#374151] dark:text-[#CBD5E1] mt-1 leading-relaxed">
                          {comment.body}
                        </p>
                        <button
                          type="button"
                          onClick={() => onToggleLikeComment(market.id, comment.id)}
                          className={`mt-1.5 inline-flex items-center gap-1 text-xs font-medium cursor-pointer transition-colors ${
                            comment.likedByMe
                              ? 'text-[#1652F0] dark:text-[#60A5FA]'
                              : 'text-[#6B7280] dark:text-[#94A3B8] hover:text-[#15181C] dark:hover:text-white'
                          }`}
                        >
                          <ThumbsUp
                            className="w-3.5 h-3.5"
                            fill={comment.likedByMe ? 'currentColor' : 'none'}
                          />
                          <span className="tabular-nums">{comment.likes}</span>
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {lowerTab === 'holders' && (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="text-left text-xs font-semibold text-[#6B7280] dark:text-[#94A3B8] border-b border-[#F0F1F3] dark:border-[#2C3E50]">
                      <th className="py-2 pr-3">Trader</th>
                      <th className="py-2 px-3">Side</th>
                      <th className="py-2 px-3 text-right">Shares</th>
                      <th className="py-2 pl-3 text-right">Value</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#F0F1F3] dark:divide-[#2C3E50]">
                    {market.holders.map((h) => (
                      <tr key={h.rank}>
                        <td className="py-2.5 pr-3">
                          <div className="flex items-center gap-2.5">
                            <span
                              className="w-7 h-7 rounded-full text-white text-[10px] font-bold flex items-center justify-center shrink-0"
                              style={{ backgroundColor: h.avatarBg }}
                            >
                              {h.initials}
                            </span>
                            <span className="font-semibold text-[#15181C] dark:text-white">
                              {h.trader}
                            </span>
                          </div>
                        </td>
                        <td
                          className={`py-2.5 px-3 font-semibold ${
                            h.side === 'Yes'
                              ? 'text-[#0F9D58] dark:text-[#34D399]'
                              : 'text-[#DC3545] dark:text-[#F87171]'
                          }`}
                        >
                          {h.side}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono-tabular text-[#374151] dark:text-[#E2E8F0]">
                          {h.shares.toLocaleString('en-US')}
                        </td>
                        <td className="py-2.5 pl-3 text-right font-mono-tabular font-semibold text-[#15181C] dark:text-white">
                          {formatCurrency(h.value).replace('.00', '')}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {lowerTab === 'activity' && (
              <div className="divide-y divide-[#F0F1F3] dark:divide-[#2C3E50]">
                {marketActivity.length === 0 ? (
                  <p className="py-8 text-center text-sm text-[#6B7280] dark:text-[#94A3B8]">
                    No recent fills recorded for this market yet.
                  </p>
                ) : (
                  marketActivity.map((item) => (
                    <div key={item.id} className="py-3 flex items-center justify-between gap-3 text-sm">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <span
                          className="w-7 h-7 rounded-full text-white text-[10px] font-bold flex items-center justify-center shrink-0"
                          style={{ backgroundColor: item.avatarBg }}
                        >
                          {item.initials}
                        </span>
                        <div className="min-w-0 truncate text-[#374151] dark:text-[#CBD5E1]">
                          <strong className="text-[#15181C] dark:text-white">{item.trader}</strong>{' '}
                          {item.action}{' '}
                          <span
                            className={`font-semibold ${
                              item.side === 'Yes'
                                ? 'text-[#0F9D58] dark:text-[#34D399]'
                                : 'text-[#DC3545] dark:text-[#F87171]'
                            }`}
                          >
                            {item.shares.toLocaleString('en-US')} {item.side}
                          </span>{' '}
                          at {item.price}¢
                        </div>
                      </div>
                      <span className="text-xs font-mono-tabular text-[#6B7280] dark:text-[#94A3B8] shrink-0">
                        {formatCurrency(item.amount).replace('.00', '')} · {item.timestamp}
                      </span>
                    </div>
                  ))
                )}
              </div>
            )}
          </section>
        </div>

        {/* RIGHT STICKY TRADE PANEL (Desktop only) */}
        <aside className="hidden lg:block sticky top-[88px]">
          <TradePanel
            market={market}
            outcome={tradeOutcome}
            outcomeIndex={activeOutcomeIndex}
            side={tradeSide}
            orderType={orderType}
            book={tradeBook}
            limitPriceOverride={limitPriceOverride}
            cashBalance={cashBalance}
            ownedPosition={ownedPosition}
            busy={busy}
            onSideChange={setTradeSide}
            onOrderTypeChange={setOrderType}
            onExecuteTrade={execute}
          />
        </aside>
      </div>

      {/* MOBILE STICKY BOTTOM TRADE BAR */}
      <div className="lg:hidden fixed bottom-0 left-0 right-0 z-40 bg-white/95 dark:bg-[#16222E]/95 backdrop-blur-md border-t border-[#E5E7EB] dark:border-[#2C3E50] px-4 py-2.5">
        {market.type === 'binary' ? (
          <div className="grid grid-cols-2 gap-2.5">
            <button
              type="button"
              onClick={() => {
                setTradeSide('Yes');
                setMobileSheetOpen(true);
              }}
              className="h-11 rounded-lg bg-[#0F9D58] text-white text-sm font-bold flex items-center justify-center gap-1.5"
            >
              <span>Buy Yes</span>
              <span className="font-mono-tabular">{formatCents(activeOutcome.probability)}</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setTradeSide('No');
                setMobileSheetOpen(true);
              }}
              className="h-11 rounded-lg bg-[#DC3545] text-white text-sm font-bold flex items-center justify-center gap-1.5"
            >
              <span>Buy No</span>
              <span className="font-mono-tabular">{formatCents(100 - activeOutcome.probability)}</span>
            </button>
          </div>
        ) : (
          <button
            type="button"
            onClick={() => {
              setTradeSide('Yes');
              setMobileSheetOpen(true);
            }}
            className="w-full h-11 rounded-lg bg-[#0F9D58] text-white text-sm font-bold flex items-center justify-center gap-1.5"
          >
            <span>Buy {activeOutcome.label}</span>
            <span className="font-mono-tabular">{formatCents(activeOutcome.probability)}</span>
          </button>
        )}
      </div>

      {/* MOBILE TRADE BOTTOM SHEET */}
      {mobileSheetOpen && (
        <div className="lg:hidden fixed inset-0 z-50 flex flex-col justify-end">
          <div
            className="absolute inset-0 bg-black/50 backdrop-blur-[2px]"
            onClick={() => setMobileSheetOpen(false)}
          />
          <div className="relative bg-white dark:bg-[#1D2B3A] rounded-t-3xl px-4 pt-3 pb-6 max-h-[88vh] overflow-y-auto animate-sheet-up">
            <div className="w-10 h-1 bg-[#D1D5DB] dark:bg-[#475569] rounded-full mx-auto mb-3" />
            <div className="flex items-center justify-between mb-3">
              <h2 className="text-base font-bold text-[#15181C] dark:text-white truncate pr-2">
                {market.title}
              </h2>
              <button
                type="button"
                onClick={() => setMobileSheetOpen(false)}
                aria-label="Close trade sheet"
                className="w-8 h-8 rounded-full flex items-center justify-center bg-[#F4F5F7] dark:bg-[#27384B] text-[#6B7280] dark:text-[#CBD5E1] shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <TradePanel
              market={market}
              outcome={tradeOutcome}
              outcomeIndex={activeOutcomeIndex}
              side={tradeSide}
              orderType={orderType}
              book={tradeBook}
              limitPriceOverride={limitPriceOverride}
              cashBalance={cashBalance}
              ownedPosition={ownedPosition}
              busy={busy}
              onSideChange={setTradeSide}
              onOrderTypeChange={setOrderType}
              onExecuteTrade={async (params) => {
                const ok = await execute(params);
                if (ok) {
                  setTimeout(() => setMobileSheetOpen(false), 750);
                }
                return ok;
              }}
              compact
            />
          </div>
        </div>
      )}
    </div>
  );
}
