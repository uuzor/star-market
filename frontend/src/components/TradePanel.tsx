import { useEffect, useState } from 'react';
import { Check, Minus, Plus } from 'lucide-react';
import type { Market, MarketOutcome, OrderBook, Position } from '../types';
import { formatCents, formatCurrency, formatShares } from '../utils/format';
import { isTradingClosed } from '../lib/marketStatus';
import { MarketThumb } from './MarketThumb';
import { useStellarWallet } from '../wallet/StellarWallet';

interface TradePanelProps {
  market: Market;
  outcome: MarketOutcome;
  outcomeIndex: number;
  side: 'Yes' | 'No';
  orderType: 'Market' | 'Limit';
  book: OrderBook;
  limitPriceOverride?: number | null;
  cashBalance: number;
  ownedPosition?: Position;
  busy?: boolean;
  onSideChange: (side: 'Yes' | 'No') => void;
  onOrderTypeChange: (type: 'Market' | 'Limit') => void;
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
    expiration?: 'GTC' | 'End of Day';
  }) => Promise<boolean>;
  compact?: boolean;
}

function priceWithTwoDecimals(value: number): number {
  return Math.max(1, Math.min(99, Math.round(value * 100) / 100));
}

export function TradePanel({
  market,
  outcome,
  outcomeIndex,
  side,
  orderType,
  book,
  limitPriceOverride,
  cashBalance,
  ownedPosition,
  busy = false,
  onSideChange,
  onOrderTypeChange,
  onExecuteTrade,
  compact = false,
}: TradePanelProps) {
  const { open: openWallet } = useStellarWallet();
  const [action, setAction] = useState<'Buy' | 'Sell'>('Buy');
  const [amountStr, setAmountStr] = useState('50');
  const [limitPrice, setLimitPrice] = useState(
    priceWithTwoDecimals(
      market.type === 'binary'
        ? side === 'Yes'
          ? market.outcomes[0]?.probability ?? 0
          : market.outcomes[1]?.probability ?? 100 - (market.outcomes[0]?.probability ?? 0)
        : outcome.probability,
    ),
  );
  const [limitSharesStr, setLimitSharesStr] = useState('100');
  const [expiration, setExpiration] = useState<'GTC' | 'End of Day'>('GTC');
  const [limitPriceTouched, setLimitPriceTouched] = useState(false);
  const [now, setNow] = useState(() => Math.floor(Date.now() / 1_000));
  const [errorMsg, setErrorMsg] = useState('');
  const [successMsg, setSuccessMsg] = useState('');

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Math.floor(Date.now() / 1_000)), 1_000);
    return () => window.clearInterval(timer);
  }, []);

  const tradeLabel = market.type === 'binary' ? side : outcome.label;
  const binaryYes = market.outcomes[0];
  const binaryNo = market.outcomes[1];
  const yesProbability = binaryYes?.probability ?? 0;
  const noProbability = binaryNo?.probability ?? 100 - yesProbability;
  const referencePrice =
    market.type === 'binary'
      ? side === 'Yes'
        ? yesProbability
        : noProbability
      : outcome.probability;
  const bestBid = book.bids[0]?.price ?? null;
  const bestAsk = book.asks[0]?.price ?? null;
  const bestPrice = action === 'Buy' ? bestAsk : bestBid;
  const marketPriceCents = bestPrice ?? priceWithTwoDecimals(referencePrice);

  useEffect(() => {
    if (limitPriceOverride !== null && limitPriceOverride !== undefined) {
      setLimitPrice(priceWithTwoDecimals(limitPriceOverride));
      setLimitPriceTouched(true);
      setErrorMsg('');
    }
  }, [limitPriceOverride]);

  useEffect(() => {
    if (limitPriceOverride === null || limitPriceOverride === undefined) {
      setLimitPrice(marketPriceCents);
      setLimitPriceTouched(false);
    }
  }, [outcome.id, side, limitPriceOverride]);

  useEffect(() => {
    if (!limitPriceTouched && limitPriceOverride == null) {
      setLimitPrice(marketPriceCents);
    }
  }, [marketPriceCents, limitPriceTouched, limitPriceOverride]);

  const effectivePrice = orderType === 'Limit' ? limitPrice : marketPriceCents;
  const tradingClosed = isTradingClosed(market, now);
  const heldShares = ownedPosition
    ? market.type === 'binary' && ownedPosition.side !== side
      ? 0
      : ownedPosition.shares
    : 0;
  const amountUsd = Math.max(0, Number.parseFloat(amountStr) || 0);
  const limitShares = Math.max(0, Number.parseFloat(limitSharesStr) || 0);

  const computedShares =
    orderType === 'Market'
      ? action === 'Buy'
        ? effectivePrice > 0
          ? amountUsd / (effectivePrice / 100)
          : 0
        : amountUsd
      : limitShares;

  const computedCost =
    orderType === 'Market'
      ? action === 'Buy'
        ? amountUsd
        : amountUsd * (effectivePrice / 100)
      : limitShares * (effectivePrice / 100);

  const potentialReturn = action === 'Buy' ? computedShares * 1 : computedCost;
  const roiPct =
    action === 'Buy' && computedCost > 0
      ? ((potentialReturn - computedCost) / computedCost) * 100
      : 0;

  const yesPrice = priceWithTwoDecimals(yesProbability);
  const noPrice = priceWithTwoDecimals(noProbability);

  const addAmount = (delta: number) => {
    setErrorMsg('');
    const current = Number.parseFloat(amountStr) || 0;
    setAmountStr(String(Math.max(0, Number((current + delta).toFixed(2)))));
  };

  const handleSubmit = async () => {
    setErrorMsg('');
    setSuccessMsg('');
    if (busy) return;
    if (tradingClosed) {
      setErrorMsg('Trading is closed for this market.');
      return;
    }

    if (computedShares <= 0 || computedCost <= 0) {
      setErrorMsg('Enter an amount greater than 0.');
      return;
    }

    if (orderType === 'Market' && bestPrice === null) {
      setErrorMsg('No resting book yet. Use a limit order to open this market.');
      return;
    }

    if (action === 'Buy' && computedCost > cashBalance) {
      setErrorMsg('Insufficient USDC balance.');
      return;
    }

    if (action === 'Sell') {
      if (computedShares > heldShares) {
        setErrorMsg(`You only hold ${formatShares(heldShares)} shares to sell.`);
        return;
      }
    }

    const ok = await onExecuteTrade({
      market,
      outcome,
      outcomeIndex,
      action,
      side,
      orderType,
      amountUsd: computedCost,
      shares: computedShares,
      priceCents: effectivePrice,
      expiration,
    });

    if (ok) {
      setSuccessMsg(
        orderType === 'Limit'
          ? `Limit ${action.toLowerCase()} order placed at ${effectivePrice}¢`
          : `Order submitted · ${formatShares(computedShares)} ${side} shares`,
      );
      setTimeout(() => setSuccessMsg(''), 2400);
    }
  };

  return (
    <div
      className={
        compact
          ? 'w-full'
          : 'rounded-xl border border-[#E5E7EB] dark:border-[#2C3E50] bg-white dark:bg-[#233242] p-4 shadow-[0_2px_12px_rgba(15,23,42,0.04)]'
      }
    >
      {/* Selected outcome header for multi-outcome markets */}
      {market.type === 'multi' && (
        <div className="flex items-center gap-3 pb-3 mb-3 border-b border-[#F0F1F3] dark:border-[#2C3E50]">
          <MarketThumb
            imageUrl={market.imageUrl}
            monogram={market.iconMonogram}
            bg={market.iconBg}
            alt={outcome.label}
            size="sm"
          />
          <div className="min-w-0 flex-1">
            <div className="text-[11px] font-medium text-[#6B7280] dark:text-[#94A3B8] truncate">
              Selected outcome
            </div>
            <div className="text-sm font-bold text-[#15181C] dark:text-white truncate">
              {outcome.label}
            </div>
          </div>
        </div>
      )}

      {/* Buy / Sell Tabs + Order Type Switcher */}
      <div className="flex items-center justify-between border-b border-[#E5E7EB] dark:border-[#2C3E50] mb-4">
        <div className="flex items-center gap-5">
          {(['Buy', 'Sell'] as const).map((tab) => {
            const active = action === tab;
            return (
              <button
                key={tab}
                type="button"
                onClick={() => {
                  setAction(tab);
                  setErrorMsg('');
                }}
                className={`relative pb-2.5 text-sm font-semibold transition-colors cursor-pointer ${
                  active
                    ? 'text-[#15181C] dark:text-white'
                    : 'text-[#6B7280] dark:text-[#94A3B8] hover:text-[#15181C] dark:hover:text-white'
                }`}
              >
                {tab}
                {active && (
                  <span className="absolute bottom-0 left-0 right-0 h-[2px] bg-[#15181C] dark:bg-white rounded-t-full" />
                )}
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-1 pb-2">
          {(['Market', 'Limit'] as const).map((mode) => (
            <button
              key={mode}
              type="button"
              onClick={() => {
                onOrderTypeChange(mode);
                setErrorMsg('');
              }}
              className={`px-2 py-1 rounded-md text-xs font-semibold transition-colors cursor-pointer ${
                orderType === mode
                  ? 'bg-[#F0F1F3] dark:bg-[#16222E] text-[#15181C] dark:text-white'
                  : 'text-[#6B7280] dark:text-[#94A3B8] hover:text-[#15181C] dark:hover:text-white'
              }`}
            >
              {mode}
            </button>
          ))}
        </div>
      </div>

      {market.type === 'binary' ? (
        <div className="grid grid-cols-2 gap-2.5 mb-4">
          <button
            type="button"
            onClick={() => {
              onSideChange('Yes');
              setErrorMsg('');
            }}
            className={`h-11 rounded-lg text-sm font-bold flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
              side === 'Yes'
                ? 'bg-[#0F9D58] text-white shadow-sm'
                : 'bg-[#F4F5F7] dark:bg-[#16222E] text-[#4B5563] dark:text-[#CBD5E1] hover:bg-[#E8F5EE] hover:text-[#0B7A43] dark:hover:bg-[#0F9D58]/20'
            }`}
          >
            <span>Yes</span>
            <span className="font-mono-tabular">{formatCents(yesPrice)}</span>
          </button>

          <button
            type="button"
            onClick={() => {
              onSideChange('No');
              setErrorMsg('');
            }}
            className={`h-11 rounded-lg text-sm font-bold flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
              side === 'No'
                ? 'bg-[#DC3545] text-white shadow-sm'
                : 'bg-[#F4F5F7] dark:bg-[#16222E] text-[#4B5563] dark:text-[#CBD5E1] hover:bg-[#FCECEE] hover:text-[#B91C2C] dark:hover:bg-[#DC3545]/20'
            }`}
          >
            <span>No</span>
            <span className="font-mono-tabular">{formatCents(noPrice)}</span>
          </button>
        </div>
      ) : (
        <div className="h-11 mb-4 rounded-lg bg-[#F4F5F7] dark:bg-[#16222E] text-sm font-bold flex items-center justify-center gap-1.5 text-[#15181C] dark:text-white">
          <span>{action} {outcome.label}</span>
          <span className="font-mono-tabular text-[#6B7280] dark:text-[#94A3B8]">
            @ {formatCents(marketPriceCents)}
          </span>
        </div>
      )}

      {/* Inputs */}
      {orderType === 'Market' ? (
        <div className="mb-4">
          <div className="flex items-center justify-between mb-1.5">
            <label
              htmlFor="trade-amount"
              className="text-xs font-semibold text-[#374151] dark:text-[#E2E8F0]"
            >
              {action === 'Buy' ? 'Amount' : 'Shares to sell'}
            </label>
            <span className="text-[11px] font-medium text-[#6B7280] dark:text-[#94A3B8] tabular-nums">
              {action === 'Buy'
                ? `Balance: ${formatCurrency(cashBalance)}`
                : `Owned: ${formatShares(heldShares)}`}
            </span>
          </div>

          <div className="relative">
            {action === 'Buy' && (
              <span className="absolute left-3 top-1/2 -translate-y-1/2 text-base font-bold text-[#6B7280] dark:text-[#94A3B8]">
                $
              </span>
            )}
            <input
              id="trade-amount"
              type="number"
              min="0"
              step="1"
              value={amountStr}
              onChange={(e) => {
                setAmountStr(e.target.value);
                setErrorMsg('');
              }}
              className={`w-full h-11 rounded-lg border border-[#D1D5DB] dark:border-[#394D63] bg-white dark:bg-[#16222E] text-right pr-3 text-lg font-bold tabular-nums text-[#15181C] dark:text-white outline-none focus:border-[#1652F0] ${
                action === 'Buy' ? 'pl-8' : 'pl-3'
              }`}
            />
          </div>

          <div className="grid grid-cols-4 gap-1.5 mt-2">
            {action === 'Buy' ? (
              <>
                {[1, 20, 100].map((v) => (
                  <button
                    key={v}
                    type="button"
                    onClick={() => addAmount(v)}
                    className="h-7 rounded-md border border-[#E5E7EB] dark:border-[#33465D] bg-[#F8F9FA] dark:bg-[#1A2836] hover:bg-[#EBEDF0] dark:hover:bg-[#283B4E] text-[11px] font-semibold tabular-nums text-[#374151] dark:text-[#CBD5E1] cursor-pointer"
                  >
                    +${v}
                  </button>
                ))}
                <button
                  type="button"
                  onClick={() => setAmountStr(String(Math.floor(cashBalance)))}
                  className="h-7 rounded-md border border-[#E5E7EB] dark:border-[#33465D] bg-[#F8F9FA] dark:bg-[#1A2836] hover:bg-[#EBEDF0] dark:hover:bg-[#283B4E] text-[11px] font-semibold text-[#374151] dark:text-[#CBD5E1] cursor-pointer"
                >
                  Max
                </button>
              </>
            ) : (
              [25, 50, 75, 100].map((pct) => {
                return (
                  <button
                    key={pct}
                    type="button"
                    onClick={() => setAmountStr(String(Math.floor((heldShares * pct) / 100)))}
                    className="h-7 rounded-md border border-[#E5E7EB] dark:border-[#33465D] bg-[#F8F9FA] dark:bg-[#1A2836] hover:bg-[#EBEDF0] dark:hover:bg-[#283B4E] text-[11px] font-semibold tabular-nums text-[#374151] dark:text-[#CBD5E1] cursor-pointer"
                  >
                    {pct}%
                  </button>
                );
              })
            )}
          </div>
        </div>
      ) : (
        <div className="space-y-3 mb-4">
          <div className="flex items-center justify-between gap-3">
            <span className="text-xs font-semibold text-[#374151] dark:text-[#E2E8F0]">
              Limit Price
            </span>
            <div className="flex items-center rounded-lg border border-[#D1D5DB] dark:border-[#394D63] bg-white dark:bg-[#16222E] overflow-hidden">
              <button
                type="button"
                onClick={() => {
                  setLimitPriceTouched(true);
                  setLimitPrice((p) => Math.max(1, p - 1));
                }}
                aria-label="Decrease limit price"
                className="w-8 h-9 flex items-center justify-center text-[#6B7280] hover:bg-[#F4F5F7] dark:hover:bg-[#27384B] cursor-pointer"
              >
                <Minus className="w-3.5 h-3.5" />
              </button>
              <span className="w-12 text-center text-sm font-bold font-mono-tabular text-[#15181C] dark:text-white">
                {limitPrice}¢
              </span>
              <button
                type="button"
                onClick={() => {
                  setLimitPriceTouched(true);
                  setLimitPrice((p) => Math.min(99, p + 1));
                }}
                aria-label="Increase limit price"
                className="w-8 h-9 flex items-center justify-center text-[#6B7280] hover:bg-[#F4F5F7] dark:hover:bg-[#27384B] cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          <div className="flex items-center justify-between gap-3">
            <label
              htmlFor="limit-shares"
              className="text-xs font-semibold text-[#374151] dark:text-[#E2E8F0]"
            >
              Shares
            </label>
            <input
              id="limit-shares"
              type="number"
              min="1"
              step="10"
              value={limitSharesStr}
              onChange={(e) => setLimitSharesStr(e.target.value)}
              className="w-32 h-9 px-3 rounded-lg border border-[#D1D5DB] dark:border-[#394D63] bg-white dark:bg-[#16222E] text-right text-sm font-bold tabular-nums text-[#15181C] dark:text-white outline-none focus:border-[#1652F0]"
            />
          </div>

          <div className="flex items-center justify-between gap-3">
            <span className="text-xs font-semibold text-[#374151] dark:text-[#E2E8F0]">
              Expiration
            </span>
            <span className="px-2 py-1 rounded-md bg-[#F4F5F7] dark:bg-[#16222E] text-[11px] font-semibold text-[#6B7280] dark:text-[#94A3B8]">
              GTC
            </span>
          </div>
        </div>
      )}

      {/* Summary Lines */}
      <div className="space-y-1.5 py-3 border-t border-[#F0F1F3] dark:border-[#2C3E50] text-xs">
        <div className="flex items-center justify-between">
          <span className="text-[#6B7280] dark:text-[#94A3B8]">Avg price</span>
          <span className="font-semibold font-mono-tabular text-[#15181C] dark:text-white">
            {formatCents(effectivePrice)}
          </span>
        </div>
        <div className="flex items-center justify-between">
          <span className="text-[#6B7280] dark:text-[#94A3B8]">Shares</span>
          <span className="font-semibold font-mono-tabular text-[#15181C] dark:text-white">
            {formatShares(computedShares)}
          </span>
        </div>
        <div className="flex items-center justify-between pt-1">
          <span className="text-[#6B7280] dark:text-[#94A3B8] font-medium">
            {action === 'Buy' ? 'Potential return' : 'Estimated proceeds'}
          </span>
          <span className="font-bold font-mono-tabular text-[#0F9D58] dark:text-[#34D399]">
            {formatCurrency(potentialReturn)}
            {action === 'Buy' && roiPct > 0 ? ` (${roiPct.toFixed(0)}%)` : ''}
          </span>
        </div>
      </div>

      {errorMsg && (
        <div className="mb-3">
          <p className="text-xs font-medium text-[#DC3545] dark:text-[#F87171]">{errorMsg}</p>
          {cashBalance <= 0 && (
            <button
              type="button"
              onClick={openWallet}
              className="mt-1 text-xs font-semibold text-[#1652F0] dark:text-[#93C5FD] hover:underline cursor-pointer"
            >
              Get testnet USDC
            </button>
          )}
        </div>
      )}
      {successMsg && (
        <div className="flex items-center gap-1.5 text-xs font-semibold text-[#0F9D58] dark:text-[#34D399] mb-3">
          <Check className="w-4 h-4 shrink-0" />
          <span>{successMsg}</span>
        </div>
      )}

      {/* Primary Execute CTA */}
      <button
        type="button"
        onClick={() => void handleSubmit()}
        disabled={busy || tradingClosed}
        className={`w-full h-11 rounded-lg text-sm font-bold text-white transition-colors cursor-pointer disabled:opacity-60 ${
          side === 'Yes'
            ? 'bg-[#0F9D58] hover:bg-[#0B8043]'
            : 'bg-[#DC3545] hover:bg-[#BE2837]'
        }`}
      >
        {busy
          ? 'Confirm in Freighter…'
          : tradingClosed
            ? 'Trading closed'
            : orderType === 'Limit'
              ? `Place Limit ${action} ${tradeLabel}`
              : `${action} ${tradeLabel} · ${formatCurrency(computedCost)}`}
      </button>

      <p className="text-[11px] text-center text-[#6B7280] dark:text-[#94A3B8] mt-2.5">
        Stellar CLOB ·{' '}
        <button
          type="button"
          onClick={openWallet}
          className="font-semibold text-[#1652F0] dark:text-[#93C5FD] hover:underline cursor-pointer"
        >
          USDC on testnet
        </button>
        .
      </p>
    </div>
  );
}
