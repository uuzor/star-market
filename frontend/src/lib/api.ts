import type { Book, Market } from "../types";

const BASE = (import.meta.env.VITE_API_BASE_URL as string | undefined)?.replace(/\/$/, "") || "/api";

export interface ApiMarket {
  market_id: string;
  close_at: number;
  refund_after: number;
  resolved: boolean;
  winning_outcome: number | null;
  yes_supply: number;
  no_supply: number;
  collateral: number;
  status?: string;
}

export interface ApiBookResponse {
  market: ApiMarket;
  status: string;
  price_scale: number;
  yes: { bids: { price: number; amount: number }[]; asks: { price: number; amount: number }[] };
  no: { bids: { price: number; amount: number }[]; asks: { price: number; amount: number }[] };
  last_trade: { price: number; amount: number; outcome: number } | null;
}

async function getJson<T>(path: string): Promise<T> {
  const res = await fetch(`${BASE}${path}`, { signal: AbortSignal.timeout(1800) });
  if (!res.ok) throw new Error(`${path} returned ${res.status}`);
  return (await res.json()) as T;
}

export async function fetchApiMarkets(): Promise<ApiMarket[]> {
  const data = await getJson<{ markets: ApiMarket[] }>("/markets");
  return data.markets;
}

export async function fetchApiBook(marketId: string): Promise<ApiBookResponse> {
  return getJson<ApiBookResponse>(`/markets/${marketId}/book`);
}

export function apiBookToUi(api: ApiBookResponse): Book {
  const scale = api.price_scale || 10_000_000;
  const level = (row: { price: number; amount: number }) => ({
    price: row.price / 10_000,
    amount: row.amount / scale,
  });
  return {
    yesBids: api.yes.bids.map(level),
    yesAsks: api.yes.asks.map(level),
    noBids: api.no.bids.map(level),
    noAsks: api.no.asks.map(level),
    lastTrade: api.last_trade
      ? {
          price: api.last_trade.price / 10_000,
          amount: api.last_trade.amount / scale,
          outcome: api.last_trade.outcome,
        }
      : undefined,
  };
}

export function apiMarketToUi(api: ApiMarket): Partial<Market> {
  const total = api.yes_supply + api.no_supply;
  const yes = total ? Math.round((api.yes_supply / total) * 100) : 50;
  return {
    id: api.market_id,
    shortTitle: `CLOB market ${api.market_id.slice(0, 6)}…${api.market_id.slice(-4)}`,
    title: `Live CLOB market ${api.market_id.slice(0, 8)}…`,
    yes,
    no: 100 - yes,
    closesAt: new Date(api.close_at * 1000).toISOString(),
    closeLabel: new Date(api.close_at * 1000).toLocaleDateString("en-US", {
      month: "short",
      day: "numeric",
    }),
    volume: api.collateral / 10_000_000,
    liquidity: api.collateral / 10_000_000,
    change: 0,
    sparkline: [50, 51, 49, 52, 54, 54, Number.isFinite(yes) ? yes : 50],
    outcomes: [
      { label: "Yes", price: yes, tone: "yes" },
      { label: "No", price: 100 - yes, tone: "no" },
    ],
  };
}
