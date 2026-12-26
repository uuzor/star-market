import { useEffect, useState } from "react";
import type { Book } from "../types";

interface OrderBookProps {
  book: Book;
  outcomes?: string[];
}

export function OrderBook({ book, outcomes = ["Yes", "No"] }: OrderBookProps) {
  const [side, setSide] = useState(0);
  useEffect(() => {
    if (side >= outcomes.length) setSide(0);
  }, [outcomes.length, side]);
  const outcomeBook = book.outcomes.find((row) => row.outcome === side);
  const bids = outcomeBook?.bids ?? (side === 0 ? book.yesBids : side === 1 ? book.noBids : []);
  const asks = outcomeBook?.asks ?? (side === 0 ? book.yesAsks : side === 1 ? book.noAsks : []);
  const max = Math.max(...[...bids, ...asks].map((row) => row.amount), 1);
  const empty = bids.length === 0 && asks.length === 0;
  const lastPrice = book.lastTrade
    ? book.lastTrade.outcome === side
      ? book.lastTrade.price
      : side === 1 && book.lastTrade.outcome === 0
        ? 100 - book.lastTrade.price
        : null
    : null;

  return (
    <section className="order-book">
      <div className="order-book__head">
        <div>
          <span className="eyebrow">ORDER BOOK</span>
          <h3>Live orders</h3>
        </div>
        <div className="mini-segmented">
          {outcomes.map((item, index) => (
            <button
              key={`${item}-${index}`}
              onClick={() => setSide(index)}
              className={side === index ? "mini-segmented__item mini-segmented__item--active" : "mini-segmented__item"}
            >
              {item}
            </button>
          ))}
        </div>
      </div>
      {empty ? (
        <p className="book-empty">No open orders on this side. Mint a complete set or place a limit order.</p>
      ) : (
        <>
      <div className="book-columns">
        <span>Price</span>
        <span>Shares</span>
      </div>
      <div className="book-side book-side--asks">
        {asks.slice(0, 4).reverse().map((row) => (
          <div className="book-row" key={`ask-${row.price}`}>
            <span className="book-depth" style={{ width: `${(row.amount / max) * 100}%` }} />
            <span className="book-price book-price--ask">{row.price.toFixed(0)}¢</span>
            <span className="book-amount">{row.amount.toLocaleString()}</span>
          </div>
        ))}
      </div>
      <div className="book-mid">
        <span>Spread</span>
        <strong>{Math.max(1, (asks[0]?.price ?? 1) - (bids[0]?.price ?? 0)).toFixed(0)}¢</strong>
      </div>
      <div className="book-side book-side--bids">
        {bids.slice(0, 4).map((row) => (
          <div className="book-row" key={`bid-${row.price}`}>
            <span className="book-depth book-depth--bid" style={{ width: `${(row.amount / max) * 100}%` }} />
            <span className="book-price book-price--bid">{row.price.toFixed(0)}¢</span>
            <span className="book-amount">{row.amount.toLocaleString()}</span>
          </div>
        ))}
      </div>
        </>
      )}
      <div className="book-foot">
        <span>Last trade</span>
        <strong>{lastPrice !== null ? `${lastPrice.toFixed(0)}¢` : "—"}</strong>
        <span>{book.lastTrade ? `${book.lastTrade.amount.toFixed(2)} shares` : "No trades yet"}</span>
      </div>
    </section>
  );
}
