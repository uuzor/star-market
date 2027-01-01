import { useState } from 'react';
import { Bookmark, Check, MessageSquare, X } from 'lucide-react';
import type { Market, MarketOutcome } from '../types';
import { formatCents, formatCurrency, formatProb, formatVolume } from '../utils/format';
import { isTradingClosed } from '../lib/marketStatus';
import { MarketThumb } from './MarketThumb';
import { ProbabilityGauge } from './ProbabilityGauge';

interface MarketCardProps {
  market: Market;
  isBookmarked: boolean;
  onToggleBookmark: (marketId: string) => void;
  onOpenMarket: (marketId: string) => void;
  onQuickTrade: (params: {
    market: Market;
    outcome: MarketOutcome;
    side: 'Yes' | 'No';
    amount: number;
  }) => Promise<boolean>;
}

export function MarketCard({
  market,
  isBookmarked,
  onToggleBookmark,
  onOpenMarket,
  onQuickTrade,
}: MarketCardProps) {
  const [quickPick, setQuickPick] = useState<{ outcome: MarketOutcome; side: 'Yes' | 'No' } | null>(null);
  const [amountStr, setAmountStr] = useState('25');
  const [submitted, setSubmitted] = useState(false);

  const amount = Math.max(0, Number.parseFloat(amountStr) || 0);
  const tradingClosed = isTradingClosed(market);
  const priceCents = quickPick
    ? quickPick.side === 'Yes'
      ? Math.max(1, Math.min(99, Math.round(quickPick.outcome.probability * 100) / 100))
      : Math.max(1, Math.min(99, Math.round((100 - quickPick.outcome.probability) * 100) / 100))
    : 50;
  const potentialWin = priceCents > 0 ? amount / (priceCents / 100) : 0;

  const handleConfirmQuickTrade = async () => {
    if (!quickPick || amount <= 0 || tradingClosed) return;
    const ok = await onQuickTrade({
      market,
      outcome: quickPick.outcome,
      side: quickPick.side,
      amount,
    });
    if (ok) {
      setSubmitted(true);
      setTimeout(() => {
        setSubmitted(false);
        setQuickPick(null);
        setAmountStr('25');
      }, 900);
    }
  };

  const leadOutcome = market.outcomes[0];

  return (
    <article className="group flex flex-col justify-between h-full rounded-xl border border-[#E5E7EB] dark:border-[#2C3E50] bg-white dark:bg-[#233242] hover:border-[#CFD5DD] dark:hover:border-[#3E556E] hover:shadow-[0_4px_16px_rgba(15,23,42,0.06)] dark:hover:shadow-[0_4px_18px_rgba(0,0,0,0.28)] transition-all duration-150 p-4">
      {/* Top Header: Thumbnail + Title + (Gauge if binary) */}
      <div className="flex items-start gap-3">
        <button
          type="button"
          onClick={() => onOpenMarket(market.id)}
          className="shrink-0 cursor-pointer"
          aria-label={`Open ${market.title}`}
        >
          <MarketThumb
            imageUrl={market.imageUrl}
            monogram={market.iconMonogram}
            bg={market.iconBg}
            alt={market.title}
            size="md"
          />
        </button>

        <button
          type="button"
          onClick={() => onOpenMarket(market.id)}
          className="flex-1 min-w-0 text-left text-[15px] font-semibold leading-[1.32] text-[#15181C] dark:text-white group-hover:text-[#1652F0] dark:group-hover:text-[#60A5FA] transition-colors line-clamp-2 cursor-pointer"
        >
          {market.title}
        </button>

        {market.type === 'binary' && leadOutcome && (
          <ProbabilityGauge probability={leadOutcome.probability} />
        )}
      </div>

      {/* Middle Action Area — flips into Inline Quick Trade Slip when Yes/No clicked */}
      <div className="mt-4 flex-1 flex flex-col justify-end">
        {quickPick ? (
          <div className="pt-2 border-t border-[#F0F1F3] dark:border-[#2F4156] animate-modal-in">
            <div className="flex items-center justify-between gap-2 mb-2.5">
              <div className="text-xs font-semibold text-[#15181C] dark:text-white truncate">
                Buy{' '}
                <span className={quickPick.side === 'Yes' ? 'text-[#0F9D58]' : 'text-[#DC3545]'}>
                  {market.type === 'multi'
                    ? quickPick.outcome.shortLabel ?? quickPick.outcome.label
                    : quickPick.side}
                </span>{' '}
                <span className="text-[#6B7280] dark:text-[#94A3B8] font-mono-tabular">
                  {formatCents(priceCents)}
                </span>
              </div>
              <button
                type="button"
                onClick={() => setQuickPick(null)}
                aria-label="Cancel quick trade"
                className="p-1 rounded-md text-[#6B7280] hover:text-[#15181C] dark:hover:text-white hover:bg-[#F4F5F7] dark:hover:bg-[#2E4054] cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>

            <div className="flex items-center gap-1.5 mb-2.5">
              <div className="relative flex-1">
                <span className="absolute left-2.5 top-1/2 -translate-y-1/2 text-xs font-semibold text-[#6B7280]">
                  $
                </span>
                <input
                  type="number"
                  min="1"
                  step="1"
                  value={amountStr}
                  onChange={(e) => setAmountStr(e.target.value)}
                  className="w-full h-9 pl-6 pr-2 rounded-lg border border-[#D1D5DB] dark:border-[#394D63] bg-white dark:bg-[#16222E] text-sm font-semibold tabular-nums text-[#15181C] dark:text-white outline-none focus:border-[#1652F0]"
                />
              </div>
              {[10, 50, 100].map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => setAmountStr(String(preset))}
                  className="h-9 px-2 rounded-lg bg-[#F4F5F7] dark:bg-[#16222E] hover:bg-[#E5E7EB] dark:hover:bg-[#2C3F54] text-[11px] font-semibold tabular-nums text-[#374151] dark:text-[#CBD5E1] transition-colors cursor-pointer"
                >
                  ${preset}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={() => void handleConfirmQuickTrade()}
              disabled={amount <= 0 || submitted || tradingClosed}
              className={`w-full h-9 rounded-lg text-xs font-bold text-white flex items-center justify-center gap-1.5 transition-colors cursor-pointer disabled:opacity-60 ${
                quickPick.side === 'Yes'
                  ? 'bg-[#0F9D58] hover:bg-[#0B8043]'
                  : 'bg-[#DC3545] hover:bg-[#BE2837]'
              }`}
            >
              {submitted ? (
                <>
                  <Check className="w-3.5 h-3.5" />
                  Submitted
                </>
              ) : (
                <>
                  Buy {market.type === 'multi'
                    ? quickPick.outcome.shortLabel ?? quickPick.outcome.label
                    : quickPick.side}{' '}
                  · To win {formatCurrency(potentialWin)}
                </>
              )}
            </button>
          </div>
        ) : market.type === 'binary' && leadOutcome ? (
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => setQuickPick({ outcome: leadOutcome, side: 'Yes' })}
              disabled={tradingClosed}
              className="group/btn h-10 rounded-lg bg-[#E8F5EE] dark:bg-[#0F9D58]/15 hover:bg-[#0F9D58] dark:hover:bg-[#0F9D58] text-[#0B7A43] dark:text-[#34D399] hover:text-white dark:hover:text-white text-[13px] font-semibold transition-colors flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
            >
              <span>{tradingClosed ? 'Trading closed' : 'Buy Yes'}</span>
              <span className="font-mono-tabular opacity-80 group-hover/btn:opacity-100">
                {formatCents(leadOutcome.probability)}
              </span>
            </button>
            <button
              type="button"
              onClick={() => setQuickPick({ outcome: leadOutcome, side: 'No' })}
              disabled={tradingClosed}
              className="group/btn h-10 rounded-lg bg-[#FCECEE] dark:bg-[#DC3545]/15 hover:bg-[#DC3545] dark:hover:bg-[#DC3545] text-[#B91C2C] dark:text-[#F87171] hover:text-white dark:hover:text-white text-[13px] font-semibold transition-colors flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
            >
              <span>{tradingClosed ? 'Trading closed' : 'Buy No'}</span>
              <span className="font-mono-tabular opacity-80 group-hover/btn:opacity-100">
                {formatCents(100 - leadOutcome.probability)}
              </span>
            </button>
          </div>
        ) : (
          <div className="flex flex-col gap-1.5">
            {market.outcomes.slice(0, 3).map((outcome) => (
              <div
                key={outcome.id}
                className="flex items-center justify-between gap-2 min-h-[28px]"
              >
                <button
                  type="button"
                  onClick={() => onOpenMarket(market.id)}
                  className="text-[13px] font-medium text-[#374151] dark:text-[#E2E8F0] hover:text-[#1652F0] dark:hover:text-[#60A5FA] truncate text-left flex-1 cursor-pointer"
                >
                  {outcome.shortLabel ?? outcome.label}
                </button>
                <div className="flex items-center gap-1.5 shrink-0">
                  <span className="text-[13px] font-bold tabular-nums text-[#15181C] dark:text-white mr-0.5">
                    {formatProb(outcome.probability)}
                  </span>
                  <button
                    type="button"
                    onClick={() => setQuickPick({ outcome, side: 'Yes' })}
                    disabled={tradingClosed}
                    className="h-6 px-2 rounded-md bg-[#E8F5EE] dark:bg-[#0F9D58]/15 hover:bg-[#0F9D58] text-[#0B7A43] dark:text-[#34D399] hover:text-white text-[11px] font-semibold transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    {tradingClosed ? 'Closed' : 'Buy'}
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Bottom Quiet Metadata Row (Zero-Pill Rule!) */}
      <div className="flex items-center justify-between gap-2 mt-3.5 pt-2.5 border-t border-[#F3F4F6] dark:border-[#2C3E50] text-[12px] text-[#6B7280] dark:text-[#94A3B8]">
        <div className="flex items-center gap-1.5 min-w-0">
          <span className="font-medium tabular-nums whitespace-nowrap">
            {formatVolume(market.volumeTotal)} Vol.
          </span>
          {market.cadence && (
            <>
              <span aria-hidden="true">·</span>
              <span className="truncate">{market.cadence}</span>
            </>
          )}
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => onOpenMarket(market.id)}
            aria-label={`${market.commentCount} comments`}
            className="flex items-center gap-1 hover:text-[#15181C] dark:hover:text-white transition-colors cursor-pointer"
          >
            <MessageSquare className="w-3.5 h-3.5" />
            <span className="tabular-nums">{market.commentCount}</span>
          </button>
          <button
            type="button"
            onClick={() => onToggleBookmark(market.id)}
            aria-label={isBookmarked ? 'Remove bookmark' : 'Bookmark market'}
            className={`p-0.5 rounded hover:text-[#15181C] dark:hover:text-white transition-colors cursor-pointer ${
              isBookmarked ? 'text-[#1652F0] dark:text-[#60A5FA]' : ''
            }`}
          >
            <Bookmark className="w-3.5 h-3.5" fill={isBookmarked ? 'currentColor' : 'none'} />
          </button>
        </div>
      </div>
    </article>
  );
}
