import type {
  Activity,
  Book,
  Market,
  MarketCategory,
  MarketMetadata,
  OpenOrder,
  Position,
} from "../types";

const BASE = (import.meta.env.VITE_API_BASE_URL as string | undefined)?.replace(/\/$/, "") || "/api";
const GAMMA_BASE = (import.meta.env.VITE_GAMMA_API_URL as string | undefined)?.replace(/\/$/, "") || "https://gamma-api.polymarket.com";

export interface ApiMarket {
  market_id: string;
  outcome_count: number;
  close_at: number;
  end_time: number;
  supplies: number[];
  metadata?: MarketMetadata | null;
  metadata_hash?: string | null;
  metadata_uri?: string | null;
  refund_after: number;
  resolved: boolean;
  winning_outcome: number | null;
  yes_supply: number;
  no_supply: number;
  collateral: number;
  status?: string;
  volume?: number;
  trade_count?: number;
  traders?: number;
  last_price?: number | null;
  last_outcome?: number | null;
  history?: { t: number; yes: number }[];
  outcomes?: {
    index: number;
    price: number | null;
    volume: number;
    best_bid: number | null;
    best_ask: number | null;
    holders: number;
  }[];
  outcome_history?: { t: number; outcome: number; price: number }[];
  liquidity?: number;
  volume_24h?: number;
  holders?: number;
}

export interface ApiSettlement {
  market_id: string | null;
  condition_id: string;
  question: string | null;
  status: string;
  stage: string;
  created_at: string | null;
  close_at: number | null;
  refund_after: number | null;
  winning_outcome: number | null;
  creation_tx: string | null;
  creation_ledger: number | null;
  relay_tx: string | null;
  delivery_tx: string | null;
  resolve_tx: string | null;
  settled_via: "axelar" | "resolver" | null;
  error: string | null;
}

export interface ApiOrder {
  order_id: number;
  market_id: string;
  owner: string;
  outcome: number;
  side: number;
  price: number;
  original_amount: number;
  remaining: number;
  status: string;
  at: string | null;
}

export interface ApiTrade {
  id: string;
  market_id: string;
  outcome: number;
  price: number;
  amount: number;
  buyer: string | null;
  seller: string | null;
  tx_hash: string;
  ledger: number | null;
  event_id: number;
  at: string | null;
}

export interface ApiPosition {
  market_id: string;
  owner: string;
  outcomes?: Record<string, number>;
  yes: number;
  no: number;
  share_scale: number;
}

export interface ApiBookResponse {
  market: ApiMarket;
  status: string;
  price_scale: number;
  outcomes?: {
    outcome: number;
    bids: { price: number; amount: number }[];
    asks: { price: number; amount: number }[];
  }[];
  yes: { bids: { price: number; amount: number }[]; asks: { price: number; amount: number }[] };
  no: { bids: { price: number; amount: number }[]; asks: { price: number; amount: number }[] };
  last_trade: { price: number; amount: number; outcome: number } | null;
}

interface GammaTag {
  label?: string;
  slug?: string;
}

interface GammaMarket {
  conditionId?: string;
  question?: string;
  slug?: string;
  description?: string;
  outcomes?: string;
  outcomePrices?: string;
  volumeNum?: number;
  liquidityNum?: number;
  endDate?: string;
  negRisk?: boolean;
  tags?: GammaTag[];
  events?: { slug?: string }[];
}

const liveMetaCache = new Map<string, { at: number; market: Market }>();
const LIVE_META_TTL = 60_000;

function withTimeout(ms: number): AbortSignal {
  if (typeof AbortSignal.timeout === "function") return AbortSignal.timeout(ms);
  const controller = new AbortController();
  window.setTimeout(() => controller.abort(), ms);
  return controller.signal;
}

function safeMarketId(marketId: string): string {
  const clean = marketId.replace(/^0x/, "").toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(clean)) throw new Error("Invalid market id");
  return clean;
}

function safeOwner(owner: string): string {
  if (!/^[GC][A-Z2-7]{55}$/.test(owner)) throw new Error("Invalid Stellar address");
  return owner;
}

