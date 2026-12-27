import type { MarketMark as MarketMarkType } from "../types";

interface MarketMarkProps {
  mark: MarketMarkType;
  size?: "sm" | "md" | "lg";
}

export function MarketMark({ mark, size = "md" }: MarketMarkProps) {
  return (
    <span
      className={`market-mark market-mark--${size}`}
      style={{ background: mark.tone }}
      title={mark.label}
    >
      {mark.glyph ?? mark.label}
    </span>
  );
}
