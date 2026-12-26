import { useState } from "react";
import type { Book } from "../types";

interface OrderBookProps {
  book: Book;
}

export function OrderBook({ book }: OrderBookProps) {
  const [side, setSide] = useState<"Yes" | "No">("Yes");
  const bids = side === "Yes" ? book.yesBids : book.noBids;
  const asks = side === "Yes" ? book.yesAsks : book.noAsks;
  const max = Math.max(...[...bids, ...asks].map((row) => row.amount), 1);

  return (
    <section className="order-book">
      <div className="order-book__head">
        <div>
          <span className="eyebrow">ORDER BOOK</span>
          <h3>Open interest</h3>
        </div>
        <div className="mini-segmented">
          {(["Yes", "No"] as const).map((item) => (
            <button
              key={item}
              onClick={() => setSide(item)}
              className={side === item ? "mini-segmented__item mini-segmented__item--active" : "mini-segmented__item"}
            >
              {item}
            </button>
          ))}
        </div>
      </div>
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
      <div className="book-foot">
        <span>Last trade</span>
        <strong>{book.lastTrade ? `${book.lastTrade.price.toFixed(0)}¢` : "—"}</strong>
        <span>{book.lastTrade ? `${book.lastTrade.amount.toLocaleString()} shares` : "No trades yet"}</span>
      </div>
    </section>
  );
}
