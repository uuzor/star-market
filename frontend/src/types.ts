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
  outcomes: Outcome[];
  description: string;
  resolution: string;
  live?: boolean;
  featured?: boolean;
  tags?: string[];
  sourceUrl?: string;
}

export interface BookLevel {
  price: number;
  amount: number;
}

export interface Book {
  yesBids: BookLevel[];
  yesAsks: BookLevel[];
  noBids: BookLevel[];
  noAsks: BookLevel[];
  lastTrade?: { price: number; amount: number; outcome: number };
}

export interface Activity {
  id: string;
  trader: string;
  side: "YES" | "NO";
  amount: number;
  price: number;
  at: string;
}

export interface Pool {
  id: string;
  name: string;
  marketId: string;
  creator: string;
  members: number;
  pot: number;
  feeBps: number;
  closeLabel: string;
  outcome: "YES" | "NO" | "SPLIT";
  avatarTones: string[];
}
