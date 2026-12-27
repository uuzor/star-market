import { useMemo, useState } from 'react';
import { LEADERBOARD_ENTRIES } from '../data/mockMarkets';
import { formatCompactCurrency } from '../utils/format';

export function RanksView() {
  const [period, setPeriod] = useState<'today' | 'weekly' | 'monthly' | 'all'>('monthly');
  const [metric, setMetric] = useState<'profit' | 'volume'>('profit');

  const multiplier = useMemo(() => {
    switch (period) {
      case 'today':
        return 0.04;
      case 'weekly':
        return 0.22;
      case 'monthly':
        return 0.65;
      case 'all':
        return 1;
    }
  }, [period]);

  const ranked = useMemo(() => {
    const scaled = LEADERBOARD_ENTRIES.map((e) => ({
      ...e,
      profitScaled: Math.round(e.profit * multiplier),
      volumeScaled: Math.round(e.volume * multiplier),
    }));
    scaled.sort((a, b) =>
      metric === 'profit' ? b.profitScaled - a.profitScaled : b.volumeScaled - a.volumeScaled,
    );
    return scaled.map((item, idx) => ({ ...item, displayRank: idx + 1 }));
  }, [multiplier, metric]);

  const top3 = ranked.slice(0, 3);

  return (
    <div className="max-w-[1100px] mx-auto px-4 lg:px-6 pt-6 pb-24 lg:pb-16">
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 mb-6">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-[#15181C] dark:text-white">
            Leaderboard
          </h1>
          <p className="text-sm text-[#6B7280] dark:text-[#94A3B8] mt-1">
            Top simulated traders ranked by realized profit and trading volume.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex items-center gap-1 p-1 rounded-lg bg-[#F4F5F7] dark:bg-[#233242]">
            {(['profit', 'volume'] as const).map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => setMetric(m)}
                className={`px-3 py-1.5 rounded-md text-xs font-semibold capitalize transition-colors cursor-pointer ${
                  metric === m
                    ? 'bg-white dark:bg-[#16222E] text-[#15181C] dark:text-white shadow-xs'
                    : 'text-[#6B7280] dark:text-[#94A3B8]'
                }`}
              >
                {m}
              </button>
            ))}
          </div>

          <div className="inline-flex items-center gap-1 p-1 rounded-lg bg-[#F4F5F7] dark:bg-[#233242]">
            {(
              [
                { id: 'today', label: 'Today' },
                { id: 'weekly', label: 'Weekly' },
                { id: 'monthly', label: 'Monthly' },
                { id: 'all', label: 'All Time' },
              ] as const
            ).map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => setPeriod(p.id)}
                className={`px-2.5 py-1.5 rounded-md text-xs font-semibold whitespace-nowrap transition-colors cursor-pointer ${
                  period === p.id
                    ? 'bg-white dark:bg-[#16222E] text-[#15181C] dark:text-white shadow-xs'
                    : 'text-[#6B7280] dark:text-[#94A3B8]'
                }`}
              >
                {p.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Top 3 Highlight Cards */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4 mb-6">
        {top3.map((entry) => (
          <div
            key={entry.trader}
            className="rounded-xl border border-[#E5E7EB] dark:border-[#2C3E50] bg-white dark:bg-[#233242] p-5 flex flex-col gap-3"
          >
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-3 min-w-0">
                <span
                  className="w-10 h-10 rounded-full text-white text-sm font-bold flex items-center justify-center shrink-0"
                  style={{ backgroundColor: entry.avatarBg }}
                >
                  {entry.initials}
                </span>
                <div className="min-w-0">
                  <div className="text-sm font-bold text-[#15181C] dark:text-white truncate">
                    {entry.trader}
                  </div>
                  <div className="text-xs text-[#6B7280] dark:text-[#94A3B8] truncate">
                    {entry.handle}
                  </div>
                </div>
              </div>
              <span className="text-lg font-bold font-mono-tabular text-[#6B7280] dark:text-[#94A3B8]">
                #{entry.displayRank}
              </span>
            </div>

            <div className="pt-2 border-t border-[#F0F1F3] dark:border-[#2C3E50] flex items-end justify-between">
              <div>
                <div className="text-[11px] font-medium text-[#6B7280] dark:text-[#94A3B8]">
                  {metric === 'profit' ? 'Net Profit' : 'Total Volume'}
                </div>
                <div
                  className={`text-xl font-bold font-mono-tabular ${
                    metric === 'profit'
                      ? 'text-[#0F9D58] dark:text-[#34D399]'
                      : 'text-[#15181C] dark:text-white'
                  }`}
                >
                  {metric === 'profit'
                    ? formatCompactCurrency(entry.profitScaled, true)
                    : formatCompactCurrency(entry.volumeScaled)}
                </div>
              </div>
              <span className="text-xs font-semibold font-mono-tabular text-[#0F9D58] dark:text-[#34D399]">
                {entry.deltaLabel}
              </span>
            </div>
          </div>
        ))}
      </div>

      {/* Full Ranked Table */}
      <div className="rounded-xl border border-[#E5E7EB] dark:border-[#2C3E50] bg-white dark:bg-[#233242] overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-xs font-semibold text-[#6B7280] dark:text-[#94A3B8] border-b border-[#E5E7EB] dark:border-[#2C3E50]">
                <th className="py-3 pl-4 pr-2 w-14">Rank</th>
                <th className="py-3 px-3">Trader</th>
                <th className="py-3 px-3 text-right">Profit</th>
                <th className="py-3 px-3 text-right">Volume</th>
                <th className="py-3 px-3 text-right hidden sm:table-cell">Win Rate</th>
                <th className="py-3 pl-3 pr-4 text-right hidden md:table-cell">Markets</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#F0F1F3] dark:divide-[#2C3E50]">
              {ranked.map((entry) => (
                <tr
                  key={entry.trader}
                  className="hover:bg-[#F8F9FA] dark:hover:bg-[#28394B] transition-colors"
                >
                  <td className="py-3 pl-4 pr-2 font-mono-tabular font-semibold text-[#6B7280] dark:text-[#94A3B8]">
                    {entry.displayRank}
                  </td>
                  <td className="py-3 px-3">
                    <div className="flex items-center gap-2.5">
                      <span
                        className="w-8 h-8 rounded-full text-white text-[11px] font-bold flex items-center justify-center shrink-0"
                        style={{ backgroundColor: entry.avatarBg }}
                      >
                        {entry.initials}
                      </span>
                      <div>
                        <div className="font-semibold text-[#15181C] dark:text-white">
                          {entry.trader}
                        </div>
                        <div className="text-[11px] text-[#6B7280] dark:text-[#94A3B8]">
                          {entry.handle}
                        </div>
                      </div>
                    </div>
                  </td>
                  <td className="py-3 px-3 text-right font-mono-tabular font-bold text-[#0F9D58] dark:text-[#34D399]">
                    {formatCompactCurrency(entry.profitScaled, true)}
                  </td>
                  <td className="py-3 px-3 text-right font-mono-tabular text-[#374151] dark:text-[#E2E8F0]">
                    {formatCompactCurrency(entry.volumeScaled)}
                  </td>
                  <td className="py-3 px-3 text-right font-mono-tabular text-[#374151] dark:text-[#E2E8F0] hidden sm:table-cell">
                    {entry.winRate.toFixed(1)}%
                  </td>
                  <td className="py-3 pl-3 pr-4 text-right font-mono-tabular text-[#6B7280] dark:text-[#94A3B8] hidden md:table-cell">
                    {entry.marketsTraded}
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
