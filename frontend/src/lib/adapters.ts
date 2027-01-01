import type {
  HistoryPoint,
  Market,
  MarketCategory,
  MarketOutcome,
  OpenOrder,
  OrderBook,
  OrderBookLevel,
  Position,
  Timeframe,
  TopHolder,
  TradeActivity,
} from '../types';
import {
  apiPriceToCents,
  apiSharesToUi,
  fetchApiBook,
  fetchApiMarket,
  fetchApiMarkets,
  fetchGammaHistory,
  fetchGammaMarket,
  fetchMarketActivity,
  fetchMarketHolders,
  type ApiBookResponse,
  type ApiHolder,
  type ApiMarket,
  type ApiOrder,
  type ApiPosition,
  type ApiTrade,
  type GammaMarket,
  type ReferenceHistorySeries,
} from './api';

const OUTCOME_COLORS = ['#0F9D58', '#DC3545', '#1652F0', '#D97706', '#7C3AED', '#0891B2'];
const TIMEFRAMES: Timeframe[] = ['1H', '6H', '1D', '1W', '1M', 'ALL'];

export function shortAddress(value: string | null | undefined): string {
  if (!value) return 'unknown';
  return `${value.slice(0, 5)}…${value.slice(-4)}`;
}

function parseJsonArray(value?: string): string[] {
  if (!value) return [];
  try {
    const parsed = JSON.parse(value) as unknown;
    return Array.isArray(parsed) ? parsed.map(String) : [];
  } catch {
    return [];
  }
}

function categoryFor(tags: string[], category?: string | null): MarketCategory {
  if (category) {
    const normalized = category.toLowerCase();
    if (normalized.includes('politic')) return 'Politics';
    if (normalized.includes('sport')) return 'Sports';
    if (normalized.includes('crypto')) return 'Crypto';
    if (normalized.includes('econom') || normalized.includes('financ')) return 'Economy';
    if (normalized.includes('tech') || normalized.includes('science')) return 'Tech';
    if (normalized.includes('culture') || normalized.includes('entertain')) return 'Culture';
    if (normalized.includes('world') || normalized.includes('geopolit')) return 'World';
  }
  const rules: { category: MarketCategory; terms: string[] }[] = [
    {
      category: 'Sports',
      terms: ['sports', 'sport', 'nfl', 'nba', 'nhl', 'mlb', 'ncaa', 'football', 'basketball', 'baseball', 'soccer', 'tennis', 'golf', 'hockey', 'ufc', 'boxing', 'olympics'],
    },
    {
      category: 'Crypto',
      terms: ['crypto', 'bitcoin', 'btc', 'ethereum', 'eth', 'solana', 'sol', 'xrp', 'defi', 'stablecoin', 'blockchain'],
    },
    {
      category: 'Economy',
      terms: ['economy', 'economics', 'fed', 'federal reserve', 'inflation', 'stocks', 'equities', 's&p', 'nasdaq', 'business', 'finance', 'recession'],
    },
    {
      category: 'Tech',
      terms: ['tech', 'technology', 'ai', 'artificial intelligence', 'openai', 'science', 'space', 'spacex', 'nasa', 'climate'],
    },
    {
      category: 'Culture',
      terms: ['culture', 'pop culture', 'entertainment', 'music', 'movies', 'film', 'celebrity', 'celebrities', 'eurovision', 'awards'],
    },
    {
      category: 'Politics',
      terms: ['politics', 'election', 'elections', 'trump', 'biden', 'congress', 'senate', 'president', 'democrat', 'republican', 'policy'],
    },
    {
      category: 'World',
      terms: ['world', 'geopolitics', 'global', 'china', 'russia', 'ukraine', 'israel', 'iran', 'europe', 'middle east'],
    },
  ];
  const haystack = tags.join(' ').toLowerCase();
  const tokens = new Set(haystack.split(/[^a-z0-9]+/).filter(Boolean));
  return (
    rules.find((rule) =>
      rule.terms.some((term) =>
        term.includes('&') || term.includes(' ') ? haystack.includes(term) : tokens.has(term),
      ),
    )?.category ?? 'Trending'
  );
}

function tagValues(gamma: GammaMarket | null): string[] {
  return (gamma?.tags ?? [])
    .flatMap((tag) => [tag.label, tag.slug])
    .filter((tag): tag is string => Boolean(tag))
    .filter((tag, index, values) => values.indexOf(tag) === index);
}

