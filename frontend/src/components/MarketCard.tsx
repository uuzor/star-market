import { ArrowUpRight, Clock3, Radio, Users } from "lucide-react";
import { Link } from "react-router-dom";
import type { Market } from "../types";
import { compact } from "../lib/format";
import { MarketMark } from "./MarketMark";
import { Sparkline } from "./Sparkline";

interface MarketCardProps {
  market: Market;
  variant?: "default" | "compact";
}

export function MarketCard({ market, variant = "default" }: MarketCardProps) {
  const accent = market.change >= 0 ? "var(--yes)" : "var(--no)";
  return (
    <article className={`market-card market-card--${variant}`}>
      <div className="market-card__top">
        <MarketMark mark={market.mark} />
        <div className="market-card__heading">
          <div className="market-card__eyebrow">
            {market.live && (
              <span className="live-label">
                <Radio size={11} strokeWidth={2.6} /> LIVE
              </span>
            )}
            <Link to={`/?category=${market.category}`} className="market-card__category">
              {market.live ? (market.category === "Trending" ? "On-chain" : market.category) : market.eyebrow}
            </Link>
          </div>
          <Link to={`/market/${market.id}`} className="market-card__title">
            {market.shortTitle}
          </Link>
        </div>
        <ArrowUpRight className="market-card__arrow" size={17} />
      </div>

      <div className="market-card__chart">
        <Sparkline data={market.sparkline} color={accent} fill height={48} width={160} />
        <div className="market-card__probability">
          <strong>{market.yes}%</strong>
          <span style={{ color: accent }} title={market.tradeCount ? undefined : "No on-chain trades yet"}>
            {market.tradeCount ? `${market.change > 0 ? "↑" : market.change < 0 ? "↓" : "→"} ${Math.abs(market.change).toFixed(1)}%` : "—"}
          </span>
        </div>
      </div>

      <div className="market-card__outcomes">
        {market.outcomes.map((outcome, index) => (
          <Link
            key={`${outcome.label}-${index}`}
            to={`/market/${market.id}?outcome=${index}`}
            className={`outcome-button outcome-button--${outcome.tone}`}
          >
            <span>{outcome.label}</span>
            <strong>{outcome.price}¢</strong>
          </Link>
        ))}
      </div>

      <div className="market-card__footer">
        <span className="market-meta">
          <Users size={13} /> {compact(market.volume)} vol
        </span>
        <span className="market-meta">
          <Clock3 size={13} /> {market.closeLabel}
        </span>
      </div>
    </article>
  );
}
