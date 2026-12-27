import { useMemo, useState } from 'react';
import { ChevronRight, Search, X } from 'lucide-react';
import type { GammaMarket } from '../lib/api';
import { formatVolume } from '../utils/format';
import { MarketThumb } from './MarketThumb';

interface GammaMarketPickerProps {
  markets: GammaMarket[];
  loading: boolean;
  error: string | null;
  onClose: () => void;
  onRetry: () => void;
  onSelect: (market: GammaMarket) => void;
}

function parseList(value: string | undefined): string[] {
  if (!value) return [];
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed.map(String) : [];
  } catch {
    return [];
  }
}

function marketMeta(market: GammaMarket): string {
  const volume = market.volume24hr ?? market.volumeNum ?? market.volume ?? 0;
  const liquidity = market.liquidityNum ?? market.liquidity ?? 0;
  const outcomes = parseList(market.outcomes).length;
  return `${outcomes || '—'} outcomes · ${formatVolume(volume)} 24h · ${formatVolume(liquidity)} liquidity`;
}

function closeLabel(market: GammaMarket): string {
  if (!market.endDate) return 'Close date pending';
  const date = new Date(market.endDate);
  return Number.isNaN(date.getTime()) ? 'Close date pending' : `Closes ${date.toLocaleDateString()}`;
}

function MarketRow({
  market,
  onSelect,
}: {
  market: GammaMarket;
  onSelect: (market: GammaMarket) => void;
}) {
  const outcomes = parseList(market.outcomes);
  const tags = (market.tags ?? []).map((tag) => tag.label).filter(Boolean).slice(0, 2);
  return (
    <button
      type="button"
      onClick={() => onSelect(market)}
      className="group flex w-full items-start gap-3 rounded-xl px-3 py-3 text-left transition-colors hover:bg-[#F7F8FA] dark:hover:bg-[#26384B] focus-visible:bg-[#F7F8FA] dark:focus-visible:bg-[#26384B] focus-visible:outline-none"
    >
      <MarketThumb
        imageUrl={market.image || market.icon}
        alt={market.question || 'Gamma market'}
        size="sm"
        className="mt-0.5"
      />
      <span className="min-w-0 flex-1">
        <span className="line-clamp-2 text-[13px] font-semibold leading-snug text-[#15181C] dark:text-white">
          {market.question}
        </span>
        <span className="mt-1 block text-[11px] text-[#6B7280] dark:text-[#94A3B8]">
          {marketMeta(market)}
        </span>
        <span className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[10px]">
          <span className="rounded-md bg-[#F4F5F7] px-1.5 py-0.5 font-medium text-[#6B7280] dark:bg-[#16222E] dark:text-[#94A3B8]">
            {closeLabel(market)}
          </span>
          {tags.map((tag) => (
            <span
              key={tag}
              className="rounded-md bg-[#EEF2FF] px-1.5 py-0.5 font-medium text-[#1652F0] dark:bg-[#1652F0]/20 dark:text-[#93C5FD]"
            >
              {tag}
            </span>
          ))}
          {outcomes.slice(0, 2).map((outcome) => (
            <span
              key={outcome}
              className="max-w-[130px] truncate rounded-md border border-[#E5E7EB] px-1.5 py-0.5 text-[#6B7280] dark:border-[#33465D] dark:text-[#94A3B8]"
            >
              {outcome}
            </span>
          ))}
        </span>
      </span>
      <ChevronRight className="mt-1 h-4 w-4 shrink-0 text-[#9CA3AF] transition-transform group-hover:translate-x-0.5 group-hover:text-[#1652F0]" />
    </button>
  );
}

