import { useCallback, useEffect, useMemo, useState } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import {
  AlertCircle,
  ArrowLeft,
  ArrowUpRight,
  BarChart3,
  Bookmark,
  Check,
  ChevronRight,
  Clock3,
  ExternalLink,
  Info,
  Radio,
  Share2,
  ShieldCheck,
  Users,
} from "lucide-react";
import { categories } from "../data";
import {
  apiBookToUi,
  fetchApiBook,
  fetchLiveMarket,
  fetchLiveMarkets,
  fetchMarketActivity,
} from "../lib/api";
import { compact } from "../lib/format";
import { MarketCard } from "../components/MarketCard";
import { MarketMark } from "../components/MarketMark";
import { OrderBook } from "../components/OrderBook";
import { ProbabilityChart } from "../components/ProbabilityChart";
import { TradeTicket } from "../components/TradeTicket";
import type { Activity, Book, ChartRange, Market } from "../types";

const EMPTY_BOOK: Book = {
  outcomes: [],
  yesBids: [],
  yesAsks: [],
  noBids: [],
  noAsks: [],
};

function shortAddress(value: string | null | undefined): string {
  return value ? `${value.slice(0, 5)}…${value.slice(-4)}` : "unknown";
}

function relativeTime(value: string | null): string {
  if (!value) return "pending";
  const seconds = Math.max(0, Math.floor((Date.now() - new Date(value).getTime()) / 1000));
  if (seconds < 60) return `${seconds}s`;
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m`;
  if (seconds < 86_400) return `${Math.floor(seconds / 3600)}h`;
  return `${Math.floor(seconds / 86_400)}d`;
}

export function MarketPage() {
  const { id = "" } = useParams();
  const [params] = useSearchParams();
  const rawOutcome = Number(params.get("outcome") ?? 0);
  const initialOutcome = Number.isInteger(rawOutcome) && rawOutcome >= 0 ? rawOutcome : 0;
  const [market, setMarket] = useState<Market | null>(null);
  const [book, setBook] = useState<Book>(EMPTY_BOOK);
  const [activity, setActivity] = useState<Activity[]>([]);
  const [related, setRelated] = useState<Market[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selectedOutcome, setSelectedOutcome] = useState(initialOutcome);
  const [copied, setCopied] = useState(false);
  const [saved, setSaved] = useState(false);
  const [range, setRange] = useState<ChartRange>("1W");
  const savedKey = `star-market.saved.${id}`;

  const loadMarket = useCallback(async () => {
    setError(null);
    const [nextMarket, nextBook, nextActivity] = await Promise.all([
      fetchLiveMarket(id),
      fetchApiBook(id).then(apiBookToUi).catch(() => EMPTY_BOOK),
      fetchMarketActivity(id, 50).catch(() => []),
    ]);
    setMarket(nextMarket);
    setBook(nextBook);
    setActivity(nextActivity);
  }, [id]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setMarket(null);
    loadMarket()
      .catch((cause) => {
        if (!cancelled) setError(cause instanceof Error ? cause.message : "Could not load this market");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [loadMarket]);

  useEffect(() => {
    let cancelled = false;
    fetchLiveMarkets(50)
      .then(({ markets }) => {
        if (!cancelled && market) {
          setRelated(markets.filter((item) => item.id !== market.id && item.category === market.category).slice(0, 3));
        }
      })
      .catch(() => {
        if (!cancelled) setRelated([]);
      });
    return () => {
      cancelled = true;
    };
  }, [market]);

  useEffect(() => {
    setSelectedOutcome(initialOutcome);
    setRange("1W");
  }, [id, initialOutcome]);

  useEffect(() => {
    if (market && selectedOutcome >= market.outcomes.length) setSelectedOutcome(0);
  }, [market, selectedOutcome]);

  useEffect(() => {
    try {
      setSaved(window.localStorage.getItem(savedKey) === "1");
    } catch {
      setSaved(false);
    }
  }, [savedKey]);

  const toggleSaved = () => {
    const next = !saved;
    setSaved(next);
    try {
      if (next) window.localStorage.setItem(savedKey, "1");
      else window.localStorage.removeItem(savedKey);
    } catch {
      // Bookmarking is a convenience; the toggle still works in memory.
    }
  };

  const refresh = async () => {
    await loadMarket();
  };

  const relatedMemo = useMemo(() => related, [related]);

  if (!market) {
    return (
      <div className="not-found">
        <h1>{loading ? "Loading market…" : "Market not found"}</h1>
        <p>{loading ? "Reading the live Stellar CLOB market." : error ?? "This market is not indexed on this deployment."}</p>
        {!loading && <Link to="/" className="button button--dark">Back to markets</Link>}
      </div>
    );
  }

  const closeExact = new Date(market.closesAt).toLocaleString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });

  const share = async () => {
    await navigator.clipboard?.writeText(window.location.href);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1500);
  };

  return (
    <div className="market-page">
      <div className="market-shell">
        <div className="market-breadcrumb">
          <Link to="/"><ArrowLeft size={14} /> Markets</Link>
          <ChevronRight size={13} />
          <Link to={`/?category=${market.category}`}>{market.category}</Link>
          <ChevronRight size={13} />
          <span>{market.eyebrow}</span>
        </div>

        <div className="market-layout">
          <aside className="market-sidebar">
            <div className="sidebar-block">
              <span className="eyebrow">EXPLORE</span>
              <Link to="/" className="sidebar-link">All markets <ChevronRight size={14} /></Link>
              {categories.slice(1).map((item) => (
                <Link
                  key={item}
                  to={`/?category=${item}`}
                  className={item === market.category ? "sidebar-link sidebar-link--active" : "sidebar-link"}
                >
                  {item}<ChevronRight size={14} />
                </Link>
              ))}
            </div>
            <div className="sidebar-block sidebar-note">
              <ShieldCheck size={17} />
              <strong>Resolution first</strong>
              <p>Every market publishes its source before trading opens.</p>
              <a href="#rules">Read rules <ArrowUpRight size={12} /></a>
            </div>
          </aside>

          <main className="market-main">
            <header className="market-header">
              <div className="market-header__top">
                <span className="market-category"><MarketMark mark={market.mark} /> {market.eyebrow}</span>
                <div className="market-header__actions">
                  <button className="icon-button" onClick={toggleSaved} aria-label="Save market">
                    <Bookmark size={18} fill={saved ? "currentColor" : "none"} />
                  </button>
                  <button className="icon-button" onClick={share} aria-label="Copy market link">
                    {copied ? <Check size={18} /> : <Share2 size={18} />}
                  </button>
                </div>
              </div>
              <h1>{market.title}</h1>
              <div className="market-header__meta">
                {market.live && <span className="live-label"><Radio size={11} /> LIVE</span>}
                <span><BarChart3 size={14} /> {compact(market.volume)} volume</span>
                <span><Users size={14} /> {market.traders.toLocaleString()} traders</span>
                <span><Clock3 size={14} /> Closes {closeExact}</span>
              </div>
            </header>

            <section className={`event-scoreboard${market.outcomeCount > 2 ? " event-scoreboard--multi" : ""}`}>
              {market.outcomes.map((outcome, index) => (
                <button
                  key={outcome.label}
                  className={`scoreboard-team ${index === selectedOutcome ? "scoreboard-team--selected" : ""}`}
                  onClick={() => {
                    setSelectedOutcome(index);
                    const url = new URL(window.location.href);
                    url.searchParams.set("outcome", String(index));
                    window.history.replaceState({}, "", url);
                  }}
                >
                  <span className="team-badge" style={{ background: index === 0 ? market.mark.tone : index === 1 ? "#111827" : "#475569" }}>
                    {outcome.code ?? (index === 0 ? "YES" : index === 1 ? "NO" : `#${index + 1}`)}
                  </span>
                  <span className="team-name">{outcome.label}</span>
                  <strong>{outcome.price}%</strong>
                </button>
              ))}
              <div className="scoreboard-center">
                <span className="eyebrow">MARKET PRICE</span>
                <strong>{market.yes}%</strong>
                <span>YES · closes {closeExact}</span>
              </div>
            </section>

            <section className="chart-card">
              <div className="chart-card__head">
                <div>
                  <span className="eyebrow">PROBABILITY</span>
                  <h2>Price history</h2>
                </div>
                <div className="chart-range">
                  {(["1H", "6H", "1D", "1W", "1M", "ALL"] as ChartRange[]).map((item) => (
                    <button
                      key={item}
                      className={range === item ? "chart-range__item chart-range__item--active" : "chart-range__item"}
                      onClick={() => setRange(item)}
                    >
                      {item}
                    </button>
                  ))}
                </div>
              </div>
              <ProbabilityChart market={market} range={range} />
              <div className="chart-card__foot">
                <span><Info size={13} /> Prices update after each matched on-chain trade.</span>
                <span className="chart-source"><span className="source-dot" /> Stellar CLOB</span>
              </div>
            </section>

            <section className="market-lines">
              <div className="section-heading section-heading--small">
                <div>
                  <div className="section-kicker">TRADE</div>
                  <h2>Market lines</h2>
                </div>
                <span className="muted-label">{market.outcomeCount} outcomes · USDC</span>
              </div>
              <div className="line-card">
                <div className="line-card__label">
                  <strong>Moneyline</strong>
                  <span>{compact(market.volume)} volume</span>
                </div>
                <div className="line-card__prices">
                  {market.outcomes.map((outcome, index) => (
                    <Link
                      key={`${outcome.label}-${index}`}
                      to={`/market/${market.id}?outcome=${index}`}
                      className={`line-price line-price--${outcome.tone}`}
                    >
                      <span>{outcome.label}</span>
                      <strong>{outcome.price}¢</strong>
                    </Link>
                  ))}
                </div>
              </div>
            </section>

            <section className="market-about" id="rules">
              <div className="section-heading section-heading--small">
                <div>
                  <div className="section-kicker">RESOLUTION</div>
                  <h2>Rules & context</h2>
                </div>
                <a href={market.sourceUrl ?? "https://polymarket.com"} target="_blank" rel="noreferrer" className="text-link">
                  Source <ExternalLink size={13} />
                </a>
              </div>
              <div className="rules-grid">
                <article className="rules-card">
                  <span className="rules-number">01</span>
                  <h3>How this resolves</h3>
                  <p>{market.resolution}</p>
                </article>
                <article className="rules-card">
                  <span className="rules-number">02</span>
                  <h3>Settlement path</h3>
                  <p>
                    The result is read from the Polygon market and relayed to Stellar through Axelar.
                    Winning shares redeem for 1 USDC each.
                  </p>
                </article>
              </div>
            </section>

            <section className="market-activity">
              <div className="section-heading section-heading--small">
                <div>
                  <div className="section-kicker">ACTIVITY</div>
                  <h2>Recent trades</h2>
                </div>
                <span className="live-index"><i /> {activity.length} on-chain</span>
              </div>
              {activity.length > 0 ? (
                <div className="detail-tape">
                  <div className="detail-tape__head"><span>Trader</span><span>Side</span><span>Price</span><span>Size</span><span>Time</span></div>
                  {activity.map((row) => (
                    <div className="detail-tape__row" key={row.id}>
                      <span className="tape-user"><span className="trader-dot" /> {shortAddress(row.buyer)}</span>
                      <span className={row.side === "YES" ? "pill pill--yes" : row.side === "NO" ? "pill pill--no" : "pill pill--neutral"}>{row.side}</span>
                      <span>{row.price.toFixed(0)}¢</span>
                      <span>{row.amount.toFixed(2)} shares</span>
                      <span className="tape-time">{row.at ? `${relativeTime(row.at)} ago` : "pending"}</span>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="empty-inline"><AlertCircle size={14} /> No matched trades yet. Place a limit order or mint a complete set to open the book.</p>
              )}
            </section>

            {relatedMemo.length > 0 && (
              <section className="related-markets">
                <div className="section-heading section-heading--small">
                  <div>
                    <div className="section-kicker">MORE TO TRADE</div>
                    <h2>Related markets</h2>
                  </div>
                </div>
                <div className="related-grid">
                  {relatedMemo.map((item) => <MarketCard key={item.id} market={item} />)}
                </div>
              </section>
            )}
          </main>

          <div className="market-trade-column">
            <TradeTicket
              key={`${market.id}-${selectedOutcome}`}
              market={market}
              initialOutcome={selectedOutcome}
              book={book}
              onExecuted={refresh}
            />
            <OrderBook book={book} outcomes={market.outcomes.map((outcome) => outcome.label)} />
            <div className="settlement-card">
              <div className="settlement-card__icon"><ShieldCheck size={19} /></div>
              <div>
                <strong>Settled on Stellar</strong>
                <p>USDC stays on Stellar. Results are relayed via Axelar GMP.</p>
                <a href="https://github.com/uuzor/star-market/blob/main/docs/relay.md" target="_blank" rel="noreferrer">How settlement works <ArrowUpRight size={12} /></a>
              </div>
            </div>
          </div>
        </div>
      </div>

      <div className="mobile-trade-bar">
        {market.outcomes.slice(0, 2).map((outcome) => (
          <div key={outcome.label}>
            <span>{outcome.label}</span>
            <strong>{outcome.price}¢</strong>
          </div>
        ))}
        {market.outcomeCount > 2 && (
          <div>
            <span>+{market.outcomeCount - 2}</span>
            <strong>more</strong>
          </div>
        )}
        <a href="#trade" className="button button--dark">Trade</a>
      </div>
    </div>
  );
}
