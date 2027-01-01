export const STROOPS_PER_USDC = 10_000_000;
export const RAW_PRICE_PER_CENT = 100_000;

const BASE = (import.meta.env.VITE_API_BASE_URL as string | undefined)?.replace(/\/$/, '') || '/api';
const GAMMA_BASE =
  (import.meta.env.VITE_GAMMA_API_URL as string | undefined)?.replace(/\/$/, '') ||
  'https://gamma-api.polymarket.com';
const DATA_API_BASE =
  (import.meta.env.VITE_DATA_API_URL as string | undefined)?.replace(/\/$/, '') ||
  'https://data-api.polymarket.com';

export interface ApiMarketOutcome {
  index: number;
  price: number | null;
  last_trade_at: string | null;
  volume: number;
  best_bid: number | null;
  best_ask: number | null;
  holders: number;
}

export interface ApiMarketMetadata {
  condition_id: string;
  metadata_hash: string | null;
  metadata_uri: string | null;
  title: string | null;
  slug: string | null;
  description: string | null;
  category: string | null;
  tags: string[];
  outcomes: string[];
  image_url: string | null;
  icon_url: string | null;
  source_url: string | null;
  resolution_source: string | null;
  end_time: number | null;
}

export interface ApiMarket {
  market_id: string;
  outcome_count: number;
  close_at: number;
  end_time: number;
  refund_after: number;
  resolved: boolean;
  paused: boolean;
  winning_outcome: number | null;
  supplies: number[];
  yes_supply: number;
  no_supply: number;
  collateral: number;
  metadata_hash: string | null;
  metadata_uri: string | null;
  metadata?: ApiMarketMetadata | null;
  status?: string;
  volume?: number;
  volume_total?: number;
  volume_24h?: number;
  complete_set_volume?: number;
  trade_count?: number;
  traders?: number;
  holders?: number;
  liquidity?: number;
  bid_depth?: number;
  ask_depth?: number;
  open_interest?: number;
  last_price?: number | null;
  last_outcome?: number | null;
  outcomes?: ApiMarketOutcome[];
  history?: { t: number; yes: number }[];
  outcome_history?: { t: number; outcome: number; price: number }[];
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
  message_id: string | null;
  execution_tx: string | null;
  delivery_tx: string | null;
  resolve_tx: string | null;
  settled_via: 'axelar' | 'resolver' | null;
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
  buy_order_id: number;
  sell_order_id: number;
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

export interface ApiHolder {
  owner: string;
  outcome: number;
  balance: number;
}

export interface GammaTag {
  label?: string;
  slug?: string;
}

export interface GammaMarket {
  conditionId?: string;
  question?: string;
  slug?: string;
  description?: string;
  outcomes?: string;
  outcomePrices?: string;
  clobTokenIds?: string;
  image?: string;
  icon?: string;
  tags?: GammaTag[];
  events?: {
    slug?: string;
    commentCount?: number;
    volume24hr?: number;
    openInterest?: number;
    liquidity?: number;
    featured?: boolean;
    new?: boolean;
  }[];
  volume?: number;
  volumeNum?: number;
  volume24hr?: number;
  liquidity?: number;
  liquidityNum?: number;
  endDate?: string;
  createdAt?: string;
  startDate?: string;
  resolutionSource?: string;
  negRisk?: boolean;
  negRiskOther?: boolean;
  version?: string;
  active?: boolean;
  closed?: boolean;
  archived?: boolean;
  featured?: boolean;
  new?: boolean;
  bestBid?: number;
  bestAsk?: number;
  lastTradePrice?: number;
  spread?: number;
  oneDayPriceChange?: number;
  rewardsMaxSpread?: number;
  rewardsMinSize?: number;
  acceptingOrders?: boolean;
}

const liveMetaCache = new Map<string, { at: number; market: GammaMarket | null }>();
const LIVE_META_TTL = 60_000;
const liveHistoryCache = new Map<string, { at: number; series: ReferenceHistorySeries[] | null }>();

export interface ReferenceHistoryPoint {
  t: number;
  price: number;
}

export interface ReferenceHistorySeries {
  tokenId: string;
  points: ReferenceHistoryPoint[];
}

function parseStringArray(value?: string): string[] {
  if (!value) return [];
  try {
    const parsed = JSON.parse(value) as unknown;
    return Array.isArray(parsed) ? parsed.map(String) : [];
  } catch {
    return [];
  }
}

function withTimeout(ms: number): AbortSignal {
  if (typeof AbortSignal.timeout === 'function') return AbortSignal.timeout(ms);
  const controller = new AbortController();
  window.setTimeout(() => controller.abort(), ms);
  return controller.signal;
}

export function safeMarketId(marketId: string): string {
  const clean = marketId.replace(/^0x/, '').toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(clean)) throw new Error('Invalid market id');
  return clean;
}

