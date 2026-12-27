import { useMemo, useState } from 'react';
import { ArrowDownLeft, ArrowUpRight, Trash2 } from 'lucide-react';
import type { OpenOrder, Position, Timeframe, TradeActivity } from '../types';
import { formatCurrency, formatShares } from '../utils/format';
import { MarketThumb } from './MarketThumb';
import { ProbabilityChart } from './ProbabilityChart';

interface PortfolioViewProps {
  isSignedIn: boolean;
  cashBalance: number;
  positions: Position[];
  openOrders: OpenOrder[];
  activity: TradeActivity[];
  onOpenAuth: (mode: 'login' | 'signup') => void;
  onOpenDeposit: () => void;
  onOpenWithdraw: () => void;
  onOpenMarket: (marketId: string) => void;
  onSellPosition: (position: Position) => void;
  onCancelOrder: (orderId: string) => void;
}

export function PortfolioView({
  isSignedIn,
  cashBalance,
  positions,
  openOrders,
  activity,
  onOpenAuth,
  onOpenDeposit,
  onOpenWithdraw,
  onOpenMarket,
  onSellPosition,
  onCancelOrder,
}: PortfolioViewProps) {
  const [tab, setTab] = useState<'positions' | 'orders' | 'history'>('positions');
  const [chartTf, setChartTf] = useState<Timeframe>('1M');

  const positionsValue = useMemo(
    () => positions.reduce((sum, p) => sum + p.shares * (p.currentPrice / 100), 0),
    [positions],
  );
  const costBasis = useMemo(
    () =>
      positions.reduce(
        (sum, p) => sum + (typeof p.avgPrice === 'number' ? p.shares * (p.avgPrice / 100) : 0),
        0,
      ),
    [positions],
  );
  const totalValue = positionsValue + cashBalance;
  const hasCostBasis = positions.some((p) => typeof p.avgPrice === 'number');
  const unrealizedPnl = costBasis > 0 ? positionsValue - costBasis : 0;
  const myTrades = activity.filter((a) => a.isMine);

  // Clean synthetic equity curve plotted inside the reusable chart component
  const equityHistory = useMemo(() => {
    const labels =
      chartTf === '1D'
        ? ['00:00', '04:00', '08:00', '12:00', '16:00', '20:00', 'Now']
        : chartTf === '1W'
          ? ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']
          : ['Nov 28', 'Dec 3', 'Dec 8', 'Dec 13', 'Dec 18', 'Dec 22', 'Dec 26'];
    const curve = [38, 44, 41, 52, 49, 61, 68];
    return labels.map((label, idx) => ({
      time: idx,
      label,
      values: { equity: curve[idx] },
    }));
  }, [chartTf]);

  if (!isSignedIn) {
    return (
      <div className="max-w-[680px] mx-auto px-4 pt-16 pb-24 text-center">
        <h1 className="text-2xl font-bold tracking-tight text-[#15181C] dark:text-white">
          Sign in to view your portfolio
        </h1>
        <p className="text-sm text-[#6B7280] dark:text-[#94A3B8] mt-2 max-w-md mx-auto">
          Connect a Stellar testnet wallet to track positions, resting CLOB orders, and settlement.
        </p>
        <div className="flex items-center justify-center gap-3 mt-6">
          <button
            type="button"
            onClick={() => onOpenAuth('login')}
            className="px-5 py-2.5 rounded-lg border border-[#D1D5DB] dark:border-[#394D63] text-sm font-semibold text-[#15181C] dark:text-white hover:bg-[#F4F5F7] dark:hover:bg-[#233242] transition-colors cursor-pointer"
          >
            Log In
          </button>
          <button
            type="button"
            onClick={() => onOpenAuth('signup')}
            className="px-5 py-2.5 rounded-lg bg-[#1652F0] hover:bg-[#1040C8] text-white text-sm font-semibold transition-colors cursor-pointer"
          >
            Sign Up
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="max-w-[1180px] mx-auto px-4 lg:px-6 pt-6 pb-24 lg:pb-16">
      {/* Top Split: Portfolio KPI + Actions + Equity Chart */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 mb-6">
        <div className="lg:col-span-5 rounded-xl border border-[#E5E7EB] dark:border-[#2C3E50] bg-white dark:bg-[#233242] p-5 flex flex-col justify-between gap-5">
          <div>
            <div className="text-xs font-semibold text-[#6B7280] dark:text-[#94A3B8]">
              Portfolio Value
            </div>
            <div className="text-3xl font-bold font-mono-tabular text-[#15181C] dark:text-white mt-1">
              {formatCurrency(totalValue)}
            </div>
            <div
              className={`text-sm font-semibold font-mono-tabular mt-1 ${
                !hasCostBasis
                  ? 'text-[#6B7280] dark:text-[#94A3B8]'
                  : unrealizedPnl >= 0
                    ? 'text-[#0F9D58] dark:text-[#34D399]'
                    : 'text-[#DC3545] dark:text-[#F87171]'
              }`}
            >
              {hasCostBasis
                ? `${formatCurrency(unrealizedPnl, true)} unrealized P&L`
                : 'Cost basis not indexed yet'}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-4 pt-4 border-t border-[#F0F1F3] dark:border-[#2C3E50]">
            <div>
              <div className="text-xs text-[#6B7280] dark:text-[#94A3B8]">Available Cash</div>
              <div className="text-lg font-bold font-mono-tabular text-[#0F9D58] dark:text-[#34D399] mt-0.5">
                {formatCurrency(cashBalance)}
              </div>
            </div>
            <div>
              <div className="text-xs text-[#6B7280] dark:text-[#94A3B8]">Positions Value</div>
              <div className="text-lg font-bold font-mono-tabular text-[#15181C] dark:text-white mt-0.5">
                {formatCurrency(positionsValue)}
              </div>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            <button
              type="button"
              onClick={onOpenDeposit}
              className="h-10 rounded-lg bg-[#1652F0] hover:bg-[#1040C8] text-white text-sm font-semibold flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
            >
              <ArrowDownLeft className="w-4 h-4" />
              Deposit
            </button>
            <button
              type="button"
              onClick={onOpenWithdraw}
              className="h-10 rounded-lg border border-[#D1D5DB] dark:border-[#394D63] text-[#15181C] dark:text-white hover:bg-[#F4F5F7] dark:hover:bg-[#2C3F54] text-sm font-semibold flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
            >
              <ArrowUpRight className="w-4 h-4" />
              Withdraw
            </button>
          </div>
        </div>

        <div className="lg:col-span-7 rounded-xl border border-[#E5E7EB] dark:border-[#2C3E50] bg-white dark:bg-[#233242] p-5">
          <div className="flex items-center justify-between mb-2">
            <span className="text-sm font-bold text-[#15181C] dark:text-white">
              Performance Trend
            </span>
            <span className="text-xs font-semibold font-mono-tabular text-[#0F9D58] dark:text-[#34D399]">
              +{((unrealizedPnl / Math.max(1, costBasis)) * 100).toFixed(1)}% open ROI
            </span>
          </div>
          <ProbabilityChart
            history={equityHistory}
            outcomes={[
              {
                id: 'equity',
                label: 'Return index',
                probability: 68,
                change24h: 4.2,
                volume: 0,
                color: '#1652F0',
              },
            ]}
            isBinary
            compact
            timeframe={chartTf}
            onTimeframeChange={setChartTf}
            height={175}
          />
        </div>
      </div>

      {/* Tabs: Positions / Open Orders / History */}
      <div className="flex items-center gap-6 border-b border-[#E5E7EB] dark:border-[#2C3E50] mb-4">
        {(
          [
            { id: 'positions', label: `Positions (${positions.length})` },
            { id: 'orders', label: `Open Orders (${openOrders.length})` },
            { id: 'history', label: `History (${myTrades.length})` },
          ] as const
        ).map((t) => {
          const active = tab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className={`relative pb-2.5 text-sm font-semibold whitespace-nowrap transition-colors cursor-pointer ${
                active
                  ? 'text-[#15181C] dark:text-white'
                  : 'text-[#6B7280] dark:text-[#94A3B8] hover:text-[#15181C] dark:hover:text-white'
              }`}
            >
              {t.label}
              {active && (
                <span className="absolute bottom-0 left-0 right-0 h-[2px] bg-[#1652F0] rounded-t-full" />
              )}
            </button>
          );
        })}
      </div>

      <div className="rounded-xl border border-[#E5E7EB] dark:border-[#2C3E50] bg-white dark:bg-[#233242] overflow-hidden">
        {tab === 'positions' &&
          (positions.length === 0 ? (
            <div className="py-12 px-6 text-center text-sm text-[#6B7280] dark:text-[#94A3B8]">
              No active positions yet. Trade any market to see your holdings here.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-left text-xs font-semibold text-[#6B7280] dark:text-[#94A3B8] border-b border-[#E5E7EB] dark:border-[#2C3E50]">
                    <th className="py-3 pl-4 pr-3">Market</th>
                    <th className="py-3 px-3 text-right">Avg</th>
                    <th className="py-3 px-3 text-right">Current</th>
                    <th className="py-3 px-3 text-right hidden sm:table-cell">Shares</th>
                    <th className="py-3 px-3 text-right">Value / P&amp;L</th>
                    <th className="py-3 pl-3 pr-4 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F0F1F3] dark:divide-[#2C3E50]">
                  {positions.map((pos) => {
                    const value = pos.shares * (pos.currentPrice / 100);
                    const cost =
                      typeof pos.avgPrice === 'number' ? pos.shares * (pos.avgPrice / 100) : null;
                    const pnl = cost === null ? null : value - cost;
                    return (
                      <tr
                        key={pos.id}
                        className="hover:bg-[#F8F9FA] dark:hover:bg-[#28394B] transition-colors"
                      >
                        <td className="py-3 pl-4 pr-3">
                          <button
                            type="button"
                            onClick={() => onOpenMarket(pos.marketId)}
                            className="flex items-center gap-3 text-left cursor-pointer"
                          >
                            <MarketThumb
                              imageUrl={pos.marketImage}
                              monogram={pos.marketMonogram}
                              bg={pos.marketIconBg}
                              alt={pos.marketTitle}
                              size="sm"
                            />
                            <div className="min-w-0">
                              <div className="font-semibold text-[#15181C] dark:text-white line-clamp-1">
                                {pos.marketTitle}
                              </div>
                              <div className="text-xs mt-0.5">
                                <span
                                  className={`font-semibold ${
                                    pos.side === 'Yes'
                                      ? 'text-[#0F9D58] dark:text-[#34D399]'
                                      : 'text-[#DC3545] dark:text-[#F87171]'
                                  }`}
                                >
                                  {pos.side}
                                </span>{' '}
                                <span className="text-[#6B7280] dark:text-[#94A3B8]">
                                  · {pos.outcomeLabel}
                                </span>
                              </div>
                            </div>
                          </button>
                        </td>
                        <td className="py-3 px-3 text-right font-mono-tabular text-[#6B7280] dark:text-[#94A3B8]">
                          {pos.avgPrice}¢
                        </td>
                        <td className="py-3 px-3 text-right font-mono-tabular font-semibold text-[#15181C] dark:text-white">
                          {pos.currentPrice}¢
                        </td>
                        <td className="py-3 px-3 text-right font-mono-tabular text-[#374151] dark:text-[#E2E8F0] hidden sm:table-cell">
                          {formatShares(pos.shares)}
                        </td>
                        <td className="py-3 px-3 text-right">
                          <div className="font-mono-tabular font-semibold text-[#15181C] dark:text-white">
                            {formatCurrency(value)}
                          </div>
                          <div
                            className={`text-[11px] font-mono-tabular font-semibold ${
                              pnl === null
                                ? 'text-[#6B7280] dark:text-[#94A3B8]'
                                : pnl >= 0
                                  ? 'text-[#0F9D58] dark:text-[#34D399]'
                                  : 'text-[#DC3545] dark:text-[#F87171]'
                            }`}
                          >
                            {pnl === null ? '—' : formatCurrency(pnl, true)}
                          </div>
                        </td>
                        <td className="py-3 pl-3 pr-4 text-right">
                          <button
                            type="button"
                            onClick={() => onSellPosition(pos)}
                            className="px-3 py-1.5 rounded-md bg-[#F4F5F7] dark:bg-[#16222E] hover:bg-[#DC3545] text-[#374151] dark:text-[#CBD5E1] hover:text-white text-xs font-semibold transition-colors cursor-pointer"
                          >
                            Sell
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ))}

        {tab === 'orders' &&
          (openOrders.length === 0 ? (
            <div className="py-12 px-6 text-center text-sm text-[#6B7280] dark:text-[#94A3B8]">
              No open limit orders.
            </div>
          ) : (
            <div className="divide-y divide-[#F0F1F3] dark:divide-[#2C3E50]">
              {openOrders.map((ord) => (
                <div
                  key={ord.id}
                  className="flex flex-wrap items-center justify-between gap-3 px-4 py-3.5"
                >
                  <button
                    type="button"
                    onClick={() => onOpenMarket(ord.marketId)}
                    className="text-left min-w-0 flex-1 cursor-pointer"
                  >
                    <div className="text-sm font-semibold text-[#15181C] dark:text-white truncate">
                      {ord.marketTitle}
                    </div>
                    <div className="text-xs text-[#6B7280] dark:text-[#94A3B8] mt-0.5">
                      Limit {ord.action}{' '}
                      <span
                        className={`font-semibold ${
                          ord.side === 'Yes'
                            ? 'text-[#0F9D58] dark:text-[#34D399]'
                            : 'text-[#DC3545] dark:text-[#F87171]'
                        }`}
                      >
                        {ord.side}
                      </span>{' '}
                      at <span className="font-mono-tabular">{ord.limitPrice}¢</span> ·{' '}
                      {ord.filledShares}/{ord.shares} shares · {ord.expiration}
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={() => onCancelOrder(ord.id)}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-md text-xs font-semibold text-[#DC3545] hover:bg-[#FCECEE] dark:hover:bg-[#DC3545]/15 transition-colors cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    Cancel
                  </button>
                </div>
              ))}
            </div>
          ))}

        {tab === 'history' &&
          (myTrades.length === 0 ? (
            <div className="py-12 px-6 text-center text-sm text-[#6B7280] dark:text-[#94A3B8]">
              Your executed trades from this session will appear here.
            </div>
          ) : (
            <div className="divide-y divide-[#F0F1F3] dark:divide-[#2C3E50]">
              {myTrades.map((item) => (
                <div key={item.id} className="flex items-center justify-between gap-3 px-4 py-3.5 text-sm">
                  <div className="min-w-0">
                    <div className="font-semibold text-[#15181C] dark:text-white truncate">
                      {item.marketTitle}
                    </div>
                    <div className="text-xs text-[#6B7280] dark:text-[#94A3B8]">
                      {item.action} {formatShares(item.shares)} {item.side} at {item.price}¢ ·{' '}
                      {item.timestamp}
                    </div>
                  </div>
                  <span className="font-mono-tabular font-bold text-[#15181C] dark:text-white shrink-0">
                    {formatCurrency(item.amount)}
                  </span>
                </div>
              ))}
            </div>
          ))}
      </div>
    </div>
  );
}