async function getJson<T>(path: string, timeout = 1800): Promise<T> {
  const res = await fetch(`${BASE}${path}`, { signal: withTimeout(timeout) });
  if (!res.ok) throw new Error(`${path} returned ${res.status}`);
  return (await res.json()) as T;
}

async function gammaJson<T>(path: string): Promise<T> {
  const res = await fetch(`${GAMMA_BASE}${path}`, { signal: withTimeout(4000) });
  if (!res.ok) throw new Error(`Gamma ${path} returned ${res.status}`);
  return (await res.json()) as T;
}

export async function fetchApiMarkets(): Promise<ApiMarket[]> {
  const data = await getJson<{ markets: ApiMarket[] }>("/markets");
  return data.markets;
}

export async function fetchApiMarket(marketId: string): Promise<ApiMarket> {
  return getJson<ApiMarket>(`/markets/${safeMarketId(marketId)}`);
}

export async function fetchSettlements(limit = 100, offset = 0): Promise<ApiSettlement[]> {
  const params = new URLSearchParams({
    limit: String(limit),
    offset: String(offset),
  });
  const data = await getJson<{ settlements: ApiSettlement[] }>(
    `/settlements?${params.toString()}`,
    5_000,
  );
  return data.settlements;
}

export async function fetchApiBook(marketId: string): Promise<ApiBookResponse> {
  return getJson<ApiBookResponse>(`/markets/${safeMarketId(marketId)}/book`);
}

export const STROOPS_PER_USDC = 10_000_000;
export const RAW_PRICE_PER_CENT = 100_000;

export function apiPriceToCents(raw: number): number {
  return raw / RAW_PRICE_PER_CENT;
}

export function apiSharesToUi(raw: number): number {
  return raw / STROOPS_PER_USDC;
}

export function apiBookToUi(api: ApiBookResponse): Book {
  const scale = api.price_scale || STROOPS_PER_USDC;
  const level = (row: { price: number; amount: number }) => ({
    price: row.price / RAW_PRICE_PER_CENT,
    amount: row.amount / scale,
  });
  return {
    outcomes: (api.outcomes ?? []).map((row) => ({
      outcome: row.outcome,
      bids: row.bids.map(level),
      asks: row.asks.map(level),
    })),
    yesBids: api.yes.bids.map(level),
    yesAsks: api.yes.asks.map(level),
    noBids: api.no.bids.map(level),
    noAsks: api.no.asks.map(level),
    lastTrade: api.last_trade
      ? {
          price: api.last_trade.price / RAW_PRICE_PER_CENT,
          amount: api.last_trade.amount / scale,
          outcome: api.last_trade.outcome,
        }
      : undefined,
  };
}

const CATEGORY_RULES: { category: MarketCategory; terms: string[] }[] = [
  {
    category: "Sports",
    terms: ["sports", "sport", "nfl", "nba", "nhl", "mlb", "ncaa", "football", "basketball", "baseball", "soccer", "tennis", "golf", "hockey", "ufc", "boxing", "olympics"],
  },
  {
    category: "Crypto",
    terms: ["crypto", "bitcoin", "btc", "ethereum", "eth", "solana", "sol", "xrp", "defi", "stablecoin", "blockchain"],
  },
  {
    category: "Economy",
    terms: ["economy", "economics", "fed", "federal reserve", "inflation", "stocks", "equities", "s&p", "nasdaq", "business", "finance", "recession"],
  },
  {
    category: "Tech",
    terms: ["tech", "technology", "ai", "artificial intelligence", "openai", "science", "space", "spacex", "nasa", "climate"],
  },
  {
    category: "Culture",
    terms: ["culture", "pop culture", "entertainment", "music", "movies", "film", "celebrity", "celebrities", "eurovision", "awards"],
  },
  {
    category: "Politics",
    terms: ["politics", "election", "elections", "trump", "biden", "congress", "senate", "president", "democrat", "republican", "policy"],
  },
  {
    category: "World",
    terms: ["world", "geopolitics", "global", "china", "russia", "ukraine", "israel", "iran", "europe", "middle east"],
  },
];

