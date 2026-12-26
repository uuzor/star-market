import { useEffect, useMemo, useState } from "react";
import { ChevronDown, Info, Wallet } from "lucide-react";
import type { Market } from "../types";
import { payoutFor, sharesFor } from "../lib/format";
import { useWallet } from "./Wallet";

interface TradeTicketProps {
  market: Market;
  initialOutcome?: number;
}

export function TradeTicket({ market, initialOutcome = 0 }: TradeTicketProps) {
  const [side, setSide] = useState<"Buy" | "Sell">("Buy");
  const [outcomeIndex, setOutcomeIndex] = useState(initialOutcome);
  const [amount, setAmount] = useState("25");
  const [submitted, setSubmitted] = useState(false);
  const { address, balance, balanceLoading, kind, open } = useWallet();
  const outcome = market.outcomes[outcomeIndex];

  useEffect(() => {
    setOutcomeIndex(initialOutcome);
  }, [initialOutcome]);
  const value = Number.parseFloat(amount) || 0;
  const shares = useMemo(() => sharesFor(value, outcome.price), [value, outcome.price]);
  const payout = useMemo(() => payoutFor(value, outcome.price), [value, outcome.price]);
  const chainBalance = kind === "freighter" ? balance : null;
  const insufficient = chainBalance !== null && value > chainBalance;
  const balanceLabel = !address
    ? "Wallet not connected"
    : kind === "demo"
      ? "Demo preview"
      : balanceLoading
        ? "Reading USDC…"
        : chainBalance === null
          ? "USDC unavailable"
          : `${chainBalance.toFixed(2)} USDC`;

  const submit = () => {
    if (!address) {
      open();
      return;
    }
    if (insufficient) return;
    setSubmitted(true);
    window.setTimeout(() => setSubmitted(false), 3200);
  };

  return (
    <aside className="trade-ticket" id="trade">
      <div className="trade-ticket__topline">
        <div className="segmented">
          {(["Buy", "Sell"] as const).map((item) => (
            <button
              key={item}
              className={side === item ? "segmented__item segmented__item--active" : "segmented__item"}
              onClick={() => setSide(item)}
            >
              {item}
            </button>
          ))}
        </div>
        <button className="order-type">
          Market <ChevronDown size={14} />
        </button>
      </div>

      <div className="trade-ticket__question">
        <span className="eyebrow">YOU ARE TRADING</span>
        <strong>{market.shortTitle}</strong>
      </div>

      <div className="trade-outcomes">
        {market.outcomes.map((item, index) => (
          <button
            key={item.label}
            onClick={() => setOutcomeIndex(index)}
            className={`trade-outcome ${outcomeIndex === index ? "trade-outcome--active" : ""} trade-outcome--${item.tone}`}
          >
            <span>{item.label}</span>
            <strong>{item.price}¢</strong>
          </button>
        ))}
      </div>

      <div className="amount-block">
        <div className="amount-label">
          <span>Amount</span>
          <span className="balance-label">Balance {balanceLabel}</span>
        </div>
        <div className="amount-input-wrap">
          <span>$</span>
          <input
            inputMode="decimal"
            value={amount}
            onChange={(event) => setAmount(event.target.value.replace(/[^0-9.]/g, ""))}
            aria-label="Trade amount"
          />
          <span className="amount-currency">USDC</span>
        </div>
        <div className="quick-amounts">
          {[10, 25, 50, 100].map((quick) => (
            <button key={quick} onClick={() => setAmount(String(quick))}>
              +${quick}
            </button>
          ))}
          <button
            onClick={() => setAmount(chainBalance === null ? "0" : Math.max(0, chainBalance).toFixed(2))}
            disabled={chainBalance === null}
          >
            Max
          </button>
        </div>
      </div>

      <div className="trade-summary">
        <div>
          <span>Estimated shares</span>
          <strong>{shares.toFixed(2)}</strong>
        </div>
        <div>
          <span>Payout if {outcome.label.toLowerCase()} wins</span>
          <strong className="positive">${payout.toFixed(2)}</strong>
        </div>
      </div>

      {insufficient && <p className="balance-warning">Amount exceeds your testnet USDC balance.</p>}
      <button className="trade-submit" onClick={submit} disabled={insufficient}>
        <Wallet size={17} />
        {!address
          ? "Connect wallet to trade"
          : insufficient
            ? "Insufficient USDC"
            : side === "Buy"
              ? `Buy ${outcome.label}`
              : `Sell ${outcome.label}`}
      </button>
      {submitted && (
        <p className="trade-feedback">
          <Info size={14} /> Preview only — signed order submission is next.
        </p>
      )}
      <p className="trade-disclaimer">
        {kind === "demo"
          ? "Demo wallet: the price and payout are live preview calculations."
          : "Preview only: order signing and submission come next. Settlement is on Stellar. Testnet only."}
      </p>
    </aside>
  );
}
