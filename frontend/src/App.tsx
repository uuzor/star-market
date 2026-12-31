import { useCallback, useEffect, useMemo, useState } from 'react';
import type {
  Market,
  MarketCategory,
  MarketOutcome,
  OpenOrder,
  Position,
  RouteView,
  TradeActivity,
} from './types';
import { formatCurrency, formatShares } from './utils/format';
import {
  activityFromApi,
  fetchActivityForMarkets,
  fetchLiveMarket,
  fetchLiveMarkets,
  orderFromApi,
  positionFromApi,
} from './lib/adapters';
import {
  apiSharesToUi,
  fetchApiBook,
  fetchMarketActivity,
  fetchMarketOrders,
  fetchMarketPosition,
  type ApiOrder,
} from './lib/api';
import {
  SIDE_BUY,
  SIDE_SELL,
  cancelOrder,
  centsToRawPrice,
  matchCompleteSetBuy,
  matchCompleteSetSell,
  matchOrders,
  orderIdFromResult,
  placeOrder,
  redeemPosition,
  refundPosition,
  sharesToStroops,
  usdcToStroops,
} from './lib/clob';
import { selectCompleteSetOrders } from './lib/orderMatching';
import { isTradingClosed } from './lib/marketStatus';
import { fetchUsdcBalance } from './lib/stellar';
import { ActivityView } from './components/ActivityView';
import { FundsModal } from './components/AccountModals';
import { Header } from './components/Header';
import { MarketDetail } from './components/MarketDetail';
import { MarketsHome } from './components/MarketsHome';
import { MobileBottomNav } from './components/MobileBottomNav';
import { PortfolioView } from './components/PortfolioView';
import { RewardsView } from './components/RewardsView';
import { CreateMarketView } from './pages/CreateMarketView';
import { SettlementsView } from './pages/SettlementsView';
import { useStellarWallet } from './wallet/StellarWallet';

const STORAGE_KEY = 'polymarket_ui_clone_state_v2';
const BOOKMARK_PATTERN = /^[A-Za-z0-9:_-]{1,128}$/;

interface PersistedState {
  bookmarks: string[];
  isDark: boolean;
}

function sanitizeBookmarks(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter(
    (item): item is string => typeof item === 'string' && BOOKMARK_PATTERN.test(item),
  );
}

function loadPersisted(): PersistedState | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return null;
    const record = parsed as { bookmarks?: unknown; isDark?: unknown };
    return { bookmarks: sanitizeBookmarks(record.bookmarks), isDark: record.isDark === true };
  } catch {
    return null;
  }
}

function mergeLiveMarket(next: Market, cached?: Market): Market {
  if (!cached) return next;
  return {
    ...next,
    commentCount: Math.max(next.commentCount, cached.commentCount, cached.comments.length),
    comments: cached.comments,
    holders: next.holders.length ? next.holders : cached.holders,
  };
}