export function GammaMarketPicker({
  markets,
  loading,
  error,
  onClose,
  onRetry,
  onSelect,
}: GammaMarketPickerProps) {
  const [query, setQuery] = useState('');
  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return markets;
    return markets.filter((market) => {
      const tags = (market.tags ?? []).map((tag) => `${tag.label ?? ''} ${tag.slug ?? ''}`).join(' ');
      return `${market.question ?? ''} ${market.slug ?? ''} ${tags}`.toLowerCase().includes(needle);
    });
  }, [markets, query]);

  const list = loading ? (
    <div className="space-y-1 px-1" aria-live="polite">
      {[0, 1, 2, 3].map((row) => (
        <div key={row} className="flex animate-pulse items-center gap-3 rounded-xl px-3 py-3">
          <div className="h-9 w-9 rounded-lg bg-[#E5E7EB] dark:bg-[#33465D]" />
          <div className="flex-1 space-y-2">
            <div className="h-3 w-4/5 rounded bg-[#E5E7EB] dark:bg-[#33465D]" />
            <div className="h-2.5 w-2/3 rounded bg-[#F0F1F3] dark:bg-[#2C3E50]" />
          </div>
        </div>
      ))}
    </div>
  ) : error ? (
    <div className="px-4 py-8 text-center">
      <p className="text-xs text-[#DC3545]">{error}</p>
      <button
        type="button"
        onClick={onRetry}
        className="mt-3 h-9 rounded-lg bg-[#1652F0] px-3 text-xs font-semibold text-white hover:bg-[#1040C8]"
      >
        Try again
      </button>
    </div>
  ) : filtered.length === 0 ? (
    <div className="px-4 py-8 text-center text-xs text-[#6B7280] dark:text-[#94A3B8]">
      {query.trim()
        ? 'No unlisted Gamma markets match that search.'
        : 'Every active Gamma market is already listed on Stellar.'}
    </div>
  ) : (
    <div className="px-1">
      {filtered.map((market) => (
        <MarketRow
          key={market.conditionId as string}
          market={market}
          onSelect={onSelect}
        />
      ))}
    </div>
  );

  return (
    <>
      <div className="sm:hidden fixed inset-0 z-[70]" role="dialog" aria-modal="true" aria-label="Choose a Polymarket Gamma market">
        <button
          type="button"
          aria-label="Close market picker"
          onClick={onClose}
          className="absolute inset-0 bg-black/45 backdrop-blur-[1px]"
        />
        <section className="absolute inset-x-0 bottom-0 flex max-h-[82vh] flex-col overflow-hidden rounded-t-2xl border border-[#E5E7EB] bg-white shadow-2xl animate-sheet-up dark:border-[#2F4156] dark:bg-[#1E2E3F]">
          <div className="mx-auto mt-2 h-1 w-10 rounded-full bg-[#D1D5DB] dark:bg-[#33465D]" />
          <div className="flex items-start justify-between px-4 pt-3">
            <div>
              <div className="text-[11px] font-semibold uppercase tracking-wider text-[#1652F0] dark:text-[#60A5FA]">
                Gamma market
              </div>
              <div className="mt-0.5 text-sm font-bold text-[#15181C] dark:text-white">
                Choose a market to list
              </div>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close market picker"
              className="rounded-lg p-1.5 text-[#6B7280] hover:bg-[#F4F5F7] dark:hover:bg-[#2C3F54]"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
          <div className="px-4 pb-2 pt-3">
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#6B7280]" />
              <input
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Search active Gamma markets"
                className="h-10 w-full rounded-lg border border-[#E5E7EB] bg-[#F7F8FA] pl-9 pr-8 text-sm text-[#15181C] outline-none focus:border-[#1652F0] dark:border-[#33465D] dark:bg-[#16222E] dark:text-white"
              />
              {query && (
                <button
                  type="button"
                  onClick={() => setQuery('')}
                  aria-label="Clear market search"
                  className="absolute right-2 top-1/2 -translate-y-1/2 p-1 text-[#6B7280]"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto pb-[calc(1rem+env(safe-area-inset-bottom))]">
            {list}
          </div>
        </section>
      </div>

      <div
        role="listbox"
        aria-label="Available Polymarket Gamma markets"
        className="absolute left-0 right-0 top-[calc(100%+8px)] z-50 hidden max-h-[440px] overflow-hidden rounded-xl border border-[#E5E7EB] bg-white shadow-2xl animate-modal-in sm:flex sm:flex-col dark:border-[#2F4156] dark:bg-[#1E2E3F]"
      >
        <div className="flex items-center justify-between border-b border-[#F0F1F3] px-4 py-3 dark:border-[#2C3E50]">
          <div>
            <div className="text-[10px] font-semibold uppercase tracking-wider text-[#1652F0] dark:text-[#60A5FA]">
              Polymarket Gamma
            </div>
            <div className="text-xs font-semibold text-[#15181C] dark:text-white">
              {markets.length} unlisted active market{markets.length === 1 ? '' : 's'}
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close market picker"
            className="rounded-lg p-1 text-[#6B7280] hover:bg-[#F4F5F7] dark:hover:bg-[#2C3F54]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="border-b border-[#F0F1F3] px-3 py-2 dark:border-[#2C3E50]">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#6B7280]" />
            <input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search active Gamma markets"
              className="h-9 w-full rounded-lg border border-transparent bg-[#F7F8FA] pl-9 pr-3 text-xs text-[#15181C] outline-none focus:border-[#1652F0] dark:bg-[#16222E] dark:text-white"
            />
          </div>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto p-1">{list}</div>
      </div>
    </>
  );
}
