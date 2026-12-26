import { useState } from "react";
import { useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { ChevronDown, Menu, Search, Wallet, X } from "lucide-react";
import { categories } from "../data";
import { useWallet } from "./Wallet";
import { Logo } from "./Logo";

export function Header() {
  const [menuOpen, setMenuOpen] = useState(false);
  const [search, setSearch] = useState("");
  const navigate = useNavigate();
  const location = useLocation();
  const [params] = useSearchParams();
  const activeCategory = params.get("category") ?? "Trending";
  const { address, open, disconnect } = useWallet();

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
                className={location.pathname === "/" ? "primary-nav__item primary-nav__item--active" : "primary-nav__item"}
                onClick={() => navigate("/")}
              >
                Markets
              </button>
              <button
                className={location.pathname === "/pools" ? "primary-nav__item primary-nav__item--active" : "primary-nav__item"}
                onClick={() => navigate("/pools")}
              >
                Pools <span className="nav-badge">NEW</span>
              </button>
              <a className="primary-nav__item" href="/#how-it-works">
                How it works
              </a>
            </nav>
          </div>

          <form className="search-box" onSubmit={searchSubmit} role="search">
            <Search size={17} />
            <input
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Search markets, teams, topics…"
              aria-label="Search markets"
            />
            <span className="search-key">/</span>
          </form>

          <div className="header-actions">
            <span className="network-pill">
              <i /> Stellar testnet <ChevronDown size={13} />
            </span>
            {address ? (
              <button className="wallet-connected" onClick={disconnect} title="Disconnect demo wallet">
                <i />
                {address.slice(0, 5)}…{address.slice(-4)}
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
          <nav className="category-nav" aria-label="Market categories">
            {categories.map((category) => (
              <button
                key={category}
                className={activeCategory === category ? "category-link category-link--active" : "category-link"}
                onClick={() => navigate(category === "Trending" ? "/" : `/?category=${category}`)}
              >
                {category}
              </button>
            ))}
          </nav>
          <button className="category-more">
            More <ChevronDown size={13} />
          </button>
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
            {categories.map((category) => (
              <button
                key={category}
                onClick={() => {
                  setMenuOpen(false);
                  navigate(category === "Trending" ? "/" : `/?category=${category}`);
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