export default function App() {
  const saved = useMemo(() => loadPersisted(), []);
  const [markets, setMarkets] = useState<Market[]>([]);
  const [marketsLoading, setMarketsLoading] = useState(true);
  const [marketsError, setMarketsError] = useState<string | null>(null);
  const [route, setRoute] = useState<RouteView>('markets');
  const [activeCategory, setActiveCategory] = useState<MarketCategory>('Trending');
  const [selectedMarketId, setSelectedMarketId] = useState('');
  const [searchFilter, setSearchFilter] = useState('');
  const [positions, setPositions] = useState<Position[]>([]);
  const [openOrders, setOpenOrders] = useState<OpenOrder[]>([]);
  const [activity, setActivity] = useState<TradeActivity[]>([]);
  const [cashBalance, setCashBalance] = useState(0);
  const [bookmarks, setBookmarks] = useState<string[]>(saved?.bookmarks ?? []);
  const [isDark, setIsDark] = useState<boolean>(saved?.isDark ?? false);
  const [fundsModal, setFundsModal] = useState<'deposit' | 'withdraw' | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [balanceLoading, setBalanceLoading] = useState(false);

  const { address, open: openWallet } = useStellarWallet();
  const isSignedIn = Boolean(address);

  const showToast = (message: string) => {
    setToast(message);
    setTimeout(() => {
      setToast((current) => (current === message ? null : current));
    }, 3200);
  };

  useEffect(() => {
    document.documentElement.classList.toggle('dark', isDark);
  }, [isDark]);

  useEffect(() => {
    try {
      localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({ bookmarks: sanitizeBookmarks(bookmarks), isDark: Boolean(isDark) }),
      );
    } catch {
      // Storage is optional; the app still works without it.
    }
  }, [bookmarks, isDark]);

  const selectedMarket = useMemo(
    () =>
      selectedMarketId
        ? markets.find((market) => market.id === selectedMarketId)
        : markets[0],
    [markets, selectedMarketId],
  );

  const discoverableMarkets = useMemo(
    () => markets.filter((market) => !market.resolved && market.status !== 'closed'),
    [markets],
  );

  const refreshMarkets = useCallback(async () => {
    setMarketsError(null);
    try {
      let next = await fetchLiveMarkets();
      if (selectedMarketId) {
        const detail = await fetchLiveMarket(selectedMarketId).catch(() => null);
        if (detail) {
          next = next.map((market) =>
            market.id === detail.id ? mergeLiveMarket(detail, market) : market,
          );
        }
      }
      setMarkets((previous) => {
        const previousById = new Map(previous.map((market) => [market.id, market]));
        return next.map((market) => mergeLiveMarket(market, previousById.get(market.id)));
      });
      setActivity(await fetchActivityForMarkets(next, 50, address));
      setSelectedMarketId((current) =>
        next.some((market) => market.id === current) ? current : next[0]?.id || '',
      );
    } catch (cause) {
      setMarketsError(cause instanceof Error ? cause.message : 'Could not load markets');
    } finally {
      setMarketsLoading(false);
    }
  }, [address, selectedMarketId]);

  const refreshUserData = useCallback(async () => {
    if (!address) {
      setPositions([]);
      setOpenOrders([]);
      setCashBalance(0);
      return;
    }
    setBalanceLoading(true);
    try {
      const balance = await fetchUsdcBalance(address).catch(() => 0);
      setCashBalance(balance);
      const nextPositions: Position[] = [];
      const nextOrders: OpenOrder[] = [];
      await Promise.all(
        markets.map(async (market) => {
          const [position, orders] = await Promise.all([
            fetchMarketPosition(market.id, address).catch(() => null),
            fetchMarketOrders(market.id, { owner: address, status: 'open', limit: 200 }).catch(
              () => [] as ApiOrder[],
            ),
          ]);
          if (position) {
            nextPositions.push(...positionFromApi(position, market));
          }
          nextOrders.push(...orders.map((order) => orderFromApi(order, market)));
        }),
      );
      setPositions(nextPositions);
      setOpenOrders(nextOrders);
    } finally {
      setBalanceLoading(false);
    }
  }, [address, markets]);

  useEffect(() => {
    void refreshMarkets();
    const timer = window.setInterval(() => void refreshMarkets(), 30_000);
    return () => window.clearInterval(timer);
  }, [refreshMarkets]);

  useEffect(() => {
    void refreshUserData();
  }, [refreshUserData]);

  useEffect(() => {
    if (!address) return;
    const refresh = () => void refreshUserData();
    const timer = window.setInterval(refresh, 20_000);
    window.addEventListener('focus', refresh);
    window.addEventListener('star-market:refresh-balance', refresh);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', refresh);
      window.removeEventListener('star-market:refresh-balance', refresh);
    };
  }, [address, refreshUserData]);

  const handleOpenMarket = (marketId: string) => {
    setSelectedMarketId(marketId);
    setRoute('market');
    window.scrollTo({ top: 0, behavior: 'smooth' });
    setMarketsError(null);
    void fetchLiveMarket(marketId)
      .then((next) => {
        setMarkets((previous) =>
          previous.some((market) => market.id === next.id)
            ? previous.map((market) =>
                market.id === next.id ? mergeLiveMarket(next, market) : market,
              )
            : [next, ...previous],
        );
      })
      .catch((cause) => {
        setMarketsError(cause instanceof Error ? cause.message : 'Could not load this market');
      });
  };

  const handleNavigate = (next: RouteView) => {
    setRoute(next);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleToggleBookmark = (marketId: string) => {
    setBookmarks((previous) => {
      const exists = previous.includes(marketId);
      const next = exists
        ? previous.filter((id) => id !== marketId)
        : [...previous, marketId];
      showToast(exists ? 'Removed from bookmarks' : 'Saved to bookmarks');
      return next;
    });
  };

  const executeTrade = async (params: {
    market: Market;
    outcome: MarketOutcome;
    outcomeIndex: number;
    action: 'Buy' | 'Sell';
    side: 'Yes' | 'No';
    orderType: 'Market' | 'Limit';
    amountUsd: number;
    shares: number;
    priceCents: number;
  }): Promise<boolean> => {
    if (!address) {
      openWallet();
      return false;
    }
    if (isTradingClosed(params.market)) {
      showToast('Trading is closed for this market.');
      return false;
    }
    if (params.market.type === 'multi' && params.side === 'No') {
      showToast('Multi-outcome markets use the selected outcome, not Yes/No.');
      return false;
    }
    try {
      const rawPrice = centsToRawPrice(params.priceCents);
      if (rawPrice <= 0n || rawPrice >= 10_000_000n) {
        throw new Error('Choose a price between 1¢ and 99¢');
      }
      const amountStroops =
        params.action === 'Buy'
          ? (usdcToStroops(params.amountUsd) * 10_000_000n) / rawPrice
          : sharesToStroops(params.shares);
      if (amountStroops <= 0n) throw new Error('Amount is too small');

      const placed = await placeOrder({
        marketId: params.market.id,
        outcome: params.outcomeIndex,
        side: params.action === 'Buy' ? SIDE_BUY : SIDE_SELL,
        priceRaw: rawPrice,
        amountStroops,
        address,
      });
      const orderId = orderIdFromResult(placed.value);

      let remaining = amountStroops;
      const candidates = await fetchMarketOrders(params.market.id, {
        status: 'open',
        limit: 200,
      }).catch(() => [] as ApiOrder[]);
      const opposite = params.action === 'Buy' ? SIDE_SELL : SIDE_BUY;
      const crossing = candidates
        .filter(
          (order) =>
            order.owner !== address &&
            order.outcome === params.outcomeIndex &&
            order.side === opposite &&
            (params.action === 'Buy'
              ? centsToRawPrice(order.price / 100_000) <= rawPrice
              : centsToRawPrice(order.price / 100_000) >= rawPrice),
        )
        .sort((a, b) =>
          params.action === 'Buy'
            ? a.price - b.price
            : b.price - a.price,
        );

      for (const candidate of crossing) {
        if (remaining <= 0n) break;
        const available = BigInt(candidate.remaining);
        if (available <= 0n) continue;
        const cross = available < remaining ? available : remaining;
        try {
          await matchOrders(
            params.action === 'Buy' ? orderId : candidate.order_id,
            params.action === 'Buy' ? candidate.order_id : orderId,
            cross,
            address,
          );
          remaining -= cross;
        } catch {
          break;
        }
      }

      let completeSetFilled = 0n;
      while (remaining > 0n) {
        const completeSet = selectCompleteSetOrders({
          marketId: params.market.id,
          marketOutcomeCount: params.market.outcomes.length,
          action: params.action,
          ourOutcome: params.outcomeIndex,
          ourOrderId: orderId,
          ourPriceRaw: rawPrice,
          ourRemaining: remaining,
          orders: candidates,
          viewer: address,
        });
        if (!completeSet) break;
        try {
          if (params.action === 'Buy') {
            await matchCompleteSetBuy(
              params.market.id,
              completeSet.orderIds,
              completeSet.amountStroops,
              address,
            );
          } else {
            await matchCompleteSetSell(
              params.market.id,
              completeSet.orderIds,
              completeSet.amountStroops,
              address,
            );
          }
          remaining -= completeSet.amountStroops;
          completeSetFilled += completeSet.amountStroops;
          for (const id of completeSet.orderIds) {
            if (id === orderId) continue;
            const candidate = candidates.find((order) => order.order_id === id);
            if (candidate) {
              candidate.remaining = Math.max(
                0,
                candidate.remaining - Number(completeSet.amountStroops),
              );
            }
          }
        } catch {
          // The order stays resting if the complete-set match is no longer valid.
          break;
        }
      }

      const filled = apiSharesToUi(Number(amountStroops - remaining));
      const resting = apiSharesToUi(Number(remaining));
      const completeSetNote = completeSetFilled > 0n ? ' via complete set' : '';
      showToast(
        filled > 0
          ? `Filled ${formatShares(filled)} shares${completeSetNote}${resting > 0 ? `; ${formatShares(resting)} resting` : ''}`
          : `Order #${orderId} is resting at ${params.priceCents.toFixed(0)}¢`,
      );
      await Promise.all([refreshMarkets(), refreshUserData()]);
      return true;
    } catch (cause) {
      showToast(cause instanceof Error ? cause.message : 'Trade failed');
      return false;
    }
  };

  const executeQuickTrade = async ({
    market,
    outcome,
    side,
    amount,
  }: {
    market: Market;
    outcome: MarketOutcome;
    side: 'Yes' | 'No';
    amount: number;
  }): Promise<boolean> => {
    if (isTradingClosed(market)) {
      showToast('Trading is closed for this market.');
      return false;
    }
    try {
      const outcomeIndex =
        market.type === 'binary'
          ? side === 'Yes'
            ? 0
            : 1
          : outcome.index ?? market.outcomes.findIndex((item) => item.id === outcome.id);
      const book = await fetchApiBook(market.id);
      const outcomeBook = book.outcomes?.find((item) => item.outcome === outcomeIndex);
      const referencePrice =
        market.type === 'binary'
          ? side === 'Yes'
            ? market.outcomes[0]?.probability ?? 0
            : market.outcomes[1]?.probability ?? 100 - (market.outcomes[0]?.probability ?? 0)
          : outcome.probability;
      const priceCents = outcomeBook?.asks[0]?.price
        ? outcomeBook.asks[0].price / 100_000
        : referencePrice;
      if (!Number.isFinite(priceCents) || priceCents <= 0) {
        showToast('No resting book for this outcome yet');
        return false;
      }
      return executeTrade({
        market,
        outcome,
        outcomeIndex,
        action: 'Buy',
        side,
        orderType: 'Market',
        amountUsd: amount,
        shares: amount / (priceCents / 100),
        priceCents,
      });
    } catch (cause) {
      showToast(cause instanceof Error ? cause.message : 'Could not read the book');
      return false;
    }
  };

  const sellPosition = async (position: Position) => {
    if (!address) {
      openWallet();
      return;
    }
    try {
      const market = markets.find((item) => item.id === position.marketId);
      if (!market) throw new Error('Market is no longer indexed');
      if (isTradingClosed(market)) {
        showToast('Trading is closed for this market.');
        return;
      }
      const outcomeIndex = Number(position.outcomeId);
      const book = await fetchApiBook(market.id);
      const outcomeBook = book.outcomes?.find((item) => item.outcome === outcomeIndex);
      const priceCents = outcomeBook?.bids[0]?.price
        ? outcomeBook.bids[0].price / 100_000
        : position.currentPrice;
      if (!priceCents) throw new Error('No bid available for this position');
      await executeTrade({
        market,
        outcome: market.outcomes[outcomeIndex],
        outcomeIndex,
        action: 'Sell',
        side: position.side,
        orderType: 'Market',
        amountUsd: position.shares * (priceCents / 100),
        shares: position.shares,
        priceCents,
      });
    } catch (cause) {
      showToast(cause instanceof Error ? cause.message : 'Could not sell position');
    }
  };

  const handleCancelOrder = async (orderId: string) => {
    if (!address) {
      openWallet();
      return;
    }
    try {
      await cancelOrder(Number(orderId), address);
      showToast('Order cancelled');
      await Promise.all([refreshMarkets(), refreshUserData()]);
    } catch (cause) {
      showToast(cause instanceof Error ? cause.message : 'Could not cancel order');
    }
  };

  const handleRedeem = async (market: Market): Promise<boolean> => {
    if (!address) {
      openWallet();
      return false;
    }
    try {
      await redeemPosition(market.id, address);
      showToast('Winning position redeemed');
      await Promise.all([refreshMarkets(), refreshUserData()]);
      return true;
    } catch (cause) {
      showToast(cause instanceof Error ? cause.message : 'Could not redeem');
      return false;
    }
  };

  const handleRefund = async (market: Market): Promise<boolean> => {
    if (!address) {
      openWallet();
      return false;
    }
    try {
      await refundPosition(market.id, address);
      showToast('Position refunded');
      await Promise.all([refreshMarkets(), refreshUserData()]);
      return true;
    } catch (cause) {
      showToast(cause instanceof Error ? cause.message : 'Could not refund');
      return false;
    }
  };

  const handleAddComment = (marketId: string, body: string) => {
    setMarkets((previous) =>
      previous.map((market) =>
        market.id !== marketId
          ? market
          : {
              ...market,
              commentCount: market.commentCount + 1,
              comments: [
                {
                  id: `local-${Date.now()}`,
                  author: 'You',
                  handle: '@you',
                  avatarBg: '#1652F0',
                  initials: 'YO',
                  body,
                  timestamp: 'Just now',
                  likes: 0,
                  likedByMe: false,
                },
                ...market.comments,
              ],
            },
      ),
    );
    showToast('Comment saved in this browser (preview)');
  };

  const handleToggleLikeComment = (marketId: string, commentId: string) => {
    setMarkets((previous) =>
      previous.map((market) =>
        market.id !== marketId
          ? market
          : {
              ...market,
              comments: market.comments.map((comment) =>
                comment.id !== commentId
                  ? comment
                  : {
                      ...comment,
                      likedByMe: !comment.likedByMe,
                      likes: comment.likedByMe ? comment.likes - 1 : comment.likes + 1,
                    },
              ),
            },
      ),
    );
  };

  const handleFundsConfirm = (_amount: number) => {
    showToast('CCTP deposit / withdraw is not wired yet');
  };

  const handleRefreshSelected = async () => {
    if (!selectedMarket) return;
    const next = await fetchLiveMarket(selectedMarket.id);
    setMarkets((previous) =>
      previous.map((market) =>
        market.id === next.id ? mergeLiveMarket(next, market) : market,
      ),
    );
    if (address) {
      const [position, orders] = await Promise.all([
        fetchMarketPosition(next.id, address).catch(() => null),
        fetchMarketOrders(next.id, { owner: address, status: 'open', limit: 200 }).catch(
          () => [] as ApiOrder[],
        ),
      ]);
      setPositions((previous) => {
        const filtered = previous.filter((item) => item.marketId !== next.id);
        return position
          ? [...filtered, ...positionFromApi(position, next)]
          : filtered;
      });
      setOpenOrders((previous) => [
        ...previous.filter((item) => item.marketId !== next.id),
        ...orders.map((order) => orderFromApi(order, next)),
      ]);
    }
  };

  return (
    <div className="min-h-screen flex flex-col bg-[#FFFFFF] dark:bg-[#1D2B3A] text-[#15181C] dark:text-[#F1F5F9] transition-colors">
      <Header
        activeRoute={route}
        activeCategory={activeCategory}
        markets={markets}
        isDark={isDark}
        onToggleDark={() => setIsDark((dark) => !dark)}
        onNavigate={handleNavigate}
        onCategoryChange={(category) => {
          setActiveCategory(category);
          setRoute('markets');
        }}
        onSelectMarket={handleOpenMarket}
        onSearchSubmit={(query) => {
          setSearchFilter(query);
          setRoute('markets');
        }}
      />

      <main className="flex-1">
        {route === 'markets' && (
          <MarketsHome
            markets={discoverableMarkets}
            activeCategory={activeCategory}
            searchFilter={searchFilter}
            bookmarks={bookmarks}
            onToggleBookmark={handleToggleBookmark}
            onClearSearchFilter={() => setSearchFilter('')}
            onOpenMarket={handleOpenMarket}
            onQuickTrade={executeQuickTrade}
          />
        )}

        {route === 'market' && !selectedMarket && (
          <div className="max-w-[1440px] mx-auto px-4 lg:px-6 py-10 text-sm text-[#6B7280] dark:text-[#94A3B8]">
            {marketsError || 'Loading market…'}
          </div>
        )}

        {route === 'market' && selectedMarket && (
          <MarketDetail
            key={selectedMarket.id}
            market={selectedMarket}
            isBookmarked={bookmarks.includes(selectedMarket.id)}
            cashBalance={cashBalance}
            positions={positions}
            activity={activity}
            onBack={() => handleNavigate('markets')}
            onToggleBookmark={handleToggleBookmark}
            onAddComment={handleAddComment}
            onToggleLikeComment={handleToggleLikeComment}
            onExecuteTrade={executeTrade}
            onRedeem={handleRedeem}
            onRefund={handleRefund}
            onRefresh={handleRefreshSelected}
          />
        )}

        {route === 'activity' && (
          <ActivityView activity={activity} onOpenMarket={handleOpenMarket} />
        )}


        {route === 'portfolio' && (
          <PortfolioView
            isSignedIn={isSignedIn}
            cashBalance={cashBalance}
            positions={positions}
            openOrders={openOrders}
            activity={activity}
            onOpenAuth={() => openWallet()}
            onOpenDeposit={() => openWallet()}
            onOpenWithdraw={() => {
              openWallet();
              showToast('Withdrawals are not enabled on testnet yet');
            }}
            onOpenMarket={handleOpenMarket}
            onSellPosition={(position) => void sellPosition(position)}
            onCancelOrder={(orderId) => void handleCancelOrder(orderId)}
          />
        )}

        {route === 'rewards' && (
          <RewardsView markets={markets} onOpenMarket={handleOpenMarket} />
        )}

        {route === 'settlements' && (
          <SettlementsView
            markets={markets}
            onOpenMarket={handleOpenMarket}
            onNavigateCreate={() => handleNavigate('create')}
          />
        )}

        {route === 'create' && (
          <CreateMarketView
            markets={markets}
            onCreated={async () => {
              await refreshMarkets();
            }}
            onOpenMarket={handleOpenMarket}
          />
        )}

        {route === 'markets' && marketsLoading && markets.length === 0 && (
          <div className="max-w-[1440px] mx-auto px-4 lg:px-6 py-10 text-sm text-[#6B7280] dark:text-[#94A3B8]">
            Reading the Stellar CLOB index…
          </div>
        )}
        {route === 'markets' && marketsError && markets.length === 0 && (
          <div className="max-w-[1440px] mx-auto px-4 lg:px-6 py-10 text-sm text-[#DC3545]">
            {marketsError}
          </div>
        )}
      </main>

      <footer className="hidden lg:block border-t border-[#E5E7EB] dark:border-[#2C3E50] bg-white dark:bg-[#1D2B3A]">
        <div className="max-w-[1440px] mx-auto px-6 py-5 flex items-center justify-between text-xs text-[#6B7280] dark:text-[#94A3B8]">
          <span>Polymarket · Prediction Market Interface</span>
          <div className="flex items-center gap-5">
            <button type="button" onClick={() => handleNavigate('markets')} className="hover:text-[#15181C] dark:hover:text-white cursor-pointer">
              Markets
            </button>
            <button type="button" onClick={() => handleNavigate('activity')} className="hover:text-[#15181C] dark:hover:text-white cursor-pointer">
              Activity
            </button>
            <button type="button" onClick={() => handleNavigate('settlements')} className="hover:text-[#15181C] dark:hover:text-white cursor-pointer">
              Settlements
            </button>
            <button type="button" onClick={() => handleNavigate('create')} className="hover:text-[#15181C] dark:hover:text-white cursor-pointer">
              Create market
            </button>
            <span>Real CLOB · Axelar settlement</span>
          </div>
        </div>
      </footer>

      {route !== 'market' && (
        <MobileBottomNav activeRoute={route} onNavigate={handleNavigate} />
      )}

      {fundsModal && (
        <FundsModal
          mode={fundsModal}
          cashBalance={cashBalance}
          onClose={() => setFundsModal(null)}
          onConfirm={handleFundsConfirm}
        />
      )}

      {toast && (
        <div className="fixed bottom-18 lg:bottom-6 left-1/2 -translate-x-1/2 z-50 px-4 py-2.5 rounded-lg bg-[#15181C] dark:bg-white text-white dark:text-[#15181C] text-xs font-semibold shadow-lg whitespace-nowrap animate-modal-in">
          {toast}
        </div>
      )}
    </div>
  );
}