export function safeOwner(owner: string): string {
  if (!/^[GC][A-Z2-7]{55}$/.test(owner)) throw new Error('Invalid Stellar address');
  return owner;
}

async function getJson<T>(path: string, timeout = 1_800): Promise<T> {
  const res = await fetch(`${BASE}${path}`, { signal: withTimeout(timeout) });
  if (!res.ok) throw new Error(`${path} returned ${res.status}`);
  return (await res.json()) as T;
}

async function gammaJson<T>(query: URLSearchParams): Promise<T> {
  const res = await fetch(`${GAMMA_BASE}/markets?${query.toString()}`, {
    signal: withTimeout(4_000),
  });
  if (!res.ok) throw new Error(`Gamma /markets returned ${res.status}`);
  return (await res.json()) as T;
}

export async function fetchApiMarkets(
  limit = 200,
  includeLegacy = false,
): Promise<ApiMarket[]> {
  const suffix = includeLegacy ? '&include_legacy=true' : '';
  const data = await getJson<{ markets: ApiMarket[] }>(`/markets?limit=${limit}${suffix}`);
  return data.markets;
}

export async function fetchApiMarket(marketId: string): Promise<ApiMarket> {
  return getJson<ApiMarket>(`/markets/${safeMarketId(marketId)}`);
}

export async function fetchApiBook(marketId: string): Promise<ApiBookResponse> {
  return getJson<ApiBookResponse>(`/markets/${safeMarketId(marketId)}/book`);
}

export async function fetchMarketOrders(
  marketId: string,
  options: { owner?: string; status?: 'open' | 'filled' | 'all'; limit?: number } = {},
): Promise<ApiOrder[]> {
  const params = new URLSearchParams();
  if (options.owner) params.set('owner', options.owner);
  if (options.status) params.set('status', options.status);
  params.set('limit', String(options.limit ?? 100));
  const data = await getJson<{ orders: ApiOrder[] }>(
    `/markets/${safeMarketId(marketId)}/orders?${params.toString()}`,
    5_000,
  );
  return data.orders;
}

export async function fetchMarketPosition(marketId: string, owner: string): Promise<ApiPosition> {
  return getJson<ApiPosition>(
    `/positions/${safeMarketId(marketId)}/${encodeURIComponent(safeOwner(owner))}`,
    5_000,
  );
}

export async function fetchMarketActivity(marketId: string, limit = 100): Promise<ApiTrade[]> {
  const data = await getJson<{ trades: ApiTrade[] }>(
    `/markets/${safeMarketId(marketId)}/activity?limit=${limit}`,
    5_000,
  );
  return data.trades;
}

export async function fetchRecentTrades(limit = 50): Promise<ApiTrade[]> {
  const data = await getJson<{ trades: ApiTrade[] }>(`/trades/recent?limit=${limit}`, 5_000);
  return data.trades;
}

export async function fetchMarketHolders(marketId: string, limit = 100): Promise<ApiHolder[]> {
  const data = await getJson<{ holders: ApiHolder[] }>(
    `/markets/${safeMarketId(marketId)}/holders?limit=${limit}`,
    5_000,
  );
  return data.holders;
}

export async function fetchSettlements(limit = 100, offset = 0): Promise<ApiSettlement[]> {
  const params = new URLSearchParams({ limit: String(limit), offset: String(offset) });
  const data = await getJson<{ settlements: ApiSettlement[] }>(
    `/settlements?${params.toString()}`,
    5_000,
  );
  return data.settlements;
}

export async function fetchGammaMarket(marketId: string): Promise<GammaMarket | null> {
  const cached = liveMetaCache.get(marketId);
  if (cached && Date.now() - cached.at < LIVE_META_TTL) return cached.market;

  const cid = marketId.startsWith('0x') ? marketId : `0x${marketId}`;
  const query = new URLSearchParams({
    condition_ids: cid,
    limit: '1',
    include_tag: 'true',
  });
  const rows = await gammaJson<GammaMarket[]>(query);
  const row =
    rows.find((item) => item.conditionId?.toLowerCase() === cid.toLowerCase()) ?? null;
  liveMetaCache.set(marketId, { at: Date.now(), market: row });
  return row;
}

