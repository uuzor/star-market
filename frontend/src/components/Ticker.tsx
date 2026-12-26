import { ticker } from "../data";

export function Ticker() {
  return (
    <div className="ticker">
      <div className="ticker__track">
        <span className="ticker__label"><i /> MARKET PULSE</span>
        {[...ticker, ...ticker].map((item, index) => (
          <span className="ticker__item" key={`${item.label}-${index}`}>
            <strong>{item.label}</strong>
            <span className={`ticker__value ticker__value--${item.tone}`}>{item.value}</span>
            <span className="ticker__arrow">{item.tone === "up" ? "↗" : item.tone === "down" ? "↘" : "→"}</span>
          </span>
        ))}
      </div>
    </div>
  );
}
