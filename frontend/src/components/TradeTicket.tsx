import { useMemo, useState } from "react";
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
  const { address, open } = useWallet();
  const outcome = market.outcomes[outcomeIndex];
  const value = Number.parseFloat(amount) || 0;
  const shares = useMemo(() => sharesFor(value, outcome.price), [value, outcome.price]);
  const payout = useMemo(() => payoutFor(value, outcome.price), [value, outcome.price]);

  const submit = () => {
    if (!address) {
      open();
      return;
    }
    setSubmitted(true);
    window.setTimeout(() => setSubmitted(false), 3200);
  };

  return (
    <aside className="trade-ticket">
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
          <span className="balance-label">Balance $0.00</span>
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
          <button onClick={() => setAmount("0")}>Max</button>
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

      <button className="trade-submit" onClick={submit}>
        <Wallet size={17} />
        {address ? (side === "Buy" ? `Buy ${outcome.label}` : `Sell ${outcome.label}`) : "Connect wallet to trade"}
      </button>
      {submitted && (
        <p className="trade-feedback">
          <Info size={14} /> Preview only — wallet signing is next.
        </p>
      )}
      <p className="trade-disclaimer">
        Market orders execute against the CLOB. Settlement happens on Stellar. Testnet only.
      </p>
    </aside>
  );
}
