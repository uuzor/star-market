import { useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import {
  AlertCircle,
  ArrowRight,
  ArrowUpRight,
  BarChart3,
  CircleDollarSign,
  Clock3,
  Flame,
  Layers3,
  Plus,
  SearchX,
  ShieldCheck,
  Sparkles,
  Users,
  Waypoints,
} from "lucide-react";
import { categories, categoryInfo } from "../data";
import { compact } from "../lib/format";
import { fetchLiveMarkets, fetchRecentTrades } from "../lib/api";
import { MarketCard } from "../components/MarketCard";
import { MarketMark } from "../components/MarketMark";
import { ProbabilityChart } from "../components/ProbabilityChart";
import { Ticker } from "../components/Ticker";
import type { Activity, Market } from "../types";

type Sort = "volume" | "closing" | "new";

function shortAddress(value: string | null | undefined): string {
  return value ? value.slice(0, 5) + "…" + value.slice(-4) : "unknown";
}

function relativeTime(value: string | null): string {
  if (!value) return "pending";
  const seconds = Math.max(0, Math.floor((Date.now() - new Date(value).getTime()) / 1000));
  if (seconds < 60) return seconds + "s";
  if (seconds < 3600) return Math.floor(seconds / 60) + "m";
  if (seconds < 86_400) return Math.floor(seconds / 3600) + "h";
  return Math.floor(seconds / 86_400) + "d";
}

export function HomePage() {
  const [params] = useSearchParams();
  const searchTerm = (params.get("q") ?? "").trim();
  const query = searchTerm.toLowerCase();
  const rawCategory = params.get("category") ?? "Trending";
  const category = categories.includes(rawCategory as (typeof categories)[number])
    ? (rawCategory as (typeof categories)[number])
    : "Trending";
  const [sort, setSort] = useState<Sort>("volume");
  const [liveMarkets, setLiveMarkets] = useState<Market[]>([]);
  const [liveCount, setLiveCount] = useState(0);
  const [activity, setActivity] = useState<Activity[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = () => {
    setLoading(true);
    setError(null);
    Promise.all([fetchLiveMarkets(100), fetchRecentTrades(12).catch(() => [] as Activity[])])
      .then(([marketPage, trades]) => {
        setLiveMarkets(marketPage.markets);
        setLiveCount(marketPage.total);
        setActivity(trades);
      })
      .catch((cause) => {
        setError(cause instanceof Error ? cause.message : "Could not load live markets");
      })
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    load();
  }, []);

  const allMarkets = liveMarkets;

  const filtered = useMemo(() => {
    const inCategory = category === "Trending"
      ? allMarkets
      : allMarkets.filter((market) => market.category === category);
    const searched = query
      ? inCategory.filter((market) =>
          [market.title, market.shortTitle, market.category, ...(market.tags ?? [])]
            .join(" ")
            .toLowerCase()
            .includes(query))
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
    const queryString = next.toString();
    return queryString ? "/?" + queryString : "/";
  };
  const categoryCounts = useMemo(
    () => Object.fromEntries(categories.map((item) => [
      item,
      item === "Trending" ? allMarkets.length : allMarkets.filter((market) => market.category === item).length,
    ])) as Record<(typeof categories)[number], number>,
    [allMarkets],
  );
  const scopedMarkets = category === "Trending"
    ? allMarkets
    : allMarkets.filter((market) => market.category === category);
  const railMarkets = query ? filtered : scopedMarkets;
  const hero = (query ? filtered[0] : scopedMarkets[0]) ?? filtered[0];
  const sideMarkets = railMarkets.filter((market) => market.id !== hero?.id).slice(0, 4);
  const marketById = useMemo(() => new Map(allMarkets.map((market) => [market.id, market])), [allMarkets]);

  return (
    <div className="home-page">
      <Ticker markets={allMarkets} />
      <div className="home-shell">
        <section className="cue-hero" aria-labelledby="cue-hero-title">
          <div className="cue-hero__copy">
            <span className="cue-pill"><Sparkles size={12} /> Live on Stellar testnet</span>
            <h1 id="cue-hero-title">Real outcomes.<br /><span>Money stays home.</span></h1>
            <p className="cue-hero__lede">
              Prediction markets backed by official USDC on Stellar. Polymarket results
              arrive through Axelar, while every dollar of collateral stays on-chain.
            </p>
            <div className="cue-hero__actions">
              <a href="#all-markets" className="button button--dark">Explore markets <ArrowRight size={15} /></a>
              <Link to="/create" className="button button--ghost">List a market <ArrowUpRight size={14} /></Link>
            </div>
            <div className="cue-hero__proof">
              <span><CircleDollarSign size={13} /> Official USDC</span>
              <span><Waypoints size={13} /> Axelar GMP</span>
              <span><ShieldCheck size={13} /> No liquidations</span>
            </div>
          </div>
          <div className="cue-hero__visual" aria-hidden="true">
            <div className="cue-orbit">
              <div className="cue-orbit__card">
                <div className="cue-orbit__top">
                  <span>Featured market</span>
                  <span className="live-label"><i /> {hero?.live ? "LIVE" : "ON-CHAIN"}</span>
                </div>
                <div className="cue-orbit__title">{hero?.shortTitle ?? "Reading live Stellar markets…"}</div>
                <div className="cue-orbit__prices">
                  <span className="yes">{hero?.outcomes[0]?.label ?? "Yes"}<b>{hero?.outcomes[0]?.price ?? "—"}¢</b></span>
                  <span className="no">{hero?.outcomes[1]?.label ?? "No"}<b>{hero?.outcomes[1]?.price ?? "—"}¢</b></span>
                </div>
                <div className="cue-orbit__meta">
                  <span>{hero?.closeLabel ?? "Settlement on Stellar"}</span>
                  <span>{hero ? `${hero.yes}% yes` : "Axelar relay"}</span>
                </div>
              </div>
              <span className="cue-orbit__chip cue-orbit__chip--axelar"><i /> Axelar GMP</span>
              <span className="cue-orbit__chip cue-orbit__chip--stellar"><i /> Stellar CLOB</span>
              <span className="cue-orbit__chip cue-orbit__chip--usdc"><i /> Official USDC</span>
            </div>
          </div>
        </section>
        {error && (
          <div className="empty-state empty-state--error">
            <AlertCircle size={30} />
            <h3>Live market data is unavailable</h3>
            <p>{error}</p>
            <button className="button button--dark" onClick={load}>Retry</button>
          </div>
        )}

        {!error && loading && (
          <div className="empty-state">
            <div className="empty-orb"><Sparkles size={22} className="spin" /></div>
            <h3>Reading Stellar markets…</h3>
            <p>Loading on-chain markets and their order books.</p>
          </div>
        )}

        {!error && !loading && allMarkets.length === 0 && (
          <div className="empty-state empty-state--hero">
            <div className="empty-orb"><Sparkles size={22} /></div>
            <h1>No markets on Stellar yet.</h1>
            <p>List a real Polymarket condition and the curator will create the Stellar CLOB market.</p>
            <Link to="/create" className="button button--ink"><Plus size={16} /> List the first market</Link>
          </div>
        )}

        {!error && !loading && allMarkets.length > 0 && (
          <>
            <section className="hero-layout" aria-labelledby="featured-heading">
              {hero ? (
                <article className="hero-market">
                  <div className="hero-market__main">
                    <div className="hero-kicker">
                      {hero.live && <span className="live-label"><i /> LIVE</span>}
                      <span>{hero.eyebrow}</span>
                      <span className="hero-kicker__dot">·</span>
                      <span>{hero.closeLabel}</span>
                    </div>
                    <h2 id="featured-heading">{hero.title}</h2>
                    <p className="hero-description">{hero.description}</p>
                    <div className="hero-actions">
                      {hero.outcomes.map((outcome, index) => (
                        <Link key={outcome.label} to={"/market/" + hero.id + "?outcome=" + index} className={"hero-outcome hero-outcome--" + outcome.tone}>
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
                  <div className="hero-market__stamp"><span>Market by</span><strong>star<span>market</span></strong></div>
                </article>
              ) : (
                <article className="hero-market hero-market--empty">
                  <div className="hero-market__main">
                    <span className="eyebrow">NO MATCHES</span>
                    <h2>Nothing matches that search.</h2>
                    <p className="hero-description">Try a different topic, team, or category.</p>
                    <Link to="/" className="button button--dark">Clear filters</Link>
                  </div>
                </article>
              )}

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
                        <Link key={market.id} to={"/market/" + market.id} className="signal-row">
                          <MarketMark mark={market.mark} size="sm" />
                          <span><strong>{market.shortTitle}</strong><small>{market.category} · {market.closeLabel}</small></span>
                          <b>{market.yes}%</b>
                        </Link>
                      ))}
                    </div>
                    <Link to="/" className="text-link">Browse all markets <ArrowRight size={14} /></Link>
                  </div>
                ) : query ? (
                  <div className="rail-card rail-card--signal">
                    <div className="rail-heading"><span className="eyebrow">SEARCH</span><span className="rail-count">{filtered.length} matches</span></div>
                    <h2>“{searchTerm.toUpperCase()}”</h2>
                    <p className="rail-copy">{category === "Trending" ? "Matching markets across every category." : "Matching markets in " + category + "."}</p>
                    <Link to="/" className="text-link">Clear search <ArrowRight size={14} /></Link>
                  </div>
                ) : (
                  <div className="rail-card rail-card--signal">
                    <div className="rail-heading"><span className="eyebrow">CATEGORY</span><span className="rail-count">{categoryCounts[category]} markets</span></div>
                    <h2>{category === "Trending" ? "Across every category" : category}</h2>
                    <p className="rail-copy">{categoryInfo[category].description}</p>
                    <Link to="/" className="text-link">Browse all markets <ArrowRight size={14} /></Link>
                  </div>
                )}

                <div className="rail-card rail-card--pool">
                  <div className="pool-orb"><Sparkles size={21} /></div>
                  <span className="eyebrow">LIST A MARKET</span>
                  <h2>Bring a real Polymarket condition to Stellar.</h2>
                  <p>The curator verifies the direct CTF condition and creates the on-chain market.</p>
                  <Link to="/create" className="button button--ink pool-cta">List a market <ArrowUpRight size={14} /></Link>
                </div>
              </aside>
            </section>

            <section className="market-section" id="all-markets" aria-labelledby="all-markets-heading">
              <div className="section-heading">
                <div>
                  <div className="section-kicker"><Flame size={14} /> DISCOVER</div>
                  <h2 id="all-markets-heading">{query ? "Results for “" + query + "”" : category === "Trending" ? "All markets" : category + " markets"}</h2>
                  <p className="category-description">{query ? "Matching markets in " + (category === "Trending" ? "every category" : category) + "." : categoryInfo[category].description}</p>
                </div>
                <div className="section-controls">
                  <span className="live-index">{liveCount} on-chain · {liveMarkets.length} loaded</span>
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
                  <Link key={item} to={categoryPath(item)} className={category === item ? "filter-chip filter-chip--active" : "filter-chip"}>
                    {item}<span className="filter-count">{categoryCounts[item]}</span>
                  </Link>
                ))}
                <span className="filter-divider" />
                <Link to="/create" className="filter-pool"><Plus size={13} /> List a market</Link>
              </div>
              {filtered.length > 0 ? (
                <div className="market-grid">{filtered.map((market) => <MarketCard key={market.id} market={market} />)}</div>
              ) : (
                <div className="empty-state">
                  <SearchX size={30} />
                  <h3>No markets found</h3>
                  <p>Try a different topic, team, or category.</p>
                  <div className="empty-actions"><Link to="/" className="button button--dark">Clear filters</Link></div>
                </div>
              )}
            </section>

            <section className="cue-bento-section" id="how-it-works" aria-labelledby="stack-heading">
              <div className="cue-section-head">
                <div>
                  <span className="cue-pill"><Layers3 size={12} /> The stack</span>
                  <h2 id="stack-heading">One result.<br /><span>Three safe steps.</span></h2>
                </div>
                <p>
                  The market lives on Stellar. The result comes from Polygon. Axelar carries only
                  the message, so collateral never crosses a bridge.
                </p>
              </div>
              <div className="cue-bento">
                <article className="cue-bento__card cue-bento__card--3 cue-bento__card--dark">
                  <div className="cue-bento__head"><span className="cue-index">01 / RESULT</span><span className="cue-tag">Axelar GMP</span></div>
                  <h3>Polymarket result → Axelar → Stellar.</h3>
                  <p>Anyone can trigger the Polygon relay after resolution. The Stellar CLOB checks the trusted sender before it pays winners.</p>
                  <div className="cue-bento__visual relay-flow">
                    <div className="relay-node"><span>POLYGON</span><strong>CTF result</strong></div>
                    <ArrowRight className="relay-arrow" size={15} />
                    <div className="relay-node relay-node--dark"><span>AXELAR</span><strong>GMP message</strong></div>
                    <ArrowRight className="relay-arrow" size={15} />
                    <div className="relay-node"><span>STELLAR</span><strong>CLOB payout</strong></div>
                  </div>
                </article>
                <article className="cue-bento__card cue-bento__card--2 cue-bento__card--soft">
                  <div className="cue-bento__head"><span className="cue-index">02 / COLLATERAL</span><span className="cue-tag">7 decimals</span></div>
                  <h3>Official USDC, already home.</h3>
                  <p>Stellar USDC is the collateral. Users only add a trustline; the CLOB escrows and redeems it.</p>
                  <div className="cue-coin">
                    <div className="cue-coin__ring">USDC</div>
                    <div><strong>Circle testnet USDC</strong><span>CBIELTK6…DAMA</span></div>
                  </div>
                </article>
                <article className="cue-bento__card cue-bento__card--2 cue-bento__card--dark">
                  <div className="cue-bento__head"><span className="cue-index">03 / POLICY</span><span className="cue-tag">V1 only</span></div>
                  <h3>One position system. No surprises.</h3>
                  <p>The keeper accepts direct Polymarket CTF conditions with 2–32 outcomes and rejects V2. Betting closes before the result.</p>
                  <div className="cue-pair">
                    <div><span>Direct CTF · 2–32</span><b>ACCEPT</b></div>
                    <div className="muted"><span>V2 PositionManager</span><span>REJECT</span></div>
                    <div><span>Refund window</span><b>7 days</b></div>
                  </div>
                </article>
                <article className="cue-bento__card cue-bento__card--3">
                  <div className="cue-bento__head"><span className="cue-index">04 / MARKET</span><span className="cue-tag">Open order book</span></div>
                  <h3>Your price. Your size. No intermediary.</h3>
                  <p>Outcome shares trade against escrowed limit orders. Anyone can match, and an empty book stays empty instead of inventing liquidity.</p>
                  <div className="cue-bento__visual">
                    <div className="cue-avatars">
                      <span style={{ background: "#5c6dff" }}>Y</span>
                      <span style={{ background: "#109b6d" }}>N</span>
                      <span style={{ background: "#111319" }}>USDC</span>
                      <em>on-chain CLOB</em>
                    </div>
                  </div>
                </article>
              </div>
            </section>

            <section className="lower-grid">
              <div className="activity-panel">
                <div className="section-heading section-heading--small">
                  <div><div className="section-kicker"><BarChart3 size={14} /> TAPE</div><h2>Recent activity</h2></div>
                  <span className="live-index"><i /> {activity.length} on-chain</span>
                </div>
                {activity.length > 0 ? (
                  <div className="tape-table">
                    <div className="tape-head"><span>Trader</span><span>Market</span><span>Side</span><span>Size</span><span>Time</span></div>
                    {activity.map((row) => {
                      const market = marketById.get(row.marketId);
                      return (
                        <div className="tape-row" key={row.id}>
                          <span className="tape-user"><span className="trader-dot" /> {shortAddress(row.buyer)}</span>
                          <span className="tape-market">{market?.shortTitle ?? row.marketId.slice(0, 10)}</span>
                          <span className={row.side === "YES" ? "pill pill--yes" : "pill pill--no"}>{row.side}</span>
                          <span className="tape-size">{compact(row.amount)} shares</span>
                          <span className="tape-time">{relativeTime(row.at)}</span>
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <p className="empty-inline"><AlertCircle size={14} /> No on-chain trades yet. The tape fills when orders match.</p>
                )}
              </div>
              <div className="how-panel">
                <span className="eyebrow">RISK CONTROLS</span>
                <h2>Boring where it counts.</h2>
                <div className="how-list">
                  <div><span>01</span><p><strong>No leverage</strong> and no liquidations. A position can lose its stake, not more.</p></div>
                  <div><span>02</span><p><strong>Close betting early</strong> so late information cannot drain early participants.</p></div>
                  <div><span>03</span><p><strong>Refund path</strong> if no result arrives before the published window.</p></div>
                </div>
                <div className="how-note"><ShieldCheck size={16} /> Every market has a published resolution source.</div>
              </div>
            </section>
          </>
        )}
      </div>
    </div>
  );
}
