import { useMemo } from 'react';
import type { OrderBook } from '../types';
import { formatCurrency } from '../utils/format';

interface OrderBookPanelProps {
  book: OrderBook;
  side: 'Yes' | 'No';
  onSideChange: (side: 'Yes' | 'No') => void;
  onPickPrice: (priceCents: number) => void;
  loading?: boolean;
  showSideToggle?: boolean;
  sourceLabel?: string;
}

export function OrderBookPanel({
  book,
  side,
  onSideChange,
  onPickPrice,
  loading = false,
  showSideToggle = true,
  sourceLabel = 'Stellar CLOB',
}: OrderBookPanelProps) {
  const maxTotal = useMemo(() => {
    const askMax = book.asks.reduce((m, r) => Math.max(m, r.total), 1);
    const bidMax = book.bids.reduce((m, r) => Math.max(m, r.total), 1);
    return Math.max(askMax, bidMax);
  }, [book]);
  const hasTwoSidedBook = book.asks.length > 0 && book.bids.length > 0;

  return (
    <div className="rounded-xl border border-[#E5E7EB] dark:border-[#2C3E50] bg-white dark:bg-[#233242] overflow-hidden">
      {/* Header tabs */}
      <div className="flex items-center justify-between px-4 h-11 border-b border-[#E5E7EB] dark:border-[#2C3E50]">
        <span className="text-sm font-semibold text-[#15181C] dark:text-white">
          Order Book
          <span className="ml-2 rounded bg-[#F0F1F3] dark:bg-[#192634] px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-[#6B7280] dark:text-[#94A3B8]">
            {sourceLabel}
          </span>
        </span>
        <div className="flex items-center gap-4 h-full">
          {showSideToggle && (['Yes', 'No'] as const).map((s) => {
            const active = side === s;
            return (
              <button
                key={s}
                type="button"
                onClick={() => onSideChange(s)}
                className={`relative h-full text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                  active
                    ? 'text-[#15181C] dark:text-white'
                    : 'text-[#6B7280] dark:text-[#94A3B8] hover:text-[#15181C] dark:hover:text-white'
                }`}
              >
                Trade {s}
                {active && (
                  <span className="absolute bottom-0 left-0 right-0 h-[2px] bg-[#1652F0] rounded-t-full" />
                )}
              </button>
            );
          })}
        </div>
      </div>

      {/* Column headers */}
      <div className="grid grid-cols-3 px-4 py-2 text-[11px] font-semibold text-[#6B7280] dark:text-[#94A3B8] border-b border-[#F0F1F3] dark:border-[#2C3E50]">
        <span>Price</span>
        <span className="text-right">Shares</span>
        <span className="text-right">Total</span>
      </div>

      {/* Asks (Sell side) */}
      <div className="flex flex-col">
        {book.asks.map((lvl) => {
          const widthPct = Math.min(100, (lvl.total / maxTotal) * 100);
          return (
            <button
              key={`ask-${lvl.price}`}
              type="button"
              onClick={() => onPickPrice(lvl.price)}
              title={`Set limit price to ${lvl.price}¢`}
              className="relative grid grid-cols-3 items-center px-4 h-8 text-xs font-mono-tabular hover:bg-[#FCECEE]/70 dark:hover:bg-[#DC3545]/15 transition-colors text-left cursor-pointer"
            >
              <span
                className="pointer-events-none absolute inset-y-0 left-0 bg-[#DC3545]/10 dark:bg-[#DC3545]/18"
                style={{ width: `${widthPct}%` }}
              />
              <span className="relative z-10 font-semibold text-[#DC3545] dark:text-[#F87171]">
                {lvl.price}¢
              </span>
              <span className="relative z-10 text-right text-[#374151] dark:text-[#E2E8F0]">
                {lvl.shares.toLocaleString('en-US')}
              </span>
              <span className="relative z-10 text-right text-[#6B7280] dark:text-[#94A3B8]">
                {formatCurrency(lvl.total).replace('.00', '')}
              </span>
            </button>
          );
        })}
      </div>

      {/* Spread & Last Midpoint Bar */}
      <div className="flex items-center justify-between px-4 py-2 bg-[#F8F9FA] dark:bg-[#192634] border-y border-[#E5E7EB] dark:border-[#2C3E50] text-[11px] font-medium text-[#6B7280] dark:text-[#94A3B8]">
        <span>
          Last: <strong className="font-mono-tabular text-[#15181C] dark:text-white">{book.lastPrice}¢</strong>
        </span>
        <span>
          Spread:{' '}
          <strong className="font-mono-tabular text-[#15181C] dark:text-white">
            {hasTwoSidedBook ? `${book.spread}¢` : '—'}
          </strong>
        </span>
      </div>

      {/* Bids (Buy side) */}
      <div className="flex flex-col">
        {book.bids.map((lvl) => {
          const widthPct = Math.min(100, (lvl.total / maxTotal) * 100);
          return (
            <button
              key={`bid-${lvl.price}`}
              type="button"
              onClick={() => onPickPrice(lvl.price)}
              title={`Set limit price to ${lvl.price}¢`}
              className="relative grid grid-cols-3 items-center px-4 h-8 text-xs font-mono-tabular hover:bg-[#E8F5EE]/70 dark:hover:bg-[#0F9D58]/15 transition-colors text-left cursor-pointer"
            >
              <span
                className="pointer-events-none absolute inset-y-0 left-0 bg-[#0F9D58]/10 dark:bg-[#0F9D58]/18"
                style={{ width: `${widthPct}%` }}
              />
              <span className="relative z-10 font-semibold text-[#0F9D58] dark:text-[#34D399]">
                {lvl.price}¢
              </span>
              <span className="relative z-10 text-right text-[#374151] dark:text-[#E2E8F0]">
                {lvl.shares.toLocaleString('en-US')}
              </span>
              <span className="relative z-10 text-right text-[#6B7280] dark:text-[#94A3B8]">
                {formatCurrency(lvl.total).replace('.00', '')}
              </span>
            </button>
          );
        })}
      </div>

      <div className="px-4 py-2 text-[11px] text-[#6B7280] dark:text-[#94A3B8] border-t border-[#F0F1F3] dark:border-[#2C3E50]">
        Click any price level to populate a limit order.
      </div>
    </div>
  );
}
