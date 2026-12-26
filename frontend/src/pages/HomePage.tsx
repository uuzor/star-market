import { useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import {
  ArrowRight,
  ArrowUpRight,
  BarChart3,
  Clock3,
  Flame,
  Plus,
  SearchX,
  ShieldCheck,
  Sparkles,
  Users,
} from "lucide-react";
import { activity, categories, categoryInfo, featured, markets, pools } from "../data";
import { compact } from "../lib/format";
import { fetchLiveMarkets } from "../lib/api";
import { MarketCard } from "../components/MarketCard";
import { MarketMark } from "../components/MarketMark";
import { ProbabilityChart } from "../components/ProbabilityChart";
import { Ticker } from "../components/Ticker";
import type { Market } from "../types";

type Sort = "volume" | "closing" | "new";

export function HomePage() {
  const [params] = useSearchParams();
  const searchTerm = (params.get("q") ?? "").trim();
  const query = searchTerm.toLowerCase();
  const rawCategory = params.get("category") ?? "Trending";
  const category = categories.includes(rawCategory as (typeof categories)[number])
    ? (rawCategory as (typeof categories)[number])
    : "Trending";
  const [sort, setSort] = useState<Sort>("volume");
  const [liveCount, setLiveCount] = useState<number | null>(null);
  const [liveMarkets, setLiveMarkets] = useState<Market[]>([]);

  useEffect(() => {
    let cancelled = false;
    fetchLiveMarkets(9)
      .then(({ markets: rows, total }) => {
        if (!cancelled) {
          setLiveMarkets(rows);
          setLiveCount(total);
        }
      })
      .catch(() => {
        if (!cancelled) setLiveCount(null);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const allMarkets = useMemo(() => {
    const ids = new Set(markets.map((market) => market.id));
    return [...markets, ...liveMarkets.filter((market) => !ids.has(market.id))];
  }, [liveMarkets]);

  const filtered = useMemo(() => {
    const inCategory =
      category === "Trending"
        ? allMarkets
        : allMarkets.filter((market) => market.category === category);
    const searched = query
      ? inCategory.filter((market) =>
          [market.title, market.shortTitle, market.category, ...(market.tags ?? [])]
            .join(" ")
            .toLowerCase()
            .includes(query),
        )
      : inCategory;
    return [...searched].sort((a, b) => {
      if (sort === "closing") return new Date(a.closesAt).getTime() - new Date(b.closesAt).getTime();
      if (sort === "new") return b.change - a.change;
      return b.volume - a.volume;
    });
  }, [allMarkets, category, query, sort]);

  const categoryPath = (item: (typeof categories)[number]) => {
    const next = new URLSearchParams();
    if (item !== "Trending") next.set("category", item);
    if (searchTerm) next.set("q", searchTerm);
    const query = next.toString();
    return query ? `/?${query}` : "/";
  };
  const categoryCounts = useMemo(
    () =>
      Object.fromEntries(
        categories.map((item) => [
          item,
          item === "Trending" ? allMarkets.length : allMarkets.filter((market) => market.category === item).length,
        ]),
      ) as Record<(typeof categories)[number], number>,
    [allMarkets],
  );
  const scopedMarkets =
    category === "Trending" ? allMarkets : allMarkets.filter((market) => market.category === category);
  const railMarkets = query ? filtered : scopedMarkets;
  const hero =
    (query ? filtered[0] : category === "Trending" ? featured[0] : scopedMarkets[0]) ?? featured[0] ?? allMarkets[0];
  const sideMarkets = railMarkets.filter((market) => market.id !== hero.id).slice(0, 4);

  return (
    <div className="home-page">
      <Ticker />

      <div className="home-shell">
        <section className="hero-layout" aria-labelledby="featured-heading">
          <article className="hero-market">
            <div className="hero-market__main">
              <div className="hero-kicker">
                {hero.live && <span className="live-label"><i /> LIVE</span>}
                <span>{hero.eyebrow}</span>
                <span className="hero-kicker__dot">·</span>
                <span>{hero.closeLabel}</span>
              </div>
              <h1 id="featured-heading">{hero.title}</h1>
              <p className="hero-description">{hero.description}</p>
              <div className="hero-actions">
                {hero.outcomes.map((outcome, index) => (
                  <Link
                    key={outcome.label}
                    to={`/market/${hero.id}?outcome=${index}`}
                    className={`hero-outcome hero-outcome--${outcome.tone}`}
                  >
                    <span>{outcome.label}</span>
                    <strong>{outcome.price}¢</strong>
                  </Link>
                ))}
              </div>
              <div className="hero-stats">
                <span><BarChart3 size={14} /> {compact(hero.volume)} volume</span>
                <span><Users size={14} /> {hero.traders.toLocaleString()} traders</span>
                <span><Clock3 size={14} /> {hero.closeLabel}</span>
              </div>
            </div>
            <div className="hero-market__chart">
              <div className="hero-probability">
                <strong>{hero.yes}%</strong>
                <span>chance {hero.outcomes[0].label.toLowerCase()}</span>
              </div>
              <ProbabilityChart market={hero} tall />
            </div>
            <div className="hero-market__stamp">
              <span>Market by</span>
              <strong>star<span>market</span></strong>
            </div>
          </article>

          <aside className="hero-rail">
            {sideMarkets.length > 0 ? (
              <div className="rail-card rail-card--signal">
                <div className="rail-heading">
                  <span className="eyebrow">THE SIGNAL</span>
                  <span className="rail-live"><i /> LIVE</span>
                </div>
                <h2>What the market is watching</h2>
                <div className="signal-list">
                  {sideMarkets.slice(0, 3).map((market) => (
                    <Link key={market.id} to={`/market/${market.id}`} className="signal-row">
                      <MarketMark mark={market.mark} size="sm" />
                      <span>
                        <strong>{market.shortTitle}</strong>
                        <small>{market.category} · {market.closeLabel}</small>
                      </span>
                      <b>{market.yes}%</b>
                    </Link>
                  ))}
                </div>
                <Link to="/" className="text-link">Browse all markets <ArrowRight size={14} /></Link>
              </div>
            ) : query ? (
              <div className="rail-card rail-card--signal">
                <div className="rail-heading">
                  <span className="eyebrow">SEARCH</span>
                  <span className="rail-count">{filtered.length} {filtered.length === 1 ? "match" : "matches"}</span>
                </div>
                <h2>“{searchTerm.toUpperCase()}”</h2>
                <p className="rail-copy">
                  {category === "Trending" ? "Matching markets across every category." : `Matching markets in ${category}.`}
                </p>
                <Link to="/" className="text-link">Clear search <ArrowRight size={14} /></Link>
              </div>
            ) : (
              <div className="rail-card rail-card--signal">
                <div className="rail-heading">
                  <span className="eyebrow">CATEGORY</span>
                  <span className="rail-count">
                    {categoryCounts[category]} {categoryCounts[category] === 1 ? "market" : "markets"}
                  </span>
                </div>
                <h2>{category === "Trending" ? "Across every category" : category}</h2>
                <p className="rail-copy">{categoryInfo[category].description}</p>
                <Link to="/" className="text-link">Browse all markets <ArrowRight size={14} /></Link>
              </div>
            )}

            <div className="rail-card rail-card--pool">
              <div className="pool-orb"><Sparkles size={21} /></div>
              <span className="eyebrow">CREATOR POOLS</span>
              <h2>One market. One group. One shared pot.</h2>
              <p>Invite friends into a pool, pick an outcome, and split the winnings. No order book needed.</p>
              <div className="pool-card__footer">
                <div className="avatar-stack">
                  {pools[0].avatarTones.map((tone, index) => (
                    <span key={tone} style={{ background: tone }}>{["T", "A", "L", "F"][index]}</span>
                  ))}
                </div>
                <span>{pools[0].members} friends joined</span>
              </div>
              <Link to="/pools" className="button button--ink pool-cta">Start a pool <ArrowUpRight size={14} /></Link>
            </div>
          </aside>
        </section>

        <section className="market-section" aria-labelledby="all-markets-heading">
          <div className="section-heading">
            <div>
              <div className="section-kicker"><Flame size={14} /> DISCOVER</div>
              <h2 id="all-markets-heading">
                {query ? `Results for “${query}”` : category === "Trending" ? "All markets" : `${category} markets`}
              </h2>
              <p className="category-description">
                {query
                  ? `Matching markets in ${category === "Trending" ? "every category" : category}.`
                  : categoryInfo[category].description}
              </p>
            </div>
            <div className="section-controls">
              <span className="live-index">
                {liveCount !== null ? `${liveCount} on-chain · ${liveMarkets.length} loaded` : "Testnet preview"}
              </span>
              <div className="sort-control">
                <span>Sort</span>
                <select value={sort} onChange={(event) => setSort(event.target.value as Sort)} aria-label="Sort markets">
                  <option value="volume">Volume</option>
                  <option value="closing">Closing soon</option>
                  <option value="new">Movers</option>
                </select>
              </div>
            </div>
          </div>

          <div className="filter-row">
            {categories.map((item) => (
              <Link
                key={item}
                to={categoryPath(item)}
                className={category === item ? "filter-chip filter-chip--active" : "filter-chip"}
                aria-current={category === item ? "page" : undefined}
              >
                {item}
                <span className="filter-count">{categoryCounts[item]}</span>
              </Link>
            ))}
            <span className="filter-divider" />
            <Link to="/pools" className="filter-pool"><Plus size={13} /> Create a pool</Link>
          </div>

          {filtered.length > 0 ? (
            <div className="market-grid">
              {filtered.map((market) => <MarketCard key={market.id} market={market} />)}
            </div>
          ) : (
            <div className="empty-state">
              <SearchX size={30} />
              <h3>No markets found</h3>
              <p>Try a different topic, team, or category.</p>
              <div className="empty-actions">
                <Link to="/" className="button button--dark">Clear filters</Link>
                {category !== "Trending" && <Link to="/" className="button button--ghost">Browse all markets</Link>}
              </div>
            </div>
          )}
        </section>

        <section className="lower-grid">
          <div className="activity-panel">
            <div className="section-heading section-heading--small">
              <div>
                <div className="section-kicker"><BarChart3 size={14} /> TAPE</div>
                <h2>Recent activity</h2>
              </div>
              <span className="live-index"><i /> streaming</span>
            </div>
            <div className="tape-table">
              <div className="tape-head"><span>Trader</span><span>Market</span><span>Side</span><span>Size</span><span>Time</span></div>
              {activity.map((row, index) => {
                const market = markets[index % markets.length];
                return (
                  <div className="tape-row" key={row.id}>
                    <span className="tape-user"><span className="trader-dot" /> {row.trader}</span>
                    <span className="tape-market">{market.shortTitle}</span>
                    <span className={row.side === "YES" ? "pill pill--yes" : "pill pill--no"}>{row.side}</span>
                    <span className="tape-size">{compact(row.amount)}</span>
                    <span className="tape-time">{row.at}</span>
                  </div>
                );
              })}
            </div>
          </div>

          <div className="how-panel" id="how-it-works">
            <span className="eyebrow">THE STACK</span>
            <h2>Made for outcomes that matter.</h2>
            <div className="how-list">
              <div><span>01</span><p><strong>Pick a market</strong> from sports, politics, crypto, and culture.</p></div>
              <div><span>02</span><p><strong>Take a side</strong> with USDC on Stellar. No leverage, no liquidations.</p></div>
              <div><span>03</span><p><strong>Settle on-chain</strong> when the real-world result is relayed through Axelar.</p></div>
            </div>
            <div className="how-note"><ShieldCheck size={16} /> Every market has a published resolution source.</div>
          </div>
        </section>
      </div>
    </div>
  );
}