const CATEGORY_TONES: Record<MarketCategory, string> = {
  Trending: "#0f766e",
  Politics: "#1d4ed8",
  Sports: "#1d4ed8",
  Crypto: "#b45309",
  Economy: "#15803d",
  Tech: "#7c3aed",
  Culture: "#be123c",
  World: "#0f766e",
};

function categoryFor(tags: string[]): MarketCategory {
  const haystack = tags.join(" ").toLowerCase();
  const tokens = new Set(haystack.split(/[^a-z0-9]+/).filter(Boolean));
  return (
    CATEGORY_RULES.find((rule) =>
      rule.terms.some((term) =>
        term.includes("&") || term.includes(" ") ? haystack.includes(term) : tokens.has(term),
      ),
    )?.category ?? "Trending"
  );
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

function conditionIdFor(marketId: string): string {
  return marketId.startsWith("0x") ? marketId : `0x${marketId}`;
}

function markFor(title: string, category: MarketCategory): Market["mark"] {
  const ignored = new Set(["will", "the", "a", "an", "be", "is", "to", "of"]);
  const firstWord =
    title
      .replace(/[^a-zA-Z0-9 ]/g, "")
      .split(" ")
      .find((word) => word.length >= 2 && !ignored.has(word.toLowerCase())) ?? category;
  return {
    label: firstWord.slice(0, 3).toUpperCase(),
    tone: CATEGORY_TONES[category],
  };
}

export async function fetchGammaMarket(marketId: string): Promise<Market | null> {
  const cached = liveMetaCache.get(marketId);
  if (cached && Date.now() - cached.at < LIVE_META_TTL) return cached.market;

  const cid = conditionIdFor(marketId);
  const rows = await gammaJson<GammaMarket[]>(
    `/markets?condition_ids=${encodeURIComponent(cid)}&limit=1&include_tag=true`,
  );
  const row = rows.find((item) => item.conditionId?.toLowerCase() === cid.toLowerCase()) ?? rows[0];
  if (!row || !row.question) return null;

  const outcomes = parseJsonArray(row.outcomes);
  const prices = parseJsonArray(row.outcomePrices).map(Number);
  if (outcomes.length < 2 || outcomes.length > 32 || prices.length !== outcomes.length) return null;

  const tags = (row.tags ?? []).flatMap((tag) => [tag.label, tag.slug]).filter((tag): tag is string => Boolean(tag));
  const category = categoryFor(tags);
  const yes = Math.max(1, Math.min(99, Math.round(prices[0] * 100)));
  const end = row.endDate ? new Date(row.endDate) : null;
  const closeLabel = end
    ? end.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })
    : "Open";
  const slug = row.events?.[0]?.slug || row.slug;
  const market: Market = {
    id: marketId,
    title: row.question,
    shortTitle: row.question.length > 48 ? `${row.question.slice(0, 47)}…` : row.question,
    category,
    eyebrow: `${category === "Trending" ? "On-chain" : category} · Polymarket`,
    mark: markFor(row.question, category),
    closesAt: end?.toISOString() ?? new Date().toISOString(),
    closeLabel,
    volume: row.volumeNum ?? 0,
    liquidity: row.liquidityNum ?? 0,
    traders: 0,
    change: 0,
    yes,
    no: 100 - yes,
    sparkline: [],
    priceHistory: [],
    outcomes: outcomes.map((label, index) => ({
      label,
      price: Math.max(1, Math.min(99, Math.round(prices[index] * 100))),
      tone: index === 0 ? "yes" : index === 1 ? "no" : "neutral",
    })),
    outcomeCount: outcomes.length,
    supplies: [],
    description: row.description || "No description was published for this market.",
    resolution: "Resolves through Polymarket's official result and is relayed to Stellar via Axelar.",
    live: true,
    tags,
    sourceUrl: slug ? `https://polymarket.com/event/${slug}` : "https://polymarket.com",
  };

  liveMetaCache.set(marketId, { at: Date.now(), market });
  return market;
}

