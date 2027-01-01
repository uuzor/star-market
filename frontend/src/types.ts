export type RouteView =
  | 'markets'
  | 'market'
  | 'activity'
  | 'ranks'
  | 'portfolio'
  | 'rewards'
  | 'settlements'
  | 'create';

export type MarketCategory =
  | 'Trending'
  | 'Breaking'
  | 'New'
  | 'Politics'
  | 'Sports'
  | 'Crypto'
  | 'Finance'
  | 'Geopolitics'
  | 'Earnings'
  | 'Tech'
  | 'Culture'
  | 'World'
  | 'Economy'
  | 'Climate & Science'
  | 'Elections';

export type Timeframe = '1H' | '6H' | '1D' | '1W' | '1M' | 'ALL';

export type SortOption =
  | 'volume24h'
  | 'volumeTotal'
  | 'liquidity'
  | 'newest'
  | 'endingSoon'
  | 'competitive';

export interface HistoryPoint {
  time: number; // unix ms
  label: string;
  values: Record<string, number>; // outcomeId -> probability (0-100)
}

export interface MarketOutcome {
  id: string;
  index?: number;
  label: string;
  shortLabel?: string;
  probability: number; // 0 to 100
  priceAvailable?: boolean;
  change24h: number; // percentage point delta
  volume: number; // USD
  color: string;
  iconBg?: string;
  iconText?: string;
}

export interface MarketComment {
  id: string;
  author: string;
  handle: string;
  avatarBg: string;
  initials: string;
  position?: {
    side: 'Yes' | 'No';
    outcomeLabel?: string;
    shares: number;
  };
  body: string;
  timestamp: string;
  likes: number;
  likedByMe?: boolean;
}

export interface TopHolder {
  rank: number;
  trader: string;
  avatarBg: string;
  initials: string;
  side: 'Yes' | 'No';
  outcomeLabel?: string;
  shares: number;
  avgPrice?: number; // cents; undefined until the indexer exposes cost basis
  value: number; // USD
}

export interface Market {
  id: string;
  conditionId?: string;
  slug: string;
  title: string;
  shortTitle?: string;
  category: MarketCategory;
  tags: string[];
  type: 'binary' | 'multi';
  closeAt?: number;
  endTime?: number;
  refundAfter?: number;
  status?: string;
  paused?: boolean;
  resolved?: boolean;
  winningOutcome?: number | null;
  priceSource?: 'book' | 'last' | 'gamma' | 'none';
  historySource?: 'polymarket' | 'stellar';
  imageUrl?: string;
  iconMonogram?: string;
  iconBg?: string;
  iconAccent?: string;
  volumeTotal: number;
  volume24h: number;
  liquidity: number;
  endDate: string;
  cadence?: string;
  createdAt: string;
  featured?: boolean;
  breaking?: boolean;
  isNew?: boolean;
  commentCount: number;
  outcomes: MarketOutcome[];
  rules: string;
  resolutionSource: string;
  history: Record<Timeframe, HistoryPoint[]>;
  rewardDailyPool?: number;
  rewardMaxSpread?: number;
  rewardMinShares?: number;
  comments: MarketComment[];
  holders: TopHolder[];
}

export interface OrderBookLevel {
  price: number; // cents (1-99)
  shares: number;
  total: number; // cumulative USD
}

export interface OrderBook {
  asks: OrderBookLevel[]; // descending (highest top, lowest bottom near spread)
  bids: OrderBookLevel[]; // descending (highest top near spread, lowest bottom)
  spread: number; // cents
  lastPrice: number; // cents
}

export interface Position {
  id: string;
  marketId: string;
  marketTitle: string;
  marketImage?: string;
  marketMonogram?: string;
  marketIconBg?: string;
  outcomeId: string;
  outcomeLabel: string;
  side: 'Yes' | 'No';
  shares: number;
  avgPrice?: number; // cents; undefined until the indexer exposes cost basis
  currentPrice: number; // cents
}

export interface OpenOrder {
  id: string;
  marketId: string;
  marketTitle: string;
  outcomeId: string;
  outcomeLabel: string;
  side: 'Yes' | 'No';
  action: 'Buy' | 'Sell';
  limitPrice: number; // cents
  shares: number;
  filledShares: number;
  expiration: 'GTC' | 'End of Day';
  createdAt: string;
}

export interface TradeActivity {
  id: string;
  marketId: string;
  marketTitle: string;
  marketImage?: string;
  marketMonogram?: string;
  marketIconBg?: string;
  trader: string;
  avatarBg: string;
  initials: string;
  action: 'bought' | 'sold';
  side: 'Yes' | 'No';
  outcomeLabel?: string;
  price: number; // cents
  shares: number;
  amount: number; // USD
  timestamp: string;
  isMine?: boolean;
}

export interface LeaderboardEntry {
  rank: number;
  trader: string;
  handle: string;
  avatarBg: string;
  initials: string;
  profit: number;
  volume: number;
  winRate: number;
  marketsTraded: number;
  deltaLabel: string;
}