function markFor(title: string, category: MarketCategory): {
  monogram: string;
  bg: string;
  accent: string;
} {
  const ignored = new Set(['will', 'the', 'a', 'an', 'be', 'is', 'to', 'of']);
  const firstWord =
    title
      .replace(/[^a-zA-Z0-9 ]/g, '')
      .split(' ')
      .find((word) => word.length >= 2 && !ignored.has(word.toLowerCase())) ?? category;
  const colors: Record<string, [string, string]> = {
    Politics: ['#1D4ED8', '#DBEAFE'],
    Sports: ['#0F766E', '#CCFBF1'],
    Crypto: ['#B45309', '#FEF3C7'],
    Economy: ['#15803D', '#DCFCE7'],
    Tech: ['#7C3AED', '#EDE9FE'],
    Culture: ['#BE123C', '#FFE4E6'],
    World: ['#0F766E', '#CCFBF1'],
    Trending: ['#1652F0', '#DBEAFE'],
    Breaking: ['#DC3545', '#FEE2E2'],
    New: ['#0F9D58', '#DCFCE7'],
    Finance: ['#15803D', '#DCFCE7'],
    Geopolitics: ['#0F766E', '#CCFBF1'],
    Earnings: ['#7C3AED', '#EDE9FE'],
    Elections: ['#1D4ED8', '#DBEAFE'],
    Climate: ['#0891B2', '#CFFAFE'],
  };
  const [bg, accent] = colors[category] ?? colors.Trending;
  return { monogram: firstWord.slice(0, 3).toUpperCase(), bg, accent };
}

