import { useEffect, useRef, useState } from "react";
import { useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { ChevronDown, Menu, Plus, Search, Wallet, X } from "lucide-react";
import { categories } from "../data";
import { useWallet } from "./Wallet";
import { Logo } from "./Logo";

export function Header() {
  const [menuOpen, setMenuOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const searchRef = useRef<HTMLInputElement>(null);
  const activeCategoryRef = useRef<HTMLButtonElement>(null);
  const categoryNavRef = useRef<HTMLElement>(null);
  const navigate = useNavigate();
  const location = useLocation();
  const [params] = useSearchParams();
  const rawQuery = params.get("q") ?? "";
  const rawCategory = params.get("category");
  const [search, setSearch] = useState(rawQuery);
  const activeCategory =
    location.pathname === "/" && categories.includes(rawCategory as (typeof categories)[number])
      ? (rawCategory as (typeof categories)[number])
      : null;
  const { address, balance, network, open, disconnect } = useWallet();
  const networkLabel = network.toUpperCase() === "TESTNET" ? "Stellar testnet" : network;

  const categoryPath = (category: string) => {
    const next = new URLSearchParams();
    if (category !== "Trending") next.set("category", category);
    if (rawQuery) next.set("q", rawQuery);
    const query = next.toString();
    return query ? `/?${query}` : "/";
  };

  useEffect(() => {
    setSearch(rawQuery);
  }, [rawQuery]);

  useEffect(() => {
    const active = activeCategoryRef.current;
    const nav = categoryNavRef.current;
    if (!active || !nav) return;
    const activeRect = active.getBoundingClientRect();
    const navRect = nav.getBoundingClientRect();
    nav.scrollLeft += activeRect.left - navRect.left - nav.clientWidth / 2 + activeRect.width / 2;
  }, [activeCategory]);

  useEffect(() => {
    const focusSearch = (event: KeyboardEvent) => {
      if (event.key !== "/" || event.metaKey || event.ctrlKey || event.altKey) return;
      const target = event.target as HTMLElement | null;
      if (target && ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName)) return;
      event.preventDefault();
      searchRef.current?.focus();
    };
    window.addEventListener("keydown", focusSearch);
    return () => window.removeEventListener("keydown", focusSearch);
  }, []);

  const searchSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    const query = search.trim();
    navigate(query ? `/?q=${encodeURIComponent(query)}` : "/");
  };

  return (
    <header className="site-header">
      <div className="header-top">
        <div className="header-inner">
          <div className="header-left">
            <button className="icon-button mobile-menu" onClick={() => setMenuOpen((openMenu) => !openMenu)} aria-label="Open menu">
              {menuOpen ? <X size={21} /> : <Menu size={21} />}
            </button>
            <Logo />
            <nav className="primary-nav" aria-label="Primary">
              <button
                className={location.pathname === "/" || location.pathname.startsWith("/market/") ? "primary-nav__item primary-nav__item--active" : "primary-nav__item"}
                onClick={() => navigate("/")}
              >
                Markets
              </button>
              <button
                className={location.pathname.startsWith("/settlements") ? "primary-nav__item primary-nav__item--active" : "primary-nav__item"}
                onClick={() => navigate("/settlements")}
              >
                Settlements
              </button>
              <button
                className={location.pathname === "/create" ? "primary-nav__item primary-nav__item--active" : "primary-nav__item"}
                onClick={() => navigate("/create")}
              >
                <Plus size={13} /> List a market
              </button>
              <a className="primary-nav__item" href="/#how-it-works">
                How it works
              </a>
            </nav>
          </div>

          <form className="search-box" onSubmit={searchSubmit} role="search">
            <Search size={17} />
            <input
              ref={searchRef}
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Search markets, teams, topics…"
              aria-label="Search markets"
            />
            <span className="search-key">/</span>
          </form>

          <div className="header-actions">
            <button className="network-pill" onClick={open} title="Wallet network">
              <i /> {networkLabel} <ChevronDown size={13} />
            </button>
            {address ? (
              <button
                className="wallet-connected"
                onClick={disconnect}
                title={balance !== null ? `${balance.toFixed(2)} USDC · disconnect` : "Disconnect wallet"}
              >
                <i />
                {address.slice(0, 5)}…{address.slice(-4)}
                {balance !== null && (
                  <span className="wallet-connected__balance">{balance.toFixed(2)}</span>
                )}
              </button>
            ) : (
              <button className="button button--dark wallet-button" onClick={open}>
                <Wallet size={16} /> Connect wallet
              </button>
            )}
          </div>
        </div>
      </div>

      <div className="header-categories">
        <div className="header-inner header-inner--categories">
          <nav ref={categoryNavRef} className="category-nav" aria-label="Market categories">
            {categories.map((category) => (
              <button
                key={category}
                ref={activeCategory === category ? activeCategoryRef : undefined}
                className={activeCategory === category ? "category-link category-link--active" : "category-link"}
                onClick={() => navigate(categoryPath(category))}
              >
                {category}
              </button>
            ))}
          </nav>
          <div className="category-more-wrap">
            <button className="category-more" onClick={() => setMoreOpen((value) => !value)} aria-expanded={moreOpen}>
              More <ChevronDown size={13} />
            </button>
            {moreOpen && (
              <div className="category-more-menu">
                <button onClick={() => { setMoreOpen(false); navigate("/create"); }}>List a market</button>
                <button onClick={() => { setMoreOpen(false); navigate("/settlements"); }}>Settlements</button>
                <a href="/#how-it-works" onClick={() => setMoreOpen(false)}>How it works</a>
                <a href="https://github.com/uuzor/star-market" target="_blank" rel="noreferrer">Build on Stellar</a>
              </div>
            )}
          </div>
        </div>
      </div>

      {menuOpen && (
        <div className="mobile-nav">
          <form className="mobile-search" onSubmit={searchSubmit}>
            <Search size={16} />
            <input
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Search markets"
              aria-label="Search markets"
            />
          </form>
          <div className="mobile-nav__links">
            <button
              className={location.pathname.startsWith("/settlements") ? "mobile-nav__active" : ""}
              onClick={() => {
                setMenuOpen(false);
                navigate("/settlements");
              }}
            >
              Settlements
            </button>
            <button
              className={location.pathname === "/create" ? "mobile-nav__active" : ""}
              onClick={() => {
                setMenuOpen(false);
                navigate("/create");
              }}
            >
              List a market
            </button>
            {categories.map((category) => (
              <button
                key={category}
                className={activeCategory === category ? "mobile-nav__active" : ""}
                onClick={() => {
                  setMenuOpen(false);
                  navigate(categoryPath(category));
                }}
              >
                {category}
              </button>
            ))}
          </div>
        </div>
      )}
    </header>
  );
}
