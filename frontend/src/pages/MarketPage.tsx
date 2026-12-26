import { useEffect, useMemo, useState } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import {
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
import { activity, categories, getMarket, markets } from "../data";
import { apiBookToUi, fetchApiBook, fetchLiveMarket } from "../lib/api";
import { compact } from "../lib/format";
import { MarketCard } from "../components/MarketCard";
import { MarketMark } from "../components/MarketMark";
import { OrderBook } from "../components/OrderBook";
import { ProbabilityChart } from "../components/ProbabilityChart";
import { TradeTicket } from "../components/TradeTicket";
import type { Book, ChartRange, Market } from "../types";

const demoBook = (yes: number): Book => ({
  yesBids: [
    { price: yes - 1, amount: 1_240 },
    { price: yes - 2, amount: 860 },
    { price: yes - 3, amount: 520 },
    { price: yes - 4, amount: 310 },
  ],
  yesAsks: [
    { price: yes + 1, amount: 980 },
    { price: yes + 2, amount: 1_460 },
    { price: yes + 3, amount: 720 },
    { price: yes + 4, amount: 420 },
  ],
  noBids: [
    { price: 100 - yes - 1, amount: 1_120 },
    { price: 100 - yes - 2, amount: 780 },
    { price: 100 - yes - 3, amount: 460 },
  ],
  noAsks: [
    { price: 100 - yes + 1, amount: 900 },
    { price: 100 - yes + 2, amount: 1_260 },
    { price: 100 - yes + 3, amount: 610 },
  ],
  lastTrade: { price: yes, amount: 125, outcome: 0 },
});

export function MarketPage() {
  const { id = "" } = useParams();
  const [params] = useSearchParams();
  const staticMarket = getMarket(id);
  const rawOutcome = Number(params.get("outcome") ?? 0);
  const initialOutcome = rawOutcome === 1 ? 1 : 0;
  const [liveMarket, setLiveMarket] = useState<Market | null>(null);
  const [liveLoading, setLiveLoading] = useState(!staticMarket);
  const [book, setBook] = useState<Book | null>(null);
  const [selectedOutcome, setSelectedOutcome] = useState(initialOutcome);
  const [copied, setCopied] = useState(false);
  const [saved, setSaved] = useState(false);
  const [range, setRange] = useState<ChartRange>("1W");
  const market = staticMarket ?? liveMarket;

  useEffect(() => {
    if (staticMarket) {
      setLiveMarket(null);
      setLiveLoading(false);
      return;
    }
    let cancelled = false;
    setLiveLoading(true);
    fetchLiveMarket(id)
      .then((loaded) => {
        if (!cancelled) setLiveMarket(loaded);
      })
      .catch(() => {
        if (!cancelled) setLiveMarket(null);
      })
      .finally(() => {
        if (!cancelled) setLiveLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [id, staticMarket]);

  useEffect(() => {
    setSelectedOutcome(initialOutcome);
    setRange("1W");
  }, [id, initialOutcome]);

  useEffect(() => {
    if (!market) return;
    let cancelled = false;
    setBook(null);
    fetchApiBook(market.id)
      .then((api) => {
        if (!cancelled) setBook(apiBookToUi(api));
      })
      .catch(() => {
        if (!cancelled) setBook(demoBook(market.yes));
      });
    return () => {
      cancelled = true;
    };
  }, [market]);

  const displayBook = book ?? (market ? demoBook(market.yes) : null);
  const related = useMemo(
    () => markets.filter((item) => item.id !== market?.id && item.category === market?.category).slice(0, 3),
    [market],
  );

  if (!market) {
    return (
      <div className="not-found">
        <h1>{liveLoading ? "Loading market…" : "Market not found"}</h1>
        <p>{liveLoading ? "Reading the live CLOB market and its category." : "This market may have moved or the link is incomplete."}</p>
        {!liveLoading && <Link to="/" className="button button--dark">Back to markets</Link>}
      </div>
    );
  }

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
                  <button className="icon-button" onClick={() => setSaved((value) => !value)} aria-label="Save market">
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
                <span><Clock3 size={14} /> Closes {market.closeLabel}</span>
              </div>
            </header>

            <section className="event-scoreboard">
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
                  <span className="team-badge" style={{ background: index === 0 ? market.mark.tone : "#111827" }}>
                    {outcome.code ?? (index === 0 ? "YES" : "NO")}
                  </span>
                  <span className="team-name">{outcome.label}</span>
                  <strong>{outcome.price}%</strong>
                </button>
              ))}
              <div className="scoreboard-center">
                <span className="eyebrow">MARKET PRICE</span>
                <strong>{market.yes}%</strong>
                <span>YES · {market.closeLabel}</span>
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
                <span><Info size={13} /> Prices are indicative and update as the book changes.</span>
                <span className="chart-source"><span className="source-dot" /> Stellar CLOB</span>
              </div>
            </section>

            <section className="market-lines">
              <div className="section-heading section-heading--small">
                <div>
                  <div className="section-kicker">TRADE</div>
                  <h2>Market lines</h2>
                </div>
                <span className="muted-label">Binary outcome · USDC</span>
              </div>
              <div className="line-card">
                <div className="line-card__label">
                  <strong>Moneyline</strong>
                  <span>{compact(market.volume)} volume</span>
                </div>
                <div className="line-card__prices">
                  {market.outcomes.map((outcome) => (
                    <Link
                      key={outcome.label}
                      to={`/market/${market.id}?outcome=${outcome.tone === "yes" ? 0 : 1}`}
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
                <span className="live-index"><i /> streaming</span>
              </div>
              <div className="detail-tape">
                <div className="detail-tape__head"><span>Trader</span><span>Side</span><span>Price</span><span>Size</span><span>Time</span></div>
                {activity.map((row) => (
                  <div className="detail-tape__row" key={row.id}>
                    <span className="tape-user"><span className="trader-dot" /> {row.trader}</span>
                    <span className={row.side === "YES" ? "pill pill--yes" : "pill pill--no"}>{row.side}</span>
                    <span>{row.price}¢</span>
                    <span>${row.amount.toLocaleString()}</span>
                    <span className="tape-time">{row.at} ago</span>
                  </div>
                ))}
              </div>
            </section>

            {related.length > 0 && (
              <section className="related-markets">
                <div className="section-heading section-heading--small">
                  <div>
                    <div className="section-kicker">MORE TO TRADE</div>
                    <h2>Related markets</h2>
                  </div>
                </div>
                <div className="related-grid">
                  {related.map((item) => <MarketCard key={item.id} market={item} />)}
                </div>
              </section>
            )}
          </main>

          <div className="market-trade-column">
            <TradeTicket key={`${market.id}-${selectedOutcome}`} market={market} initialOutcome={selectedOutcome} />
            {displayBook && <OrderBook book={displayBook} />}
            <div className="settlement-card">
              <div className="settlement-card__icon"><ShieldCheck size={19} /></div>
              <div>
                <strong>Settled on Stellar</strong>
                <p>USDC stays on Stellar. Results are relayed via Axelar GMP.</p>
                <a href="https://stellar.org" target="_blank" rel="noreferrer">How settlement works <ArrowUpRight size={12} /></a>
              </div>
            </div>
          </div>
        </div>
      </div>

      <div className="mobile-trade-bar">
        <div>
          <span>Yes</span>
          <strong>{market.yes}¢</strong>
        </div>
        <div>
          <span>No</span>
          <strong>{market.no}¢</strong>
        </div>
        <a href="#trade" className="button button--dark">Trade</a>
      </div>
    </div>
  );
}
