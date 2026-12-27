import { useMemo, useState } from 'react';
import type { TradeActivity } from '../types';
import { formatCurrency } from '../utils/format';
import { MarketThumb } from './MarketThumb';

interface ActivityViewProps {
  activity: TradeActivity[];
  onOpenMarket: (marketId: string) => void;
}

export function ActivityView({ activity, onOpenMarket }: ActivityViewProps) {
  const [filter, setFilter] = useState<'all' | 'large' | 'mine'>('all');

  const items = useMemo(() => {
    if (filter === 'large') return activity.filter((a) => a.amount >= 1000);
    if (filter === 'mine') return activity.filter((a) => a.isMine);
    return activity;
  }, [activity, filter]);

  return (
    <div className="max-w-[960px] mx-auto px-4 lg:px-6 pt-6 pb-24 lg:pb-16">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 mb-6">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-[#15181C] dark:text-white">
            Activity
          </h1>
          <p className="text-sm text-[#6B7280] dark:text-[#94A3B8] mt-1">
            Live trade stream from the Stellar CLOB indexer.
          </p>
        </div>

        <div className="inline-flex items-center gap-1 p-1 rounded-lg bg-[#F4F5F7] dark:bg-[#233242] self-start sm:self-auto">
          {(
            [
              { id: 'all', label: 'All trades' },
              { id: 'large', label: '$1,000+' },
              { id: 'mine', label: 'My trades' },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setFilter(tab.id)}
              className={`px-3 py-1.5 rounded-md text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                filter === tab.id
                  ? 'bg-white dark:bg-[#16222E] text-[#15181C] dark:text-white shadow-xs'
                  : 'text-[#6B7280] dark:text-[#94A3B8] hover:text-[#15181C] dark:hover:text-white'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      <div className="rounded-xl border border-[#E5E7EB] dark:border-[#2C3E50] bg-white dark:bg-[#233242] overflow-hidden">
        {items.length === 0 ? (
          <div className="py-16 px-6 text-center text-sm text-[#6B7280] dark:text-[#94A3B8]">
            {filter === 'mine'
              ? 'You have not executed any trades yet. Open a market to place your first trade.'
              : 'No trades match this filter.'}
          </div>
        ) : (
          <div className="divide-y divide-[#F0F1F3] dark:divide-[#2C3E50]">
            {items.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => onOpenMarket(item.marketId)}
                className="w-full flex items-center justify-between gap-4 px-4 py-3.5 text-left hover:bg-[#F8F9FA] dark:hover:bg-[#28394B] transition-colors cursor-pointer"
              >
                <div className="flex items-center gap-3 min-w-0 flex-1">
                  <MarketThumb
                    imageUrl={item.marketImage}
                    monogram={item.marketMonogram}
                    bg={item.marketIconBg}
                    alt={item.marketTitle}
                    size="sm"
                  />
                  <div className="min-w-0 flex-1">
                    <div className="text-sm font-semibold text-[#15181C] dark:text-white truncate">
                      {item.marketTitle}
                    </div>
                    <div className="text-xs text-[#6B7280] dark:text-[#94A3B8] mt-0.5 truncate">
                      <span className="font-semibold text-[#374151] dark:text-[#E2E8F0]">
                        {item.trader}
                      </span>{' '}
                      {item.action}{' '}
                      <span
                        className={`font-semibold ${
                          item.side === 'Yes'
                            ? 'text-[#0F9D58] dark:text-[#34D399]'
                            : 'text-[#DC3545] dark:text-[#F87171]'
                        }`}
                      >
                        {item.side}
                        {item.outcomeLabel ? ` · ${item.outcomeLabel}` : ''}
                      </span>{' '}
                      at <span className="font-mono-tabular">{item.price}¢</span>
                    </div>
                  </div>
                </div>

                <div className="text-right shrink-0">
                  <div className="text-sm font-bold font-mono-tabular text-[#15181C] dark:text-white">
                    {formatCurrency(item.amount).replace('.00', '')}
                  </div>
                  <div className="text-[11px] text-[#6B7280] dark:text-[#94A3B8] mt-0.5">
                    {item.timestamp}
                  </div>
                </div>
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
