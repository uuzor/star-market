import type { Market } from "../types";

export function Ticker({ markets }: { markets: Market[] }) {
  if (markets.length === 0) return null;
  const items = markets.slice(0, 12).map((market) => ({
    id: market.id,
    label: market.shortTitle.slice(0, 22).toUpperCase(),
    value: `${market.yes}¢`,
    tone: market.change > 0 ? "up" : market.change < 0 ? "down" : "flat",
  }));
  const rows = [...items, ...items];

  return (
    <div className="ticker">
      <div className="ticker__track">
        <span className="ticker__label"><i /> MARKET PULSE</span>
        {rows.map((item, index) => (
          <span className="ticker__item" key={`${item.id}-${index}`}>
            <strong>{item.label}</strong>
            <span className={`ticker__value ticker__value--${item.tone}`}>{item.value}</span>
            <span className="ticker__arrow">{item.tone === "up" ? "↗" : item.tone === "down" ? "↘" : "→"}</span>
          </span>
        ))}
      </div>
    </div>
  );
}
