import { useMemo } from 'react';
import type { Market } from '../types';
import { formatCurrency, formatVolume } from '../utils/format';
import { MarketThumb } from './MarketThumb';

interface RewardsViewProps {
  markets: Market[];
  onOpenMarket: (marketId: string) => void;
}

export function RewardsView({ markets, onOpenMarket }: RewardsViewProps) {
  const rewardMarkets = useMemo(
    () =>
      markets
        .filter((m) => (m.rewardDailyPool ?? 0) > 0)
        .sort((a, b) => (b.rewardDailyPool ?? 0) - (a.rewardDailyPool ?? 0)),
    [markets],
  );

  const totalPool = useMemo(
    () => rewardMarkets.reduce((sum, m) => sum + (m.rewardDailyPool ?? 0), 0),
    [rewardMarkets],
  );

  return (
    <div className="max-w-[1100px] mx-auto px-4 lg:px-6 pt-6 pb-24 lg:pb-16">
      <div className="mb-6">
        <h1 className="text-2xl font-bold tracking-tight text-[#15181C] dark:text-white">
          Liquidity Rewards
        </h1>
        <p className="text-sm text-[#6B7280] dark:text-[#94A3B8] mt-1 max-w-[60ch]">
          Daily liquidity rewards for eligible markets. Live markets have no reward pool configured yet.
        </p>
      </div>

      {/* Summary KPI Row */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 mb-6">
        <div className="rounded-xl border border-[#E5E7EB] dark:border-[#2C3E50] bg-white dark:bg-[#233242] p-5">
          <div className="text-xs font-medium text-[#6B7280] dark:text-[#94A3B8]">
            Daily Reward Pool
          </div>
          <div className="text-2xl font-bold font-mono-tabular text-[#1652F0] dark:text-[#60A5FA] mt-1">
            {formatCurrency(totalPool).replace('.00', '')}
          </div>
        </div>
        <div className="rounded-xl border border-[#E5E7EB] dark:border-[#2C3E50] bg-white dark:bg-[#233242] p-5">
          <div className="text-xs font-medium text-[#6B7280] dark:text-[#94A3B8]">
            Eligible Markets
          </div>
          <div className="text-2xl font-bold font-mono-tabular text-[#15181C] dark:text-white mt-1">
            {rewardMarkets.length}
          </div>
        </div>
        <div className="rounded-xl border border-[#E5E7EB] dark:border-[#2C3E50] bg-white dark:bg-[#233242] p-5">
          <div className="text-xs font-medium text-[#6B7280] dark:text-[#94A3B8]">
            Your Estimated Today
          </div>
          <div className="text-2xl font-bold font-mono-tabular text-[#0F9D58] dark:text-[#34D399] mt-1">
            $42.80
          </div>
        </div>
      </div>

      {/* Eligible Markets Table */}
      <div className="rounded-xl border border-[#E5E7EB] dark:border-[#2C3E50] bg-white dark:bg-[#233242] overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-xs font-semibold text-[#6B7280] dark:text-[#94A3B8] border-b border-[#E5E7EB] dark:border-[#2C3E50]">
                <th className="py-3 pl-4 pr-3">Market</th>
                <th className="py-3 px-3 text-right">Daily Reward</th>
                <th className="py-3 px-3 text-right hidden sm:table-cell">Max Spread</th>
                <th className="py-3 px-3 text-right hidden sm:table-cell">Min Shares</th>
                <th className="py-3 px-3 text-right hidden md:table-cell">Liquidity</th>
                <th className="py-3 pl-3 pr-4 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#F0F1F3] dark:divide-[#2C3E50]">
              {rewardMarkets.map((m) => (
                <tr key={m.id} className="hover:bg-[#F8F9FA] dark:hover:bg-[#28394B] transition-colors">
                  <td className="py-3 pl-4 pr-3">
                    <div className="flex items-center gap-3">
                      <MarketThumb
                        imageUrl={m.imageUrl}
                        monogram={m.iconMonogram}
                        bg={m.iconBg}
                        alt={m.title}
                        size="sm"
                      />
                      <div className="min-w-0">
                        <div className="font-semibold text-[#15181C] dark:text-white line-clamp-1">
                          {m.title}
                        </div>
                        <div className="text-xs text-[#6B7280] dark:text-[#94A3B8]">
                          {m.category}
                        </div>
                      </div>
                    </div>
                  </td>
                  <td className="py-3 px-3 text-right font-mono-tabular font-bold text-[#0F9D58] dark:text-[#34D399]">
                    {formatCurrency(m.rewardDailyPool ?? 0).replace('.00', '')}
                  </td>
                  <td className="py-3 px-3 text-right font-mono-tabular text-[#374151] dark:text-[#E2E8F0] hidden sm:table-cell">
                    ±{m.rewardMaxSpread ?? 3}¢
                  </td>
                  <td className="py-3 px-3 text-right font-mono-tabular text-[#374151] dark:text-[#E2E8F0] hidden sm:table-cell">
                    {m.rewardMinShares ?? 50}
                  </td>
                  <td className="py-3 px-3 text-right font-mono-tabular text-[#6B7280] dark:text-[#94A3B8] hidden md:table-cell">
                    {formatVolume(m.liquidity)}
                  </td>
                  <td className="py-3 pl-3 pr-4 text-right">
                    <button
                      type="button"
                      onClick={() => onOpenMarket(m.id)}
                      className="px-3 py-1.5 rounded-lg bg-[#1652F0]/10 hover:bg-[#1652F0] text-[#1652F0] dark:text-[#60A5FA] hover:text-white text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer"
                    >
                      Trade
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