function dateLabel(unixOrIso: number | string | null | undefined): string {
  if (!unixOrIso) return 'Date unavailable';
  const date =
    typeof unixOrIso === 'number'
      ? new Date(unixOrIso * 1_000)
      : new Date(unixOrIso);
  if (Number.isNaN(date.getTime())) return 'Date unavailable';
  return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

function historyLabel(seconds: number): string {
  return new Date(seconds * 1_000).toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

function gammaPrice(gamma: GammaMarket | null, index: number): number | null {
  const prices = parseJsonArray(gamma?.outcomePrices).map(Number);
  const value = prices[index];
  return Number.isFinite(value) ? value : null;
}

function outcomeBookMid(api: ApiMarket, index: number): number | null {
  const row = api.outcomes?.find((outcome) => outcome.index === index);
  const bid = row?.best_bid;
  const ask = row?.best_ask;
  if (typeof bid !== 'number' || typeof ask !== 'number' || bid <= 0 || ask <= 0) return null;
  return Math.max(0, Math.min(100, (bid + ask) / 2 / 100_000));
}

function binaryYesPrice(api: ApiMarket, gamma: GammaMarket | null): {
  probability: number;
  available: boolean;
  source: 'book' | 'last' | 'gamma' | 'none';
} {
  const mid = outcomeBookMid(api, 0);
  if (mid !== null) {
    return { probability: mid, available: true, source: 'book' };
  }
  const reference = gammaPrice(gamma, 0);
  if (reference !== null) {
    return {
      probability: Math.max(0, Math.min(100, reference * 100)),
      available: true,
      source: 'gamma',
    };
  }
  const lastPrice = apiPriceToCents(api.last_price ?? null);
  if (lastPrice !== null && api.last_outcome !== null && api.last_outcome !== undefined) {
    const yes = api.last_outcome === 0 ? lastPrice : 100 - lastPrice;
    return {
      probability: Math.max(0, Math.min(100, yes)),
      available: true,
      source: 'last',
    };
  }
  const live = apiPriceToCents(api.outcomes?.find((outcome) => outcome.index === 0)?.price ?? null);
  if (live !== null) {
    return {
      probability: Math.max(0, Math.min(100, live)),
      available: true,
      source: 'last',
    };
  }
  return { probability: 0, available: false, source: 'none' };
}

function change24hFor(api: ApiMarket, gamma: GammaMarket | null, index: number): number {
  const binary = api.outcome_count === 2;
  if (binary && outcomeBookMid(api, 0) === null && gammaPrice(gamma, 0) !== null) {
    const gammaChange = Number(gamma?.oneDayPriceChange);
    if (Number.isFinite(gammaChange)) {
      return Math.round(gammaChange * 100 * (index === 1 ? -1 : 1) * 100) / 100;
    }
  }
  const rows = binary
    ? (api.history ?? []).map((row) => ({ t: row.t, price: row.yes }))
    : (api.outcome_history ?? [])
        .filter((row) => row.outcome === index)
        .map((row) => ({ t: row.t, price: row.price / 100_000 }));
  if (rows.length < 2) return 0;
  const sorted = [...rows].sort((a, b) => a.t - b.t);
  const cutoff = Date.now() / 1_000 - 24 * 60 * 60;
  const baseline =
    [...sorted].reverse().find((row) => row.t <= cutoff) ?? sorted[0];
  const current = sorted[sorted.length - 1];
  const delta = current.price - baseline.price;
  return Math.round((binary && index === 1 ? -delta : delta) * 100) / 100;
}

function outcomePrice(api: ApiMarket, gamma: GammaMarket | null, index: number): {
  probability: number;
  available: boolean;
  source: 'book' | 'last' | 'gamma' | 'none';
} {
  if (api.outcome_count === 2) {
    const yes = binaryYesPrice(api, gamma);
    if (!yes.available) {
      return { probability: 0, available: false, source: 'none' };
    }
    return {
      probability: index === 0 ? yes.probability : 100 - yes.probability,
      available: true,
      source: yes.source,
    };
  }
  const mid = outcomeBookMid(api, index);
  if (mid !== null) {
    return { probability: mid, available: true, source: 'book' };
  }
  const reference = gammaPrice(gamma, index);
  if (reference !== null) {
    return { probability: Math.max(0, Math.min(100, reference * 100)), available: true, source: 'gamma' };
  }
  const live = api.outcomes?.find((outcome) => outcome.index === index)?.price ?? null;
  if (live !== null) {
    return { probability: Math.max(0, Math.min(100, apiPriceToCents(live) ?? 0)), available: true, source: 'last' };
  }
  return { probability: 0, available: false, source: 'none' };
}

function buildOutcomes(api: ApiMarket, gamma: GammaMarket | null): MarketOutcome[] {
  const labels = parseJsonArray(gamma?.outcomes);
  const metadataLabels = api.metadata?.outcomes ?? [];
  return Array.from({ length: Math.max(2, api.outcome_count) }, (_, index) => {
    const price = outcomePrice(api, gamma, index);
    const binaryLabel = index === 0 ? 'Yes' : index === 1 ? 'No' : null;
    const label =
      labels[index] ||
      metadataLabels[index] ||
      (api.outcome_count === 2 ? binaryLabel : null) ||
      `Outcome ${index + 1}`;
    const live = api.outcomes?.find((outcome) => outcome.index === index);
    return {
      id: String(index),
      index,
      label,
      shortLabel: label.length > 22 ? `${label.slice(0, 21)}…` : label,
      probability: price.probability,
      priceAvailable: price.available,
      change24h: change24hFor(api, gamma, index),
      volume: live?.volume ?? 0,
      color: OUTCOME_COLORS[index % OUTCOME_COLORS.length],
    };
  });
}

const TIMEFRAME_SECONDS: Record<Timeframe, number | null> = {
  '1H': 60 * 60,
  '6H': 6 * 60 * 60,
  '1D': 24 * 60 * 60,
  '1W': 7 * 24 * 60 * 60,
  '1M': 30 * 24 * 60 * 60,
  ALL: null,
};

function inTimeframe(rows: HistoryPoint[], timeframe: Timeframe): HistoryPoint[] {
  const seconds = TIMEFRAME_SECONDS[timeframe];
  if (seconds === null || rows.length === 0) return rows;
  const cutoff = Math.floor(Date.now() / 1_000) - seconds;
  const filtered = rows.filter((row) => row.time / 1_000 >= cutoff);
  return filtered.length >= 2 ? filtered : rows.slice(-2);
}

function buildHistory(
  api: ApiMarket,
  outcomes: MarketOutcome[],
  referenceHistory: ReferenceHistorySeries[] | null,
): Record<Timeframe, HistoryPoint[]> {
  const points = new Map<number, HistoryPoint>();
  const binary = api.outcome_count === 2;
  const referenceYes = referenceHistory?.[0]?.points ?? [];
  const hasReference = referenceHistory?.some((series) => series.points.length > 0) ?? false;

  if (binary && referenceYes.length > 0) {
    for (const row of referenceYes) {
      const yes = Math.max(0, Math.min(100, row.price * 100));
      const point = points.get(row.t) ?? { time: row.t * 1_000, label: historyLabel(row.t), values: {} };
      point.values['0'] = yes;
      point.values['1'] = 100 - yes;
      points.set(row.t, point);
    }
  } else if (!binary && hasReference) {
    for (const [index, series] of (referenceHistory ?? []).entries()) {
      for (const row of series.points) {
        const value = Math.max(0, Math.min(100, row.price * 100));
        const point = points.get(row.t) ?? { time: row.t * 1_000, label: historyLabel(row.t), values: {} };
        point.values[String(index)] = value;
        points.set(row.t, point);
      }
    }
  } else {
    const rawOutcomeHistory = api.outcome_history ?? [];
    for (const row of rawOutcomeHistory) {
      if (!row.t) continue;
      const point = points.get(row.t) ?? { time: row.t * 1_000, label: historyLabel(row.t), values: {} };
      point.values[String(row.outcome)] = Math.max(0, Math.min(100, Math.round((apiPriceToCents(row.price) ?? 0) * 100) / 100));
      points.set(row.t, point);
    }
    if (binary && outcomes[0]) {
      for (const row of api.history ?? []) {
        if (!row.t) continue;
        const point = points.get(row.t) ?? { time: row.t * 1_000, label: historyLabel(row.t), values: {} };
        point.values['0'] = row.yes;
        point.values['1'] = 100 - row.yes;
        points.set(row.t, point);
      }
    }
  }

  const rows = [...points.values()].sort((a, b) => a.time - b.time);
  return Object.fromEntries(
    TIMEFRAMES.map((timeframe) => [timeframe, inTimeframe(rows, timeframe)]),
  ) as Record<Timeframe, HistoryPoint[]>;
}

function buildHolders(holders: ApiHolder[], outcomes: MarketOutcome[]): TopHolder[] {
  return holders
    .map((holder, index) => {
      const outcome = outcomes[holder.outcome];
      const shares = apiSharesToUi(holder.balance);
      const price = outcome?.probability ?? 0;
      return {
        rank: index + 1,
        trader: shortAddress(holder.owner),
        avatarBg: outcome?.color ?? '#1652F0',
        initials: holder.owner.slice(0, 2).toUpperCase(),
        side: holder.outcome === 1 ? 'No' as const : 'Yes' as const,
        outcomeLabel: outcome?.label,
        shares,
        avgPrice: undefined,
        value: shares * (price / 100),
      };
    })
    .sort((a, b) => b.shares - a.shares)
    .map((holder, index) => ({ ...holder, rank: index + 1 }));
}

export function buildMarket(
  api: ApiMarket,
  gamma: GammaMarket | null,
  holders: ApiHolder[] = [],
  referenceHistory: ReferenceHistorySeries[] | null = null,
): Market {
  const tags = tagValues(gamma);
  const category = categoryFor(tags, api.metadata?.category ?? gamma?.tags?.[0]?.label);
  const fallbackTitle = api.metadata?.metadata_uri?.includes('/testnet/')
    ? `Testnet fixture ${api.market_id.slice(0, 8)}`
    : `Market ${api.market_id.slice(0, 8)}`;
  const title = gamma?.question || api.metadata?.title || fallbackTitle;
  const sourceTitle = title;
  const mark = markFor(sourceTitle, category);
  const outcomes = buildOutcomes(api, gamma);
  const event = gamma?.events?.[0];
  const numeric = (...values: unknown[]): number | null => {
    for (const value of values) {
      const number = Number(value);
      if (Number.isFinite(number) && number >= 0) return number;
    }
    return null;
  };
  const priceSource: Market['priceSource'] = api.outcome_count === 2
    ? outcomeBookMid(api, 0) !== null
      ? 'book'
      : gammaPrice(gamma, 0) !== null
        ? 'gamma'
        : api.last_price !== null && api.last_price !== undefined
          ? 'last'
          : 'none'
    : outcomes.some((_, index) => outcomeBookMid(api, index) !== null)
      ? 'book'
      : outcomes.some((_, index) => gammaPrice(gamma, index) !== null)
        ? 'gamma'
        : outcomes.some((outcome) => outcome.priceAvailable)
          ? 'last'
          : 'none';
  return {
    id: api.market_id,
    conditionId: api.metadata?.condition_id ?? `0x${api.market_id}`,
    slug: gamma?.slug || event?.slug || api.market_id,
    title,
    shortTitle: title.length > 52 ? `${title.slice(0, 51)}…` : title,
    category,
    tags,
    type: api.outcome_count === 2 ? 'binary' : 'multi',
    closeAt: api.close_at,
    endTime: api.end_time,
    refundAfter: api.refund_after,
    status: api.status,
    paused: api.paused,
    resolved: api.resolved,
    winningOutcome: api.winning_outcome,
    priceSource,
    historySource: referenceHistory?.some((series) => series.points.length > 0) ? 'polymarket' : 'stellar',
    imageUrl: gamma?.image,
    iconMonogram: mark.monogram,
    iconBg: mark.bg,
    iconAccent: mark.accent,
    volumeTotal: numeric(gamma?.volumeNum, gamma?.volume, api.volume) ?? 0,
    volume24h: numeric(gamma?.volume24hr, gamma?.volumeNum, api.volume_24h, event?.volume24hr, api.volume) ?? 0,
    liquidity: numeric(gamma?.liquidityNum, gamma?.liquidity, api.liquidity) ?? 0,
    endDate: dateLabel(api.end_time),
    createdAt: gamma?.createdAt ?? '',
    featured: gamma?.featured ?? event?.featured ?? false,
    breaking: false,
    isNew: gamma?.new ?? false,
    commentCount: event?.commentCount ?? 0,
    outcomes,
    rules:
      gamma?.description ||
      api.metadata?.description ||
      (api.metadata?.metadata_uri?.includes('/testnet/')
        ? 'This is an on-chain testnet fixture with no Polymarket metadata.'
        : 'Resolution rules were not published to the indexer for this market.'),
    resolutionSource:
      gamma?.resolutionSource ||
      api.metadata?.resolution_source ||
      'Polymarket official resolution',
    history: buildHistory(api, outcomes, referenceHistory),
    rewardDailyPool: undefined,
    rewardMaxSpread: gamma?.rewardsMaxSpread,
    rewardMinShares: gamma?.rewardsMinSize,
    comments: [],
    holders: buildHolders(holders, outcomes),
  };
}

export async function fetchLiveMarkets(limit = 200): Promise<Market[]> {
  const apiMarkets = await fetchApiMarkets(limit);
  const rows = await Promise.all(
    apiMarkets.map(async (api) => {
      const gamma = await fetchGammaMarket(api.market_id).catch(() => null);
      const referenceHistory = await fetchGammaHistory(gamma).catch(() => null);
      return buildMarket(api, gamma, [], referenceHistory);
    }),
  );
  return rows;
}

export async function fetchLiveMarket(marketId: string): Promise<Market> {
  const [api, gamma, holders] = await Promise.all([
    fetchApiMarket(marketId),
    fetchGammaMarket(marketId).catch(() => null),
    fetchMarketHolders(marketId).catch(() => []),
  ]);
  const referenceHistory = await fetchGammaHistory(gamma).catch(() => null);
  return buildMarket(api, gamma, holders, referenceHistory);
}

export function bookForOutcome(api: ApiBookResponse, outcomeIndex: number): OrderBook {
  const outcome = api.outcomes?.find((row) => row.outcome === outcomeIndex);
  const toLevel = (row: { price: number; amount: number }): OrderBookLevel => {
    const price = apiPriceToCents(row.price) ?? 0;
    const shares = apiSharesToUi(row.amount);
    return { price, shares, total: (price / 100) * shares };
  };
  const asks = (outcome?.asks ?? []).map(toLevel).sort((a, b) => a.price - b.price);
  const bids = (outcome?.bids ?? []).map(toLevel).sort((a, b) => b.price - a.price);
  let cumulative = 0;
  const askRows = asks.map((row) => {
    cumulative += row.total;
    return { ...row, total: cumulative };
  });
  cumulative = 0;
  const bidRows = bids.map((row) => {
    cumulative += row.total;
    return { ...row, total: cumulative };
  });
  const bestBid = bidRows[0]?.price ?? 0;
  const bestAsk = askRows[0]?.price ?? 0;
  const lastTradePrice = apiPriceToCents(api.last_trade?.price ?? null);
  let last: number | null = null;
  if (lastTradePrice !== null && api.last_trade) {
    if (api.last_trade.outcome === outcomeIndex) {
      last = lastTradePrice;
    } else if (api.market.outcome_count === 2) {
      last = 100 - lastTradePrice;
    }
  }
  return {
    asks: askRows,
    bids: bidRows,
    spread: bestBid && bestAsk ? Math.max(0, bestAsk - bestBid) : 0,
    lastPrice: last ?? (bestBid && bestAsk ? Math.round((bestBid + bestAsk) / 2) : 0),
  };
}

export function activityFromApi(trade: ApiTrade, market?: Market, viewer?: string | null): TradeActivity {
  const outcome = market?.outcomes[trade.outcome];
  const buyer = trade.buyer;
  const seller = trade.seller;
  const price = apiPriceToCents(trade.price) ?? 0;
  const shares = apiSharesToUi(trade.amount);
  const trader = buyer ?? seller ?? '';
  return {
    id: trade.id,
    marketId: trade.market_id,
    marketTitle: market?.title ?? `Market ${trade.market_id.slice(0, 8)}`,
    marketImage: market?.imageUrl,
    marketMonogram: market?.iconMonogram,
    marketIconBg: market?.iconBg,
    trader: shortAddress(trader),
    avatarBg: outcome?.color ?? '#1652F0',
    initials: trader.slice(0, 2).toUpperCase() || '??',
    action: buyer ? 'bought' : 'sold',
    side: trade.outcome === 1 ? 'No' : 'Yes',
    outcomeLabel: outcome?.label,
    price,
    shares,
    amount: price / 100 * shares,
    timestamp: trade.at ? new Date(trade.at).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : 'Pending',
    isMine: Boolean(viewer && (buyer === viewer || seller === viewer)),
  };
}

export function positionFromApi(api: ApiPosition, market: Market): Position[] {
  const balances = api.outcomes ?? { '0': api.yes, '1': api.no };
  return Object.entries(balances)
    .map(([outcome, raw]) => {
      const shares = apiSharesToUi(raw);
      const index = Number(outcome);
      const meta = market.outcomes[index];
      return {
        id: `${market.id}-${outcome}`,
        marketId: market.id,
        marketTitle: market.title,
        marketImage: market.imageUrl,
        marketMonogram: market.iconMonogram,
        marketIconBg: market.iconBg,
        outcomeId: outcome,
        outcomeLabel: meta?.label ?? `Outcome ${index + 1}`,
        side: index === 1 ? 'No' as const : 'Yes' as const,
        shares,
        avgPrice: undefined,
        currentPrice: meta?.probability ?? 0,
      };
    })
    .filter((position) => position.shares > 0.000001);
}

export function orderFromApi(order: ApiOrder, market: Market): OpenOrder {
  const outcome = market.outcomes[order.outcome];
  return {
    id: String(order.order_id),
    marketId: order.market_id,
    marketTitle: market.title,
    outcomeId: String(order.outcome),
    outcomeLabel: outcome?.label ?? `Outcome ${order.outcome + 1}`,
    side: order.outcome === 1 ? 'No' : 'Yes',
    action: order.side === 1 ? 'Sell' : 'Buy',
    limitPrice: apiPriceToCents(order.price) ?? 0,
    shares: apiSharesToUi(order.original_amount),
    filledShares: apiSharesToUi(order.original_amount - order.remaining),
    expiration: 'GTC',
    createdAt: order.at
      ? new Date(order.at).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
      : 'Pending',
  };
}

export async function fetchActivityForMarkets(
  markets: Market[],
  limit = 50,
  viewer?: string | null,
): Promise<TradeActivity[]> {
  const rows = await Promise.all(
    markets.map(async (market) => {
      const trades = await fetchMarketActivity(market.id, limit).catch(() => []);
      return trades.map((trade) => activityFromApi(trade, market, viewer));
    }),
  );
  return rows.flat().sort((a, b) => b.id.localeCompare(a.id));
}

export async function fetchAllActivity(limit = 50): Promise<TradeActivity[]> {
  const { fetchRecentTrades } = await import('./api');
  const trades = await fetchRecentTrades(limit);
  return trades.map((trade) => activityFromApi(trade));
}

export async function fetchBookForOutcome(marketId: string, outcomeIndex: number): Promise<OrderBook> {
  const book = await fetchApiBook(marketId);
  return bookForOutcome(book, outcomeIndex);
}
