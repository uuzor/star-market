import type { Book, Market, MarketCategory } from "../types";

const BASE = (import.meta.env.VITE_API_BASE_URL as string | undefined)?.replace(/\/$/, "") || "/api";
const GAMMA_BASE = (import.meta.env.VITE_GAMMA_API_URL as string | undefined)?.replace(/\/$/, "") || "https://gamma-api.polymarket.com";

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
  return getJson<ApiMarket>(`/markets/${marketId}`);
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

async function fetchGammaMarket(marketId: string): Promise<Market | null> {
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
  if (outcomes.length !== 2 || prices.length !== 2) return null;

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
    sparkline: [yes, yes, yes, yes, yes, yes, yes, yes, yes, yes, yes],
    outcomes: outcomes.map((label, index) => ({
      label,
      price: Math.max(1, Math.min(99, Math.round(prices[index] * 100))),
      tone: index === 0 ? "yes" : "no",
    })),
    description: row.description || "Live on-chain market indexed from the Stellar CLOB.",
    resolution: "Resolves through Polymarket's official result and is relayed to Stellar via Axelar.",
    live: true,
    tags,
    sourceUrl: slug ? `https://polymarket.com/event/${slug}` : "https://polymarket.com",
  };

  liveMetaCache.set(marketId, { at: Date.now(), market });
  return market;
}

function fallbackMarket(api: ApiMarket): Market {
  const total = api.yes_supply + api.no_supply;
  const yes = total ? Math.round((api.yes_supply / total) * 100) : 50;
  const end = new Date(api.close_at * 1000);
  return {
    id: api.market_id,
    title: `On-chain CLOB market ${api.market_id.slice(0, 8)}…`,
    shortTitle: `CLOB ${api.market_id.slice(0, 6)}…${api.market_id.slice(-4)}`,
    category: "Trending",
    eyebrow: "On-chain · Stellar CLOB",
    mark: { label: "CLOB", tone: "#0f766e" },
    closesAt: end.toISOString(),
    closeLabel: end.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }),
    volume: api.collateral / 10_000_000,
    liquidity: api.collateral / 10_000_000,
    traders: 0,
    change: 0,
    yes,
    no: 100 - yes,
    sparkline: Array(11).fill(yes),
    outcomes: [
      { label: "Yes", price: yes, tone: "yes" },
      { label: "No", price: 100 - yes, tone: "no" },
    ],
    description: "Live on-chain market indexed from the Stellar CLOB.",
    resolution: "Resolves through the market's registered resolver and the result relay.",
    live: true,
    tags: ["On-chain"],
  };
}

async function enrichApiMarket(api: ApiMarket): Promise<Market> {
  try {
    return (await fetchGammaMarket(api.market_id)) ?? fallbackMarket(api);
  } catch {
    return fallbackMarket(api);
  }
}

export async function fetchLiveMarkets(limit = 9): Promise<{ markets: Market[]; total: number }> {
  const rows = await fetchApiMarkets();
  return {
    markets: await Promise.all(rows.slice(0, limit).map(enrichApiMarket)),
    total: rows.length,
  };
}

export async function fetchLiveMarket(marketId: string): Promise<Market | null> {
  try {
    const api = await fetchApiMarket(marketId);
    return enrichApiMarket(api);
  } catch {
    return null;
  }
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