async function enrichApiMarket(api: ApiMarket): Promise<Market> {
  const meta = await fetchGammaMarket(api.market_id);
  if (!meta) {
    throw new Error(`Polymarket metadata is unavailable for ${api.market_id}`);
  }
  const history = api.history ?? [];
  const lastTradeCents = api.last_price !== null && api.last_price !== undefined
    ? apiPriceToCents(api.last_price)
    : null;
  const lastYes = lastTradeCents === null
    ? meta.yes
    : Math.max(1, Math.min(99, Math.round(api.last_outcome === 1 ? 100 - lastTradeCents : lastTradeCents)));
  const firstYes = history[0]?.yes ?? lastYes;
  const change = history.length > 1 ? lastYes - firstYes : 0;
  const closeAt = new Date(api.close_at * 1000);
  const outcomeCount = api.outcome_count ?? meta.outcomes.length;
  const liveOutcomes = api.outcomes ?? [];
  const outcomes = meta.outcomes.slice(0, outcomeCount).map((outcome, index) => {
    const live = liveOutcomes.find((row) => row.index === index);
    return {
      ...outcome,
      price: live?.price
        ? Math.max(1, Math.min(99, Math.round(apiPriceToCents(live.price))))
        : index === 0
          ? lastYes
          : index === 1
            ? 100 - lastYes
            : outcome.price,
      tone: index === 0 ? "yes" as const : index === 1 ? "no" as const : "neutral" as const,
    };
  });
  return {
    ...meta,
    closesAt: closeAt.toISOString(),
    closeLabel: closeAt.toLocaleDateString("en-US", {
      month: "short",
      day: "numeric",
      year: "numeric",
    }),
    volume: api.volume ?? meta.volume,
    liquidity: meta.liquidity,
    traders: api.traders ?? 0,
    tradeCount: api.trade_count ?? history.length,
    yes: lastYes,
    no: outcomes[1]?.price ?? 100 - lastYes,
    change,
    sparkline: history.map((point) => point.yes),
    priceHistory: history,
    outcomes,
    outcomeCount,
    supplies: (api.supplies ?? []).map(apiSharesToUi),
    metadata: api.metadata ?? null,
    status: api.status,
    resolved: api.resolved,
    winningOutcome: api.winning_outcome,
    live: api.status === "open" && !api.resolved,
  };
}

export async function fetchLiveMarkets(limit = 9): Promise<{ markets: Market[]; total: number }> {
  const rows = await fetchApiMarkets();
  const settled = await Promise.allSettled(
    rows.slice(0, limit).map((row) => enrichApiMarket(row))
  );
  const markets = settled.flatMap((result) =>
    result.status === "fulfilled" ? [result.value] : []
  );
  if (rows.length > 0 && markets.length === 0) {
    const firstError = settled.find((result) => result.status === "rejected");
    throw firstError && firstError.status === "rejected"
      ? firstError.reason
      : new Error("Could not load market metadata");
  }
  return { markets, total: rows.length };
}

export async function fetchLiveMarket(marketId: string): Promise<Market> {
  return enrichApiMarket(await fetchApiMarket(marketId));
}

export async function fetchMarketOrders(
  marketId: string,
  options: { owner?: string; status?: "open" | "filled" | "all"; limit?: number } = {},
): Promise<OpenOrder[]> {
  const params = new URLSearchParams();
  if (options.owner) params.set("owner", options.owner);
  if (options.status) params.set("status", options.status);
  params.set("limit", String(options.limit ?? 100));
  const data = await getJson<{ orders: ApiOrder[] }>(
    `/markets/${safeMarketId(marketId)}/orders?${params.toString()}`,
    5_000,
  );
  return data.orders.map((order) => ({
    orderId: order.order_id,
    marketId: order.market_id,
    owner: order.owner,
    outcome: order.outcome,
    side: order.side === 1 ? 1 : 0,
    price: apiPriceToCents(order.price),
    originalAmount: apiSharesToUi(order.original_amount),
    remaining: apiSharesToUi(order.remaining),
    status: order.status,
    at: order.at,
  }));
}

