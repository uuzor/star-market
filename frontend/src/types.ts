export type ChartRange = "1H" | "6H" | "1D" | "1W" | "1M" | "ALL";

export type MarketCategory =
  | "Trending"
  | "Politics"
  | "Sports"
  | "Crypto"
  | "Economy"
  | "Tech"
  | "Culture"
  | "World";

export interface Outcome {
  label: string;
  price: number;
  code?: string;
  tone: "yes" | "no" | "neutral";
}

export interface MarketMark {
  label: string;
  tone: string;
  glyph?: string;
}

export interface Market {
  id: string;
  title: string;
  shortTitle: string;
  category: MarketCategory;
  eyebrow: string;
  mark: MarketMark;
  closesAt: string;
  closeLabel: string;
  volume: number;
  liquidity: number;
  traders: number;
  change: number;
  yes: number;
  no: number;
  sparkline: number[];
  priceHistory: { t: number; yes: number }[];
  outcomes: Outcome[];
  outcomeCount: number;
  supplies: number[];
  metadata?: MarketMetadata | null;
  description: string;
  resolution: string;
  live?: boolean;
  featured?: boolean;
  tags?: string[];
  sourceUrl?: string;
  status?: string;
  resolved?: boolean;
  winningOutcome?: number | null;
  tradeCount?: number;
}

export interface MarketMetadata {
  condition_id?: string;
  metadata_hash?: string | null;
  metadata_uri?: string | null;
  title?: string | null;
  slug?: string | null;
  description?: string | null;
  category?: string | null;
  tags?: string[];
  outcomes?: string[];
  image_url?: string | null;
  icon_url?: string | null;
  source_url?: string | null;
  resolution_source?: string | null;
  end_time?: number | null;
}

export interface BookLevel {
  price: number;
  amount: number;
}

export interface BookOutcome {
  outcome: number;
  bids: BookLevel[];
  asks: BookLevel[];
}

export interface Book {
  outcomes: BookOutcome[];
  yesBids: BookLevel[];
  yesAsks: BookLevel[];
  noBids: BookLevel[];
  noAsks: BookLevel[];
  lastTrade?: { price: number; amount: number; outcome: number };
}

export interface Activity {
  id: string;
  marketId: string;
  marketTitle?: string;
  side: string;
  price: number;
  amount: number;
  buyer?: string | null;
  seller?: string | null;
  at: string | null;
  txHash: string;
}

export interface OpenOrder {
  orderId: number;
  marketId: string;
  owner: string;
  outcome: number;
  side: 0 | 1;
  price: number;
  originalAmount: number;
  remaining: number;
  status: string;
  at: string | null;
}

export interface Position {
  marketId: string;
  owner: string;
  outcomes: Record<string, number>;
  yes: number;
  no: number;
}
