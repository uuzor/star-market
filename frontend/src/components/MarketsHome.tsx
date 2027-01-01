import { useMemo, useState } from 'react';
import { ArrowRight, Bookmark, SlidersHorizontal } from 'lucide-react';
import { SUB_TOPICS } from '../data/mockMarkets';
import type { Market, MarketCategory, MarketOutcome, SortOption, Timeframe } from '../types';
import { formatCents, formatProb, formatVolume } from '../utils/format';
import { isTradingClosed } from '../lib/marketStatus';
import { MarketCard } from './MarketCard';
import { MarketThumb } from './MarketThumb';
import { ProbabilityChart } from './ProbabilityChart';

interface MarketsHomeProps {
  markets: Market[];
  activeCategory: MarketCategory;
  searchFilter: string;
  bookmarks: string[];
  onToggleBookmark: (marketId: string) => void;
  onClearSearchFilter: () => void;
  onOpenMarket: (marketId: string) => void;
  onQuickTrade: (params: {
    market: Market;
    outcome: MarketOutcome;
    side: 'Yes' | 'No';
    amount: number;
  }) => Promise<boolean>;
}

const SORT_LABELS: Record<SortOption, string> = {
  volume24h: '24h Volume',
  volumeTotal: 'Total Volume',
  liquidity: 'Liquidity',
  newest: 'Newest',
  endingSoon: 'Ending Soon',
  competitive: 'Competitive',
};

