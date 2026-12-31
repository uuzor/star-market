import { useEffect, useRef, useState } from 'react';
import {
  ChevronDown,
  LogOut,
  Moon,
  Search,
  Sun,
  Wallet,
  X,
} from 'lucide-react';
import { CATEGORIES } from '../data/mockMarkets';
import type { Market, MarketCategory, RouteView } from '../types';
import { formatProb, formatVolume } from '../utils/format';
import { shortAddress, useStellarWallet } from '../wallet/StellarWallet';
import { MarketThumb } from './MarketThumb';

interface HeaderProps {
  activeRoute: RouteView;
  activeCategory: MarketCategory;
  markets: Market[];
  isDark: boolean;
  onToggleDark: () => void;
  onNavigate: (route: RouteView) => void;
  onCategoryChange: (cat: MarketCategory) => void;
  onSelectMarket: (marketId: string) => void;
  onSearchSubmit: (query: string) => void;
}

export function StarMarketLogo() {
  return (
    <svg
      width="24"
      height="24"
      viewBox="0 0 28 28"
      fill="none"
      aria-hidden="true"
      className="shrink-0"
    >
      <path
        d="M5 6.5L15.5 14L5 21.5V6.5Z"
        stroke="currentColor"
        strokeWidth="2.4"
        strokeLinejoin="round"
      />
      <path
        d="M12.5 6.5L23 14L12.5 21.5"
        stroke="#1652F0"
        strokeWidth="2.4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function Header({
  activeRoute,
  activeCategory,
  markets,
  isDark,
  onToggleDark,
  onNavigate,
  onCategoryChange,
  onSelectMarket,
  onSearchSubmit,
}: HeaderProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const [mobileSearchOpen, setMobileSearchOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const { address, network, open: openWallet, disconnect } = useStellarWallet();

  const searchWrapRef = useRef<HTMLDivElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const profileRef = useRef<HTMLDivElement | null>(null);

  const searchTerm = searchQuery.trim().toLowerCase().replace(/^0x/, '');
  const filteredMatches = searchTerm
    ? markets
        .filter(
          (m) =>
            m.title.toLowerCase().includes(searchTerm) ||
            m.category.toLowerCase().includes(searchTerm) ||
            m.id.toLowerCase().includes(searchTerm) ||
            (m.conditionId ?? '').toLowerCase().replace(/^0x/, '').includes(searchTerm) ||
            m.tags.some((t) => t.toLowerCase().includes(searchTerm)),
        )
        .slice(0, 6)
    : markets.slice(0, 5);

  useEffect(() => {
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === '/' && document.activeElement?.tagName !== 'INPUT' && document.activeElement?.tagName !== 'TEXTAREA') {
        e.preventDefault();
        searchInputRef.current?.focus();
        setSearchOpen(true);
      } else if (e.key === 'Escape') {
        setSearchOpen(false);
        setMobileSearchOpen(false);
        setProfileOpen(false);
      }
    };
    const handleClickOutside = (e: MouseEvent) => {
      if (searchWrapRef.current && !searchWrapRef.current.contains(e.target as Node)) {
        setSearchOpen(false);
      }
      if (profileRef.current && !profileRef.current.contains(e.target as Node)) {
        setProfileOpen(false);
      }
    };
    window.addEventListener('keydown', handleKey);
    document.addEventListener('mousedown', handleClickOutside);
    return () => {
      window.removeEventListener('keydown', handleKey);
      document.removeEventListener('mousedown', handleClickOutside);
    };
  }, []);

  const navItems: { route: RouteView; label: string }[] = [
    { route: 'markets', label: 'Markets' },
    { route: 'activity', label: 'Activity' },
    { route: 'create', label: 'Create' },
    { route: 'rewards', label: 'Rewards' },
  ];

  const handleResultSelect = (marketId: string) => {
    onSelectMarket(marketId);
    setSearchOpen(false);
    setMobileSearchOpen(false);
    setSearchQuery('');
  };

  return (
    <>
      <header className="sticky top-0 z-40 bg-white/95 dark:bg-[#1D2B3A]/95 backdrop-blur-md border-b border-[#E5E7EB] dark:border-[#2C3E50]">
        {/* Top Row — Desktop 64px / Mobile 52px */}
        <div className="max-w-[1440px] mx-auto px-4 lg:px-6 h-[52px] lg:h-[64px] flex items-center justify-between gap-4 lg:gap-6">
          {/* Left: Logo */}
          <button
            type="button"
            onClick={() => {
              onNavigate('markets');
              onCategoryChange('Trending');
            }}
            className="flex items-center gap-2 text-[#15181C] dark:text-white whitespace-nowrap shrink-0 cursor-pointer"
          >
            <StarMarketLogo />
            <span className="text-[19px] font-bold tracking-tight">starmarket</span>
          </button>

          {/* Center: Desktop Search Bar */}
          <div ref={searchWrapRef} className="hidden lg:block relative flex-1 max-w-[480px]">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                onSearchSubmit(searchQuery);
                setSearchOpen(false);
              }}
              className="relative"
            >
              <Search className="w-4 h-4 text-[#6B7280] dark:text-[#94A3B8] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                ref={searchInputRef}
                type="text"
                value={searchQuery}
                onFocus={() => setSearchOpen(true)}
                onChange={(e) => {
                  setSearchQuery(e.target.value);
                  setSearchOpen(true);
                }}
                placeholder="Search starmarket"
                className="w-full h-10 pl-10 pr-9 rounded-lg bg-[#F4F5F7] dark:bg-[#152230] text-sm text-[#15181C] dark:text-white placeholder:text-[#6B7280] dark:placeholder:text-[#94A3B8] border border-transparent focus:border-[#1652F0] focus:bg-white dark:focus:bg-[#152230] outline-none transition-colors"
              />
              {searchQuery ? (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  aria-label="Clear search"
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-[#6B7280] hover:text-[#15181C] dark:hover:text-white cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              ) : (
                <span className="absolute right-3 top-1/2 -translate-y-1/2 text-[11px] font-mono-tabular text-[#6B7280] dark:text-[#94A3B8] border border-[#D1D5DB] dark:border-[#33465D] rounded px-1.5 py-0.5 leading-none pointer-events-none">
                  /
                </span>
              )}
            </form>

            {/* Live Search Dropdown */}
            {searchOpen && (
              <div className="absolute left-0 right-0 top-[calc(100%+6px)] rounded-xl border border-[#E5E7EB] dark:border-[#2F4156] bg-white dark:bg-[#1E2E3F] shadow-xl overflow-hidden z-50">
                <div className="px-3.5 py-2 text-[11px] font-semibold text-[#6B7280] dark:text-[#94A3B8] border-b border-[#F0F1F3] dark:border-[#2C3E50]">
                  {searchQuery.trim() ? 'Matching markets' : 'Trending markets'}
                </div>
                {filteredMatches.length === 0 ? (
                  <div className="px-4 py-6 text-center text-sm text-[#6B7280] dark:text-[#94A3B8]">
                    No markets match “{searchQuery}”.
                  </div>
                ) : (
                  <ul className="divide-y divide-[#F0F1F3] dark:divide-[#2C3E50]">
                    {filteredMatches.map((m) => (
                      <li key={m.id}>
                        <button
                          type="button"
                          onClick={() => handleResultSelect(m.id)}
                          className="w-full flex items-center gap-3 px-3.5 py-2.5 text-left hover:bg-[#F7F8FA] dark:hover:bg-[#26384B] transition-colors cursor-pointer"
                        >
                          <MarketThumb
                            imageUrl={m.imageUrl}
                            monogram={m.iconMonogram}
                            bg={m.iconBg}
                            alt={m.title}
                            size="sm"
                          />
                          <div className="min-w-0 flex-1">
                            <div className="text-[13px] font-semibold text-[#15181C] dark:text-white truncate">
                              {m.title}
                            </div>
                            <div className="text-[11px] text-[#6B7280] dark:text-[#94A3B8]">
                              {m.category} · {formatVolume(m.volumeTotal)} Vol.
                            </div>
                          </div>
                          <span className="text-[13px] font-bold tabular-nums text-[#15181C] dark:text-white shrink-0">
                            {formatProb(m.outcomes[0].probability)}
                          </span>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
          </div>

          {/* Right: Desktop Nav + Account Actions */}
          <div className="hidden lg:flex items-center gap-5 shrink-0">
            <nav className="flex items-center gap-5" aria-label="Primary navigation">
              {navItems.map((item) => {
                const isActive =
                  activeRoute === item.route || (item.route === 'markets' && activeRoute === 'market');
                return (
                  <button
                    key={item.route}
                    type="button"
                    onClick={() => onNavigate(item.route)}
                    className={`text-sm font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                      isActive
                        ? 'text-[#15181C] dark:text-white font-semibold'
                        : 'text-[#6B7280] dark:text-[#94A3B8] hover:text-[#15181C] dark:hover:text-white'
                    }`}
                  >
                    {item.label}
                  </button>
                );
              })}
            </nav>

            <div className="h-5 w-px bg-[#E5E7EB] dark:bg-[#2F4156]" aria-hidden="true" />

            <button
              type="button"
              onClick={onToggleDark}
              aria-label={isDark ? 'Switch to light mode' : 'Switch to dark mode'}
              className="p-2 rounded-lg text-[#6B7280] dark:text-[#94A3B8] hover:bg-[#F4F5F7] dark:hover:bg-[#27384B] hover:text-[#15181C] dark:hover:text-white transition-colors cursor-pointer"
            >
              {isDark ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>

            <div className="flex items-center gap-2.5">
              <span className="hidden xl:inline-flex items-center gap-1.5 text-[11px] font-medium text-[#6B7280] dark:text-[#94A3B8]">
                <span className={`w-1.5 h-1.5 rounded-full ${address ? 'bg-[#0F9D58]' : 'bg-[#9CA3AF]'}`} />
                Stellar testnet
              </span>
              {address ? (
                <div ref={profileRef} className="relative">
                  <button
                    type="button"
                    onClick={() => setProfileOpen((v) => !v)}
                    aria-label="Wallet menu"
                    className="flex items-center gap-1.5 pl-1 pr-2 py-1 rounded-full hover:bg-[#F4F5F7] dark:hover:bg-[#27384B] transition-colors cursor-pointer"
                  >
                    <span className="w-7 h-7 rounded-full bg-gradient-to-br from-[#1652F0] to-[#0F9D58] text-white flex items-center justify-center">
                      <Wallet className="w-3.5 h-3.5" />
                    </span>
                    <span className="font-mono-tabular text-xs font-semibold text-[#15181C] dark:text-white">
                      {shortAddress(address)}
                    </span>
                    <ChevronDown className="w-3.5 h-3.5 text-[#6B7280] dark:text-[#94A3B8]" />
                  </button>
                  {profileOpen && (
                    <div className="absolute right-0 top-[calc(100%+6px)] w-56 rounded-xl border border-[#E5E7EB] dark:border-[#2F4156] bg-white dark:bg-[#1E2E3F] shadow-xl py-1.5 z-50">
                      <div className="px-3.5 py-2 border-b border-[#F0F1F3] dark:border-[#2C3E50]">
                        <div className="text-[11px] font-medium text-[#6B7280] dark:text-[#94A3B8]">Connected wallet</div>
                        <div className="mt-0.5 text-sm font-semibold text-[#15181C] dark:text-white">{shortAddress(address)}</div>
                        <div className="mt-1 text-[11px] text-[#6B7280] dark:text-[#94A3B8]">
                          Network · <span className="font-semibold text-[#0F9D58]">{network}</span>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          openWallet();
                          setProfileOpen(false);
                        }}
                        className="w-full flex items-center gap-2.5 px-3.5 py-2 text-sm text-[#15181C] dark:text-white hover:bg-[#F4F5F7] dark:hover:bg-[#27384B] cursor-pointer"
                      >
                        <Wallet className="w-4 h-4" />
                        Wallet & testnet funds
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          disconnect();
                          setProfileOpen(false);
                        }}
                        className="w-full flex items-center gap-2.5 px-3.5 py-2 text-sm text-[#DC3545] hover:bg-[#FCECEE] dark:hover:bg-[#DC3545]/10 cursor-pointer"
                      >
                        <LogOut className="w-4 h-4" />
                        Disconnect
                      </button>
                    </div>
                  )}
                </div>
              ) : (
                <button
                  type="button"
                  onClick={openWallet}
                  className="px-4 py-2 rounded-lg bg-[#1652F0] hover:bg-[#1040C8] text-white text-sm font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer flex items-center gap-2"
                >
                  <Wallet className="w-4 h-4" />
                  Connect wallet
                </button>
              )}
            </div>
          </div>

          {/* Mobile Right Controls */}
          <div className="flex lg:hidden items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => setMobileSearchOpen(true)}
              aria-label="Search markets"
              className="w-10 h-10 flex items-center justify-center rounded-lg text-[#4B5563] dark:text-[#CBD5E1] hover:bg-[#F4F5F7] dark:hover:bg-[#27384B]"
            >
              <Search className="w-5 h-5" />
            </button>
            <button
              type="button"
              onClick={onToggleDark}
              aria-label={isDark ? 'Switch to light mode' : 'Switch to dark mode'}
              className="w-10 h-10 flex items-center justify-center rounded-lg text-[#4B5563] dark:text-[#CBD5E1] hover:bg-[#F4F5F7] dark:hover:bg-[#27384B]"
            >
              {isDark ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>
            <button
              type="button"
              onClick={openWallet}
              className="px-3 py-1.5 rounded-lg bg-[#1652F0] text-white text-xs font-semibold whitespace-nowrap shrink-0"
            >
              {address ? shortAddress(address) : 'Connect'}
            </button>
          </div>
        </div>

        {/* Category Ribbon — Only on Markets homepage */}
        {activeRoute === 'markets' && (
          <div className="border-t border-[#F0F1F3] dark:border-[#2A3B4E]">
            <div className="max-w-[1440px] mx-auto px-4 lg:px-6 overflow-x-auto no-scrollbar">
              <div className="flex items-center gap-5 h-10">
                {CATEGORIES.map((category) => {
                  const active = activeCategory === category;
                  return (
                    <button
                      key={category}
                      type="button"
                      onClick={() => onCategoryChange(category)}
                      className={`relative h-full flex items-center text-[13px] whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                        active
                          ? 'text-[#15181C] dark:text-white font-semibold'
                          : 'text-[#6B7280] dark:text-[#94A3B8] font-medium hover:text-[#15181C] dark:hover:text-white'
                      }`}
                    >
                      {category}
                      {active && (
                        <span className="absolute bottom-0 left-0 right-0 h-[2px] bg-[#1652F0] rounded-t-full" />
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        )}
      </header>

      {/* Mobile Full-Screen Search Overlay */}
      {mobileSearchOpen && (
        <div className="fixed inset-0 z-50 bg-white dark:bg-[#1D2B3A] flex flex-col lg:hidden">
          <div className="flex items-center gap-2 px-3 h-14 border-b border-[#E5E7EB] dark:border-[#2C3E50]">
            <div className="relative flex-1">
              <Search className="w-4 h-4 text-[#6B7280] absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                autoFocus
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search markets..."
                className="w-full h-10 pl-9 pr-3 rounded-lg bg-[#F4F5F7] dark:bg-[#152230] text-sm text-[#15181C] dark:text-white outline-none"
              />
            </div>
            <button
              type="button"
              onClick={() => setMobileSearchOpen(false)}
              className="px-2.5 h-10 text-sm font-medium text-[#6B7280] dark:text-[#CBD5E1]"
            >
              Cancel
            </button>
          </div>
          <div className="flex-1 overflow-y-auto divide-y divide-[#F0F1F3] dark:divide-[#2C3E50]">
            {filteredMatches.map((m) => (
              <button
                key={m.id}
                type="button"
                onClick={() => handleResultSelect(m.id)}
                className="w-full flex items-center gap-3 px-4 py-3 text-left"
              >
                <MarketThumb
                  imageUrl={m.imageUrl}
                  monogram={m.iconMonogram}
                  bg={m.iconBg}
                  alt={m.title}
                  size="sm"
                />
                <div className="min-w-0 flex-1">
                  <div className="text-sm font-semibold text-[#15181C] dark:text-white truncate">
                    {m.title}
                  </div>
                  <div className="text-xs text-[#6B7280] dark:text-[#94A3B8]">
                    {m.category} · {formatVolume(m.volumeTotal)} Vol.
                  </div>
                </div>
                <span className="text-sm font-bold tabular-nums text-[#15181C] dark:text-white">
                  {formatProb(m.outcomes[0].probability)}
                </span>
              </button>
            ))}
          </div>
        </div>
      )}
    </>
  );
}
