import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import {
  ArrowRight,
  ArrowUpRight,
  Check,
  ChevronDown,
  Copy,
  Link2,
  Plus,
  Share2,
  Sparkles,
  Users,
  Wallet,
  X,
} from "lucide-react";
import { getMarket, markets, pools } from "../data";
import { useWallet } from "../components/Wallet";
import { MarketMark } from "../components/MarketMark";

export function PoolsPage() {
  const [createOpen, setCreateOpen] = useState(false);
  const [selectedMarket, setSelectedMarket] = useState(markets[0].id);
  const [poolName, setPoolName] = useState("My crew pool");
  const [fee, setFee] = useState("1");
  const [copied, setCopied] = useState<string | null>(null);
  const { address, open } = useWallet();

  const selected = getMarket(selectedMarket) ?? markets[0];
  const shareUrl = useMemo(() => {
    if (typeof window === "undefined") return "";
    return `${window.location.origin}/pools/${poolName.toLowerCase().replace(/[^a-z0-9]+/g, "-") || "pool"}`;
  }, [poolName]);

  const copyShare = async (id: string) => {
    await navigator.clipboard?.writeText(`${window.location.origin}/pools/${id}`);
    setCopied(id);
    window.setTimeout(() => setCopied(null), 1500);
  };

  return (
    <div className="pools-page">
      <section className="pools-hero">
        <div className="pools-hero__copy">
          <span className="eyebrow"><Sparkles size={13} /> CREATOR POOLS</span>
          <h1>Your group chat,<br /><em>now with a market.</em></h1>
          <p>
            Pick a live prediction market, share one link, and let friends stake USDC into a
            shared pool. Winners split the pot. The creator earns a cut.
          </p>
          <div className="pools-hero__actions">
            <button className="button button--ink" onClick={() => (address ? setCreateOpen(true) : open())}>
              <Plus size={17} /> Create a pool
            </button>
            <a href="#live-pools" className="button button--ghost">Browse pools <ArrowRight size={15} /></a>
          </div>
          <div className="pools-proof">
            <span><Users size={14} /> 45 friends already pooled</span>
            <span><Wallet size={14} /> $3,750 USDC in test pots</span>
          </div>
        </div>
        <div className="pools-hero__visual">
          <div className="pool-preview">
            <div className="pool-preview__top">
              <span className="pool-preview__icon"><Share2 size={17} /></span>
              <span className="eyebrow">SHARED POOL</span>
              <span className="pool-preview__live"><i /> OPEN</span>
            </div>
            <h3>Christmas crew — Bills vs Broncos</h3>
            <div className="pool-preview__market">
              <MarketMark mark={getMarket("nfl-buf-den-2026-12-25")!.mark} />
              <span>Bills vs Broncos<br /><small>NFL · closes tonight</small></span>
              <strong>53¢</strong>
            </div>
            <div className="pool-preview__stats">
              <div><span>Pot</span><strong>$420</strong></div>
              <div><span>Friends</span><strong>8</strong></div>
              <div><span>Creator fee</span><strong>1%</strong></div>
            </div>
            <div className="pool-preview__members">
              <div className="avatar-stack">
                {["#1d4ed8", "#0f766e", "#b45309", "#be123c", "#4338ca"].map((tone, index) => (
                  <span key={tone} style={{ background: tone }}>{["T", "A", "L", "F", "K"][index]}</span>
                ))}
              </div>
              <span>+3 friends</span>
              <button><Link2 size={14} /> Copy invite</button>
            </div>
          </div>
          <span className="float-card float-card--one"><Sparkles size={15} /> Winner takes the shared pot</span>
        </div>
      </section>

      <section className="pools-how">
        <div><span>01</span><strong>Pick a market</strong><p>Choose any live binary market from the board.</p></div>
        <div><span>02</span><strong>Set the rules</strong><p>Name the pool, choose a creator fee, and set the close time.</p></div>
        <div><span>03</span><strong>Share the link</strong><p>Friends join from WhatsApp, Telegram, or anywhere else.</p></div>
        <div><span>04</span><strong>Split the pot</strong><p>Winners are paid when the result settles on Stellar.</p></div>
      </section>

      <section className="pools-list" id="live-pools">
        <div className="section-heading">
          <div>
            <div className="section-kicker"><Sparkles size={14} /> LIVE POOLS</div>
            <h2>Pools friends are joining now</h2>
          </div>
          <span className="live-index"><i /> {pools.length} open</span>
        </div>
        <div className="pools-grid">
          {pools.map((pool) => {
            const market = getMarket(pool.marketId)!;
            return (
              <article key={pool.id} className="pool-card">
                <div className="pool-card__top">
                  <span className="pool-card__tag"><Users size={13} /> GROUP POOL</span>
                  <button className="icon-button" onClick={() => copyShare(pool.id)} aria-label="Copy pool link">
                    {copied === pool.id ? <Check size={17} /> : <Copy size={17} />}
                  </button>
                </div>
                <Link to={`/market/${market.id}`} className="pool-card__market">
                  <MarketMark mark={market.mark} />
                  <span>
                    <strong>{market.shortTitle}</strong>
                    <small>{market.eyebrow} · {market.closeLabel}</small>
                  </span>
                  <ArrowUpRight size={16} />
                </Link>
                <h3>{pool.name}</h3>
                <div className="pool-card__numbers">
                  <div><span>Pot</span><strong>${pool.pot.toLocaleString()}</strong></div>
                  <div><span>Friends</span><strong>{pool.members}</strong></div>
                  <div><span>Fee</span><strong>{(pool.feeBps / 100).toFixed(1)}%</strong></div>
                </div>
                <div className="pool-card__bottom">
                  <div className="avatar-stack">
                    {pool.avatarTones.map((tone, index) => (
                      <span key={tone} style={{ background: tone }}>{["T", "A", "L", "F"][index]}</span>
                    ))}
                  </div>
                  <span className="pool-card__creator">@{pool.creator}</span>
                  <span className="pool-card__status">{pool.closeLabel}</span>
                </div>
                <div className="pool-card__actions">
                  <button className="button button--dark" onClick={() => copyShare(pool.id)}>
                    <Link2 size={14} /> Copy invite
                  </button>
                  <Link to={`/market/${market.id}`} className="button button--ghost">Open market</Link>
                </div>
              </article>
            );
          })}
          <button className="pool-card pool-card--create" onClick={() => (address ? setCreateOpen(true) : open())}>
            <span className="create-orb"><Plus size={25} /></span>
            <strong>Start a new pool</strong>
            <span>Pick a market and invite your people.</span>
          </button>
        </div>
      </section>

      <section className="pools-settlement">
        <div className="pools-settlement__copy">
          <span className="eyebrow">NO ORDER BOOK REQUIRED</span>
          <h2>Built for the way friends actually bet.</h2>
          <p>
            A pool is a single shared pot, not a market maker. Nobody needs to provide liquidity,
            and nobody gets liquidated. The result comes from the real market, not from a price feed.
          </p>
          <Link to="/market/nfl-buf-den-2026-12-25" className="text-link">See an open market <ArrowRight size={14} /></Link>
        </div>
        <div className="pools-settlement__steps">
          <div><span>01</span><strong>Creator opens the pool</strong><p>One wallet, one link, one cut.</p></div>
          <div><span>02</span><strong>Friends stake USDC</strong><p>Every stake is visible in the shared pot.</p></div>
          <div><span>03</span><strong>Result arrives via Axelar</strong><p>Winners split the pot automatically.</p></div>
        </div>
      </section>

      {createOpen && (
        <div className="modal-backdrop" onMouseDown={() => setCreateOpen(false)}>
          <section className="create-modal" role="dialog" aria-modal="true" aria-labelledby="create-pool-title" onMouseDown={(event) => event.stopPropagation()}>
            <button className="icon-button modal-close" onClick={() => setCreateOpen(false)} aria-label="Close">
              <X size={19} />
            </button>
            <span className="eyebrow">NEW GROUP POOL</span>
            <h2 id="create-pool-title">Give your group a market.</h2>
            <p className="modal-copy">Set it up now. Share the link after the wallet flow is connected.</p>

            <label className="field-label">Market</label>
            <div className="select-wrap">
              <select value={selectedMarket} onChange={(event) => setSelectedMarket(event.target.value)}>
                {markets.slice(0, 8).map((market) => (
                  <option key={market.id} value={market.id}>{market.shortTitle}</option>
                ))}
              </select>
              <ChevronDown size={15} />
            </div>

            <div className="selected-market">
              <MarketMark mark={selected.mark} size="sm" />
              <span>{selected.eyebrow} · {selected.closeLabel}</span>
              <strong>{selected.yes}% / {selected.no}%</strong>
            </div>

            <label className="field-label" htmlFor="pool-name">Pool name</label>
            <input id="pool-name" className="text-field" value={poolName} onChange={(event) => setPoolName(event.target.value)} />

            <div className="field-row">
              <div>
                <label className="field-label" htmlFor="pool-fee">Creator fee</label>
                <div className="fee-field">
                  <input id="pool-fee" value={fee} onChange={(event) => setFee(event.target.value.replace(/[^0-9.]/g, ""))} />
                  <span>%</span>
                </div>
              </div>
              <div>
                <label className="field-label">Settlement</label>
                <div className="settlement-mini"><ShieldCheckIcon /> Stellar · testnet</div>
              </div>
            </div>

            <div className="share-preview">
              <div>
                <span className="eyebrow">YOUR INVITE LINK</span>
                <code>{shareUrl}</code>
              </div>
              <button onClick={() => navigator.clipboard?.writeText(shareUrl)} aria-label="Copy invite link"><Copy size={15} /></button>
            </div>

            <button className="button button--ink create-submit" onClick={() => setCreateOpen(false)}>
              <Link2 size={16} /> Create pool
            </button>
            <p className="modal-footnote">Creating a pool will be a signed Stellar transaction. This preview does not submit it.</p>
          </section>
        </div>
      )}
    </div>
  );
}

function ShieldCheckIcon() {
  return <span className="shield-icon">◎</span>;
}