export async function fetchGammaHistory(market: GammaMarket | null): Promise<ReferenceHistorySeries[] | null> {
  if (!market) return null;
  const tokens = parseStringArray(market.clobTokenIds);
  if (tokens.length === 0) return null;
  const binary = tokens.length === 2;
  const targets = (binary ? [tokens[0]] : tokens.slice(0, 4));
  const cacheKey = market.conditionId ?? tokens[0];
  const cached = liveHistoryCache.get(cacheKey);
  if (cached && Date.now() - cached.at < LIVE_META_TTL) return cached.series;

  const read = async (tokenId: string, interval: string, bucketSeconds: number) => {
    const query = new URLSearchParams({ tokenId, interval, bucketSeconds: String(bucketSeconds) });
    const res = await fetch(`${DATA_API_BASE}/v2/prices-history?${query.toString()}`, {
      signal: withTimeout(5_000),
    });
    if (!res.ok) throw new Error(`Polymarket history returned ${res.status}`);
    const body = (await res.json()) as {
      data?: { timestamp: number; price: number; resolution_seconds?: number }[];
    };
    return (body.data ?? [])
      .filter((row) => Number.isFinite(row.timestamp) && Number.isFinite(row.price))
      .map((row) => ({ t: row.timestamp, price: row.price }));
  };

  const series = await Promise.all(
    targets.map(async (tokenId) => {
      const recent = await read(tokenId, '1w', 300);
      if (!binary) return { tokenId, points: recent };
      const history = await read(tokenId, 'max', 3_600);
      const points = new Map<number, number>();
      for (const row of history) points.set(row.t, row.price);
      for (const row of recent) points.set(row.t, row.price);
      return {
        tokenId,
        points: [...points.entries()]
          .map(([t, price]) => ({ t, price }))
          .sort((a, b) => a.t - b.t),
      };
    }),
  );

  liveHistoryCache.set(cacheKey, { at: Date.now(), series });
  return series;
}

export async function fetchAvailableGammaMarkets(limit = 100): Promise<GammaMarket[]> {
  const query = new URLSearchParams({
    active: 'true',
    closed: 'false',
    limit: String(limit),
    order: 'volume24hr',
    ascending: 'false',
    include_tag: 'true',
  });
  const rows = await gammaJson<GammaMarket[]>(query);
  if (!Array.isArray(rows)) return [];
  return rows.filter((row) => Boolean(row?.conditionId && row?.question));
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
  testnet_only?: boolean;
}

export interface CuratorPreview {
  reference: string;
  testnet_mode?: boolean;
  candidates: CuratorCandidate[];
}

export interface ApiHealth {
  status: string;
  testnet_mirror?: boolean;
}

export interface CuratorRequest {
  condition_id: string;
  question: string;
  market_id?: string | null;
  status: string;
  note: string | null;
  close_at: number | null;
  refund_after: number | null;
  stellar_tx: string | null;
  relay_tx: string | null;
  message_id?: string | null;
  execution_tx?: string | null;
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
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: withTimeout(timeout),
  });
  const payload = (await res.json().catch(() => null)) as { detail?: unknown } | null;
  if (!res.ok) {
    const detail = payload?.detail;
    throw new Error(
      typeof detail === 'string'
        ? detail
        : Array.isArray(detail)
          ? detail
              .map((item) =>
                typeof item === 'object' && item && 'msg' in item ? String(item.msg) : String(item),
              )
              .join(', ')
          : `${path} returned ${res.status}`,
    );
  }
  return payload as T;
}

export function fetchHealth(): Promise<ApiHealth> {
  return getJson<ApiHealth>('/health', 3_000);
}

export function previewCuratorReference(reference: string): Promise<CuratorPreview> {
  return postJson<CuratorPreview>('/curator/preview', { reference });
}

export function submitCuratorRequest(
  conditionId: string,
  note?: string,
): Promise<CuratorSubmitResponse> {
  return postJson<CuratorSubmitResponse>('/curator/requests', {
    condition_id: conditionId,
    note: note?.trim() || null,
  });
}

export function fetchCuratorRequest(conditionId: string): Promise<CuratorRequest> {
  return getJson<CuratorRequest>(`/curator/requests/${encodeURIComponent(conditionId)}`, 5_000);
}

export function apiPriceToCents(raw: number | null | undefined): number | null {
  if (raw === null || raw === undefined) return null;
  return raw / RAW_PRICE_PER_CENT;
}

export function apiSharesToUi(raw: number | null | undefined): number {
  return (raw ?? 0) / STROOPS_PER_USDC;
}