export function MarketsHome({
  markets,
  activeCategory,
  searchFilter,
  bookmarks,
  onToggleBookmark,
  onClearSearchFilter,
  onOpenMarket,
  onQuickTrade,
}: MarketsHomeProps) {
  const [subTopic, setSubTopic] = useState('All');
  const [sortBy, setSortBy] = useState<SortOption>('volume24h');
  const [onlyBookmarked, setOnlyBookmarked] = useState(false);
  const [showFilters, setShowFilters] = useState(false);
  const [featuredTf, setFeaturedTf] = useState<Timeframe>('1M');

  const featuredMarket = useMemo(() => {
    return markets.find((m) => m.featured) ?? markets[0];
  }, [markets]);
  const featuredTradingClosed = featuredMarket ? isTradingClosed(featuredMarket) : false;

  const filteredMarkets = useMemo(() => {
    let list = [...markets];

    // Category filter
    if (activeCategory === 'Breaking') {
      list = list.filter((m) => m.breaking);
    } else if (activeCategory === 'New') {
      list = list.filter((m) => m.isNew || m.createdAt >= '2026-11-15');
    } else if (activeCategory !== 'Trending') {
      list = list.filter(
        (m) => m.category === activeCategory || m.tags.includes(activeCategory),
      );
    }

    // Sub-topic filter
    if (subTopic !== 'All') {
      list = list.filter(
        (m) =>
          m.tags.some((t) => t.toLowerCase() === subTopic.toLowerCase()) ||
          m.title.toLowerCase().includes(subTopic.toLowerCase()),
      );
    }

    // Search filter
    if (searchFilter.trim()) {
      const q = searchFilter.trim().toLowerCase().replace(/^0x/, '');
      list = list.filter(
        (m) =>
          m.title.toLowerCase().includes(q) ||
          m.category.toLowerCase().includes(q) ||
          m.id.toLowerCase().includes(q) ||
          (m.conditionId ?? '').toLowerCase().replace(/^0x/, '').includes(q) ||
          m.tags.some((t) => t.toLowerCase().includes(q)),
      );
    }

    // Bookmark filter
    if (onlyBookmarked) {
      list = list.filter((m) => bookmarks.includes(m.id));
    }

    // Sort
    list.sort((a, b) => {
      switch (sortBy) {
        case 'volume24h':
          return b.volume24h - a.volume24h;
        case 'volumeTotal':
          return b.volumeTotal - a.volumeTotal;
        case 'liquidity':
          return b.liquidity - a.liquidity;
        case 'newest':
          return b.createdAt.localeCompare(a.createdAt);
        case 'endingSoon':
          return a.endDate.localeCompare(b.endDate);
        case 'competitive': {
          const distA = Math.abs((a.outcomes[0]?.probability ?? 50) - 50);
          const distB = Math.abs((b.outcomes[0]?.probability ?? 50) - 50);
          return distA - distB;
        }
      }
    });

    return list;
  }, [markets, activeCategory, subTopic, searchFilter, onlyBookmarked, bookmarks, sortBy]);

  const showSpotlight =
    activeCategory === 'Trending' &&
    subTopic === 'All' &&
    !onlyBookmarked &&
    !searchFilter.trim() &&
    featuredMarket;

  return (
    <div className="max-w-[1440px] mx-auto px-4 lg:px-6 pt-4 pb-20 lg:pb-14">
      {/* Sub-topic filter & sort toolbar */}
      <div className="flex items-center justify-between gap-3 mb-5">
        <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar py-0.5 flex-1">
          {SUB_TOPICS.map((topic) => {
            const active = subTopic === topic;
            return (
              <button
                key={topic}
                type="button"
                onClick={() => setSubTopic(topic)}
                className={`px-3 py-1.5 rounded-lg text-[13px] font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                  active
                    ? 'bg-[#1652F0] text-white'
                    : 'bg-[#F4F5F7] dark:bg-[#233242] text-[#4B5563] dark:text-[#CBD5E1] hover:bg-[#E5E7EB] dark:hover:bg-[#2E4054]'
                }`}
              >
                {topic}
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => setShowFilters((v) => !v)}
            aria-label="Toggle sort options"
            className={`h-8 px-2.5 rounded-lg flex items-center gap-1.5 text-xs font-semibold transition-colors cursor-pointer ${
              showFilters
                ? 'bg-[#15181C] text-white dark:bg-white dark:text-[#15181C]'
                : 'bg-[#F4F5F7] dark:bg-[#233242] text-[#4B5563] dark:text-[#CBD5E1] hover:bg-[#E5E7EB] dark:hover:bg-[#2E4054]'
            }`}
          >
            <SlidersHorizontal className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">{SORT_LABELS[sortBy]}</span>
          </button>

          <button
            type="button"
            onClick={() => setOnlyBookmarked((v) => !v)}
            aria-label="Show bookmarked markets"
            className={`h-8 w-8 rounded-lg flex items-center justify-center transition-colors cursor-pointer ${
              onlyBookmarked
                ? 'bg-[#1652F0]/12 text-[#1652F0] dark:text-[#60A5FA]'
                : 'bg-[#F4F5F7] dark:bg-[#233242] text-[#4B5563] dark:text-[#CBD5E1] hover:bg-[#E5E7EB] dark:hover:bg-[#2E4054]'
            }`}
          >
            <Bookmark className="w-3.5 h-3.5" fill={onlyBookmarked ? 'currentColor' : 'none'} />
          </button>
        </div>
      </div>

      {/* Expandable Sort Strip */}
      {showFilters && (
        <div className="flex flex-wrap items-center gap-2 mb-5 pb-4 border-b border-[#E5E7EB] dark:border-[#2C3E50] animate-modal-in">
          <span className="text-xs font-semibold text-[#6B7280] dark:text-[#94A3B8] mr-1">
            Sort by:
          </span>
          {(Object.keys(SORT_LABELS) as SortOption[]).map((opt) => (
            <button
              key={opt}
              type="button"
              onClick={() => setSortBy(opt)}
              className={`px-3 py-1 rounded-md text-xs font-semibold transition-colors cursor-pointer ${
                sortBy === opt
                  ? 'bg-[#1652F0]/12 text-[#1652F0] dark:bg-[#1652F0]/25 dark:text-[#93C5FD]'
                  : 'text-[#4B5563] dark:text-[#CBD5E1] hover:bg-[#F4F5F7] dark:hover:bg-[#233242]'
              }`}
            >
              {SORT_LABELS[opt]}
            </button>
          ))}
        </div>
      )}

      {/* Active search filter banner */}
      {searchFilter.trim() && (
        <div className="flex items-center justify-between gap-3 mb-5 pb-3 border-b border-[#E5E7EB] dark:border-[#2C3E50]">
          <p className="text-sm text-[#4B5563] dark:text-[#CBD5E1]">
            Showing <span className="font-semibold text-[#15181C] dark:text-white">{filteredMarkets.length}</span>{' '}
            results for “<span className="font-semibold text-[#15181C] dark:text-white">{searchFilter}</span>”
          </p>
          <button
            type="button"
            onClick={onClearSearchFilter}
            className="text-xs font-semibold text-[#1652F0] dark:text-[#60A5FA] hover:underline cursor-pointer"
          >
            Clear search
          </button>
        </div>
      )}

      {/* Featured Market Spotlight (Desktop 2-column split, stacks cleanly on mobile) */}
      {showSpotlight && (
        <section
          aria-label="Featured market"
          className="mb-6 rounded-xl border border-[#E5E7EB] dark:border-[#2C3E50] bg-white dark:bg-[#233242] p-5 lg:p-6"
        >
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
            {/* Left column: title, meta, top outcomes */}
            <div className="lg:col-span-5 flex flex-col justify-between gap-4">
              <div>
                <div className="flex items-center gap-2 text-xs text-[#6B7280] dark:text-[#94A3B8] mb-2.5">
                  <span className="font-semibold text-[#1652F0] dark:text-[#60A5FA]">Featured</span>
                  <span aria-hidden="true">·</span>
                  <span>{featuredMarket.category}</span>
                  <span aria-hidden="true">·</span>
                  <span className="tabular-nums">{formatVolume(featuredMarket.volumeTotal)} Vol.</span>
                </div>

                <div className="flex items-start gap-3.5">
                  <MarketThumb
                    imageUrl={featuredMarket.imageUrl}
                    monogram={featuredMarket.iconMonogram}
                    bg={featuredMarket.iconBg}
                    alt={featuredMarket.title}
                    size="lg"
                  />
                  <div>
                    <h1 className="text-[22px] lg:text-[26px] font-bold tracking-tight leading-[1.2] text-[#15181C] dark:text-white text-balance">
                      {featuredMarket.title}
                    </h1>
                    <p className="text-xs text-[#6B7280] dark:text-[#94A3B8] mt-1.5">
                      Ends {featuredMarket.endDate} · Liquidity {formatVolume(featuredMarket.liquidity)}
                    </p>
                  </div>
                </div>
              </div>

              <div className="divide-y divide-[#F0F1F3] dark:divide-[#2C3E50]">
                {featuredMarket.outcomes.slice(0, 3).map((out) => (
                  <div key={out.id} className="flex items-center justify-between gap-3 py-2.5">
                    <div className="flex items-center gap-2 min-w-0">
                      <span
                        className="w-2.5 h-2.5 rounded-full shrink-0"
                        style={{ backgroundColor: out.color }}
                      />
                      <span className="text-sm font-medium text-[#15181C] dark:text-white truncate">
                        {out.label}
                      </span>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <span className="text-sm font-bold tabular-nums text-[#15181C] dark:text-white w-10 text-right">
                        {formatProb(out.probability)}
                      </span>
                      {featuredMarket.type === 'binary' ? (
                        <button
                          type="button"
                          onClick={() =>
                            void onQuickTrade({
                              market: featuredMarket,
                              outcome: out,
                              side: out.index === 0 ? 'Yes' : 'No',
                              amount: 25,
                            })
                          }
                          disabled={featuredTradingClosed}
                          className={`h-7 px-2.5 rounded-md text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap disabled:opacity-50 disabled:cursor-not-allowed ${
                            out.index === 0
                              ? 'bg-[#E8F5EE] dark:bg-[#0F9D58]/15 hover:bg-[#0F9D58] text-[#0B7A43] dark:text-[#34D399] hover:text-white'
                              : 'bg-[#FCECEE] dark:bg-[#DC3545]/15 hover:bg-[#DC3545] text-[#B91C2C] dark:text-[#F87171] hover:text-white'
                          }`}
                        >
                          {featuredTradingClosed
                            ? 'Trading closed'
                            : `Buy ${out.index === 0 ? 'Yes' : 'No'} ${formatCents(out.probability)}`}
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() =>
                            void onQuickTrade({ market: featuredMarket, outcome: out, side: 'Yes', amount: 25 })
                          }
                          disabled={featuredTradingClosed}
                          className="h-7 px-2.5 rounded-md bg-[#E8F5EE] dark:bg-[#0F9D58]/15 hover:bg-[#0F9D58] text-[#0B7A43] dark:text-[#34D399] hover:text-white text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap disabled:opacity-50 disabled:cursor-not-allowed"
                        >
                          {featuredTradingClosed ? 'Trading closed' : `Buy ${formatCents(out.probability)}`}
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>

              <button
                type="button"
                onClick={() => onOpenMarket(featuredMarket.id)}
                className="inline-flex items-center gap-1.5 text-sm font-semibold text-[#1652F0] dark:text-[#60A5FA] hover:underline w-fit cursor-pointer"
              >
                Open full market
                <ArrowRight className="w-4 h-4" />
              </button>
            </div>

            {/* Right column: live interactive multi-outcome probability chart */}
            <div className="lg:col-span-7 flex flex-col justify-center">
              <ProbabilityChart
                history={featuredMarket.history[featuredTf]}
                outcomes={featuredMarket.outcomes}
                isBinary={featuredMarket.type === 'binary'}
                timeframe={featuredTf}
                onTimeframeChange={setFeaturedTf}
                height={220}
                historySource={featuredMarket.historySource}
              />
            </div>
          </div>
        </section>
      )}

      {/* Main Market Cards Grid */}
      {filteredMarkets.length === 0 ? (
        <div className="rounded-xl border border-[#E5E7EB] dark:border-[#2C3E50] bg-white dark:bg-[#233242] py-16 px-6 text-center">
          <p className="text-base font-semibold text-[#15181C] dark:text-white">
            No markets found
          </p>
          <p className="text-sm text-[#6B7280] dark:text-[#94A3B8] mt-1">
            {onlyBookmarked
              ? 'You have not bookmarked any markets yet.'
              : 'Try switching topics or clearing your active search filter.'}
          </p>
          <button
            type="button"
            onClick={() => {
              setSubTopic('All');
              setOnlyBookmarked(false);
              onClearSearchFilter();
            }}
            className="mt-4 px-4 py-2 rounded-lg bg-[#1652F0] text-white text-sm font-semibold hover:bg-[#1040C8] transition-colors cursor-pointer"
          >
            Reset filters
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
          {filteredMarkets.map((market) => (
            <MarketCard
              key={market.id}
              market={market}
              isBookmarked={bookmarks.includes(market.id)}
              onToggleBookmark={onToggleBookmark}
              onOpenMarket={onOpenMarket}
              onQuickTrade={onQuickTrade}
            />
          ))}
        </div>
      )}
    </div>
  );
}