export async function fetchMarketPosition(
  marketId: string,
  owner: string,
): Promise<Position> {
  const data = await getJson<ApiPosition>(
    `/positions/${safeMarketId(marketId)}/${encodeURIComponent(safeOwner(owner))}`,
    5_000,
  );
  return {
    marketId: data.market_id,
    owner: data.owner,
    outcomes: Object.fromEntries(
      Object.entries(data.outcomes ?? { "0": data.yes, "1": data.no }).map(([key, value]) => [
        key,
        apiSharesToUi(value),
      ]),
    ),
    yes: apiSharesToUi(data.yes),
    no: apiSharesToUi(data.no),
  };
}

function tradeToActivity(trade: ApiTrade): Activity {
  return {
    id: trade.id,
    marketId: trade.market_id,
    side: trade.outcome === 0 ? "YES" : trade.outcome === 1 ? "NO" : `OUTCOME ${trade.outcome + 1}`,
    price: apiPriceToCents(trade.price),
    amount: apiSharesToUi(trade.amount),
    buyer: trade.buyer,
    seller: trade.seller,
    at: trade.at,
    txHash: trade.tx_hash,
  };
}

export async function fetchMarketActivity(
  marketId: string,
  limit = 50,
): Promise<Activity[]> {
  const data = await getJson<{ trades: ApiTrade[] }>(
    `/markets/${safeMarketId(marketId)}/activity?limit=${limit}`,
    5_000,
  );
  return data.trades.map(tradeToActivity);
}

export async function fetchRecentTrades(limit = 30): Promise<Activity[]> {
  const data = await getJson<{ trades: ApiTrade[] }>(`/trades/recent?limit=${limit}`, 5_000);
  return data.trades.map(tradeToActivity);
}

export interface CuratorCandidate {
  condition_id: string;
  question: string;
  outcomes: { label: string; price: number | null }[];
  end_date: string;
  close_at: number;
  refund_after: number;
  eligible: boolean;
  reason: string | null;
  source_url: string;
  volume: number;
  liquidity: number;
  neg_risk: boolean;
  active: boolean;
  closed: boolean;
  version: string;
  already_indexed: boolean;
  market_status?: string;
}

export interface CuratorPreview {
  reference: string;
  candidates: CuratorCandidate[];
}

export interface CuratorRequest {
  condition_id: string;
  question: string;
  status: string;
  note: string | null;
  close_at: number | null;
  refund_after: number | null;
  stellar_tx: string | null;
  relay_tx: string | null;
  error: string | null;
  created_at: string | null;
  updated_at: string | null;
  already_indexed?: boolean;
  market_status?: string | null;
}

export interface CuratorSubmitResponse {
  condition_id: string;
  question: string;
  status: string;
  market_id: string | null;
  market_status?: string;
  close_at?: number | null;
  refund_after?: number | null;
}

async function postJson<T>(path: string, body: unknown, timeout = 20_000): Promise<T> {
  const res = await fetch(`${BASE}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal: withTimeout(timeout),
  });
  const payload = (await res.json().catch(() => null)) as { detail?: unknown } | null;
  if (!res.ok) {
    const detail = payload?.detail;
    throw new Error(
      typeof detail === "string"
        ? detail
        : Array.isArray(detail)
          ? detail.map((item) => (typeof item === "object" && item && "msg" in item ? String(item.msg) : String(item))).join(", ")
          : `${path} returned ${res.status}`,
    );
  }
  return payload as T;
}

export function previewCuratorReference(reference: string): Promise<CuratorPreview> {
  return postJson<CuratorPreview>("/curator/preview", { reference });
}

export function submitCuratorRequest(conditionId: string, note?: string): Promise<CuratorSubmitResponse> {
  return postJson<CuratorSubmitResponse>("/curator/requests", {
    condition_id: conditionId,
    note: note?.trim() || null,
  });
}

export function fetchCuratorRequest(conditionId: string): Promise<CuratorRequest> {
  return getJson<CuratorRequest>(`/curator/requests/${encodeURIComponent(conditionId)}`, 5_000);
}
