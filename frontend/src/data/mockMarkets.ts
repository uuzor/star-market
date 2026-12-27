import type {
  HistoryPoint,
  LeaderboardEntry,
  Market,
  MarketCategory,
  OpenOrder,
  OrderBook,
  Position,
  Timeframe,
  TradeActivity,
} from '../types';

export const CATEGORIES: MarketCategory[] = [
  'Trending',
  'Breaking',
  'New',
  'Politics',
  'Sports',
  'Crypto',
  'Finance',
  'Geopolitics',
  'Earnings',
  'Tech',
  'Culture',
  'World',
  'Economy',
  'Climate & Science',
  'Elections',
];

export const SUB_TOPICS = [
  'All',
  'Fed',
  'Bitcoin',
  'AI',
  'SpaceX',
  'Tariffs',
  'Football',
  'Ethereum',
  'Midterms',
  'Oil',
  'Earnings',
  'Semiconductors',
];

// Deterministic pseudo-random helper so charts stay crisp and stable on reload
function seeded(seed: number): () => number {
  let s = seed % 2147483647;
  if (s <= 0) s += 2147483646;
  return () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };
}

function buildHistory(
  seed: number,
  outcomes: { id: string; probability: number; change24h: number }[],
): Record<Timeframe, HistoryPoint[]> {
  const rng = seeded(seed);
  const now = new Date('2026-12-26T12:00:00Z').getTime();

  const configs: { tf: Timeframe; points: number; stepMs: number; vol: number; mode: 'time' | 'day' | 'month' }[] = [
    { tf: '1H', points: 24, stepMs: 2.5 * 60_000, vol: 1.1, mode: 'time' },
    { tf: '6H', points: 24, stepMs: 15 * 60_000, vol: 1.8, mode: 'time' },
    { tf: '1D', points: 25, stepMs: 60 * 60_000, vol: 2.8, mode: 'time' },
    { tf: '1W', points: 28, stepMs: 6 * 3600_000, vol: 4.5, mode: 'day' },
    { tf: '1M', points: 30, stepMs: 24 * 3600_000, vol: 6.5, mode: 'day' },
    { tf: 'ALL', points: 32, stepMs: 5 * 24 * 3600_000, vol: 9.0, mode: 'month' },
  ];

  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const result = {} as Record<Timeframe, HistoryPoint[]>;

  for (const cfg of configs) {
    const series: Record<string, number[]> = {};
    for (const out of outcomes) {
      const target = out.probability;
      const startOffset =
        cfg.tf === '1D'
          ? -out.change24h
          : (rng() - 0.5) * cfg.vol * 2.4;
      const start = Math.max(2, Math.min(98, target + startOffset));
      const pts: number[] = [];
      let cur = start;
      for (let i = 0; i < cfg.points; i++) {
        if (i === cfg.points - 1) {
          cur = target;
        } else {
          const progress = i / (cfg.points - 1);
          const pull = (target - cur) * (0.08 + progress * 0.14);
          const noise = (rng() - 0.5) * cfg.vol * (1 - progress * 0.35);
          cur = Math.max(1, Math.min(99, cur + pull + noise));
        }
        pts.push(Number(cur.toFixed(1)));
      }
      series[out.id] = pts;
    }

    const historyPoints: HistoryPoint[] = [];
    for (let i = 0; i < cfg.points; i++) {
      const time = now - (cfg.points - 1 - i) * cfg.stepMs;
      const d = new Date(time);
      let label: string;
      if (cfg.mode === 'time') {
        const hh = d.getUTCHours().toString().padStart(2, '0');
        const mm = d.getUTCMinutes().toString().padStart(2, '0');
        label = `${hh}:${mm}`;
      } else if (cfg.mode === 'day') {
        label = `${months[d.getUTCMonth()]} ${d.getUTCDate()}`;
      } else {
        label = `${months[d.getUTCMonth()]} ${d.getUTCDate()}`;
      }

      const values: Record<string, number> = {};
      for (const out of outcomes) {
        values[out.id] = series[out.id][i];
      }
      historyPoints.push({ time, label, values });
    }
    result[cfg.tf] = historyPoints;
  }

  return result;
}

export function buildOrderBook(probability: number, side: 'Yes' | 'No', seed = 42): OrderBook {
  const rng = seeded(seed + Math.round(probability * 10) + (side === 'Yes' ? 7 : 13));
  const mid = Math.max(3, Math.min(97, side === 'Yes' ? Math.round(probability) : Math.round(100 - probability)));
  const spread = mid >= 15 && mid <= 85 ? 1 : 1;
  const bestAsk = Math.min(99, mid + (rng() > 0.5 ? 1 : 0));
  const bestBid = Math.max(1, bestAsk - spread);

  const asksRaw = [];
  let askCum = 0;
  for (let i = 0; i < 6; i++) {
    const price = bestAsk + i;
    if (price > 99) break;
    const shares = Math.round((850 + rng() * 11500) * (1 + i * 0.25));
    askCum += (shares * price) / 100;
    asksRaw.push({ price, shares, total: Math.round(askCum) });
  }
  const asks = [...asksRaw].reverse();

  const bids = [];
  let bidCum = 0;
  for (let i = 0; i < 6; i++) {
    const price = bestBid - i;
    if (price < 1) break;
    const shares = Math.round((900 + rng() * 12400) * (1 + i * 0.22));
    bidCum += (shares * price) / 100;
    bids.push({ price, shares, total: Math.round(bidCum) });
  }

  return {
    asks,
    bids,
    spread: Math.max(1, bestAsk - bestBid),
    lastPrice: mid,
  };
}

const IMG_FED = '/src/assets/images/market_fed_reserve_1798315662029.jpg';
const IMG_BTC = '/src/assets/images/market_bitcoin_gold_1798315662692.jpg';
const IMG_CAPITOL = '/src/assets/images/market_us_capitol_1798315663033.jpg';
const IMG_AI = '/src/assets/images/market_ai_chip_1798315663130.jpg';
const IMG_UCL = '/src/assets/images/market_champions_league_1798315663664.jpg';
const IMG_ROCKET = '/src/assets/images/market_space_launch_1798315664844.jpg';

const SAMPLE_COMMENTS = [
  {
    id: 'c1',
    author: 'MarcoDeFi',
    handle: '@marcodefi',
    avatarBg: '#1652F0',
    initials: 'MD',
    position: { side: 'Yes' as const, shares: 4200 },
    body: 'Forward curve and recent speeches point pretty clearly in this direction. Spread has tightened considerably over the last 48 hours.',
    timestamp: '18m ago',
    likes: 24,
  },
  {
    id: 'c2',
    author: 'Claire Quant',
    handle: '@clairequant',
    avatarBg: '#0F9D58',
    initials: 'CQ',
    position: { side: 'No' as const, shares: 1850 },
    body: 'Feels slightly overpriced above 65¢ given the headline risk heading into next month. Keeping a small limit ladder on No.',
    timestamp: '1h ago',
    likes: 15,
  },
  {
    id: 'c3',
    author: 'kyle.eth',
    handle: '@kyleeth',
    avatarBg: '#7C3AED',
    initials: 'KE',
    body: 'Read the resolution rules carefully — it settles off the official release date, not preliminary estimates.',
    timestamp: '3h ago',
    likes: 31,
  },
  {
    id: 'c4',
    author: 'SoniaMacro',
    handle: '@soniamacro',
    avatarBg: '#D97706',
    initials: 'SM',
    position: { side: 'Yes' as const, shares: 610 },
    body: 'Volume picked up sharply after the open. Institutional desks are hedging through this contract instead of short-dated options.',
    timestamp: '5h ago',
    likes: 9,
  },
];

const SAMPLE_HOLDERS = [
  { rank: 1, trader: 'Theo_Alpha', avatarBg: '#0F172A', initials: 'TA', side: 'Yes' as const, shares: 284500, avgPrice: 54, value: 182080 },
  { rank: 2, trader: 'MeridianBook', avatarBg: '#1652F0', initials: 'MB', side: 'Yes' as const, shares: 192300, avgPrice: 59, value: 123072 },
  { rank: 3, trader: 'NorthstarVol', avatarBg: '#DC3545', initials: 'NV', side: 'No' as const, shares: 168900, avgPrice: 39, value: 60804 },
  { rank: 4, trader: 'LumenArb', avatarBg: '#0F9D58', initials: 'LA', side: 'Yes' as const, shares: 121400, avgPrice: 61, value: 77696 },
  { rank: 5, trader: 'DeltaHedge', avatarBg: '#7C3AED', initials: 'DH', side: 'No' as const, shares: 94200, avgPrice: 42, value: 33912 },
  { rank: 6, trader: 'KiteCapital', avatarBg: '#D97706', initials: 'KC', side: 'Yes' as const, shares: 78600, avgPrice: 51, value: 50304 },
];

export const INITIAL_MARKETS: Market[] = [
  {
    id: 'fed-decision-jan-2027',
    slug: 'fed-decision-january-2027',
    title: 'Fed decision in January?',
    category: 'Economy',
    tags: ['Fed', 'Finance', 'Economy', 'Trending', 'Breaking'],
    type: 'multi',
    imageUrl: IMG_FED,
    volumeTotal: 184_200_000,
    volume24h: 12_400_000,
    liquidity: 4_850_000,
    endDate: 'Jan 27, 2027',
    cadence: 'Jan 2027',
    createdAt: '2026-09-12',
    featured: true,
    breaking: true,
    commentCount: 412,
    rewardDailyPool: 3500,
    rewardMaxSpread: 3,
    rewardMinShares: 100,
    outcomes: [
      { id: 'cut-25', label: '25 bps decrease', shortLabel: '25 bps cut', probability: 62, change24h: 4.5, volume: 78_400_000, color: '#1652F0' },
      { id: 'no-change', label: 'No change', shortLabel: 'Hold', probability: 31, change24h: -3.2, volume: 64_100_000, color: '#0F9D58' },
      { id: 'cut-50', label: '50+ bps decrease', shortLabel: '50+ bps cut', probability: 6, change24h: -1.1, volume: 32_900_000, color: '#D97706' },
      { id: 'hike-25', label: '25+ bps increase', shortLabel: '25+ bps hike', probability: 1, change24h: -0.2, volume: 8_800_000, color: '#DC3545' },
    ],
    rules: 'This market resolves according to the target range for the federal funds rate announced by the Federal Open Market Committee following its scheduled January 2027 meeting. Any emergency inter-meeting adjustment does not qualify.',
    resolutionSource: 'Federal Reserve Official Press Release',
    history: buildHistory(101, [
      { id: 'cut-25', probability: 62, change24h: 4.5 },
      { id: 'no-change', probability: 31, change24h: -3.2 },
      { id: 'cut-50', probability: 6, change24h: -1.1 },
      { id: 'hike-25', probability: 1, change24h: -0.2 },
    ]),
    comments: SAMPLE_COMMENTS,
    holders: SAMPLE_HOLDERS,
  },
  {
    id: 'bitcoin-150k-2027',
    slug: 'will-bitcoin-hit-150k-before-july-2027',
    title: 'Bitcoin above $150,000 before July 2027?',
    category: 'Crypto',
    tags: ['Bitcoin', 'Crypto', 'Finance', 'Trending'],
    type: 'binary',
    imageUrl: IMG_BTC,
    volumeTotal: 96_800_000,
    volume24h: 6_900_000,
    liquidity: 2_620_000,
    endDate: 'Jun 30, 2027',
    cadence: 'Q2 2027',
    createdAt: '2026-08-20',
    breaking: true,
    commentCount: 689,
    rewardDailyPool: 2800,
    rewardMaxSpread: 3,
    rewardMinShares: 50,
    outcomes: [
      { id: 'yes', label: 'Yes', probability: 44, change24h: 3.1, volume: 96_800_000, color: '#0F9D58' },
    ],
    rules: 'This market resolves to "Yes" if the BTC/USDT 1-minute candle high on Binance reaches or exceeds $150,000.00 at any time prior to June 30, 2027 at 11:59 PM ET. Otherwise, it resolves to "No".',
    resolutionSource: 'Binance BTC/USDT Spot Index',
    history: buildHistory(202, [{ id: 'yes', probability: 44, change24h: 3.1 }]),
    comments: SAMPLE_COMMENTS,
    holders: SAMPLE_HOLDERS,
  },
  {
    id: 'best-ai-model-q1-2027',
    slug: 'best-ai-model-march-2027',
    title: 'Which company has the #1 AI model at end of Q1 2027?',
    category: 'Tech',
    tags: ['AI', 'Tech', 'Trending', 'Breaking'],
    type: 'multi',
    imageUrl: IMG_AI,
    volumeTotal: 54_300_000,
    volume24h: 4_120_000,
    liquidity: 1_940_000,
    endDate: 'Mar 31, 2027',
    cadence: 'Q1 2027',
    createdAt: '2026-10-03',
    commentCount: 318,
    rewardDailyPool: 2100,
    rewardMaxSpread: 4,
    rewardMinShares: 50,
    outcomes: [
      { id: 'google', label: 'Google', probability: 46, change24h: 6.2, volume: 21_200_000, color: '#1652F0' },
      { id: 'openai', label: 'OpenAI', probability: 34, change24h: -2.8, volume: 18_400_000, color: '#0F9D58' },
      { id: 'anthropic', label: 'Anthropic', probability: 15, change24h: -1.9, volume: 11_100_000, color: '#D97706' },
      { id: 'other', label: 'Meta / Other', probability: 5, change24h: -1.5, volume: 3_600_000, color: '#64748B' },
    ],
    rules: 'Resolves to the laboratory whose flagship model holds the #1 overall Arena Score on the public Chatbot Arena Leaderboard snapshot taken on March 31, 2027 at 12:00 PM ET.',
    resolutionSource: 'LMSYS Chatbot Arena Leaderboard',
    history: buildHistory(303, [
      { id: 'google', probability: 46, change24h: 6.2 },
      { id: 'openai', probability: 34, change24h: -2.8 },
      { id: 'anthropic', probability: 15, change24h: -1.9 },
      { id: 'other', probability: 5, change24h: -1.5 },
    ]),
    comments: SAMPLE_COMMENTS,
    holders: SAMPLE_HOLDERS,
  },
  {
    id: 'champions-league-winner-2027',
    slug: 'uefa-champions-league-winner-2026-27',
    title: 'Champions League Winner 2026–27?',
    category: 'Sports',
    tags: ['Football', 'Sports', 'Trending'],
    type: 'multi',
    imageUrl: IMG_UCL,
    volumeTotal: 78_900_000,
    volume24h: 3_450_000,
    liquidity: 2_310_000,
    endDate: 'Jun 5, 2027',
    cadence: 'Season',
    createdAt: '2026-08-15',
    commentCount: 524,
    rewardDailyPool: 1800,
    rewardMaxSpread: 3,
    rewardMinShares: 100,
    outcomes: [
      { id: 'real-madrid', label: 'Real Madrid', probability: 24, change24h: 1.4, volume: 24_500_000, color: '#1652F0' },
      { id: 'arsenal', label: 'Arsenal', probability: 19, change24h: 2.1, volume: 18_700_000, color: '#DC3545' },
      { id: 'barcelona', label: 'Barcelona', probability: 16, change24h: -0.9, volume: 16_100_000, color: '#D97706' },
      { id: 'liverpool', label: 'Liverpool', probability: 14, change24h: -1.2, volume: 19_600_000, color: '#0F9D58' },
    ],
    rules: 'This market resolves to the club officially crowned champion of the 2026–27 UEFA Champions League tournament, including extra time and penalty shootouts.',
    resolutionSource: 'UEFA Official Match Results',
    history: buildHistory(404, [
      { id: 'real-madrid', probability: 24, change24h: 1.4 },
      { id: 'arsenal', probability: 19, change24h: 2.1 },
      { id: 'barcelona', probability: 16, change24h: -0.9 },
      { id: 'liverpool', probability: 14, change24h: -1.2 },
    ]),
    comments: SAMPLE_COMMENTS,
    holders: SAMPLE_HOLDERS,
  },
  {
    id: 'congress-bipartisan-ai-bill',
    slug: 'us-federal-ai-framework-bill-2027',
    title: 'US Congress passes federal AI safety bill before 2028?',
    category: 'Politics',
    tags: ['AI', 'Midterms', 'Politics', 'Elections', 'Trending'],
    type: 'binary',
    imageUrl: IMG_CAPITOL,
    volumeTotal: 31_400_000,
    volume24h: 1_820_000,
    liquidity: 1_120_000,
    endDate: 'Dec 31, 2027',
    cadence: 'Annual',
    createdAt: '2026-10-18',
    commentCount: 204,
    rewardDailyPool: 1200,
    rewardMaxSpread: 4,
    rewardMinShares: 50,
    outcomes: [
      { id: 'yes', label: 'Yes', probability: 29, change24h: -2.4, volume: 31_400_000, color: '#0F9D58' },
    ],
    rules: 'Resolves to "Yes" if legislation establishing federal frontier AI reporting or safety evaluation requirements passes both chambers of the US Congress and is signed into law prior to January 1, 2028.',
    resolutionSource: 'Congress.gov Official Legislation Tracker',
    history: buildHistory(505, [{ id: 'yes', probability: 29, change24h: -2.4 }]),
    comments: SAMPLE_COMMENTS,
    holders: SAMPLE_HOLDERS,
  },
  {
    id: 'spacex-mars-window-launch',
    slug: 'spacex-starship-mars-uncrewed-launch-2027',
    title: 'SpaceX launches uncrewed Starship to Mars in 2027?',
    category: 'Climate & Science',
    tags: ['SpaceX', 'Tech', 'Climate & Science', 'New'],
    type: 'binary',
    imageUrl: IMG_ROCKET,
    volumeTotal: 19_600_000,
    volume24h: 1_540_000,
    liquidity: 890_000,
    endDate: 'Dec 31, 2027',
    cadence: 'Annual',
    createdAt: '2026-12-08',
    isNew: true,
    commentCount: 147,
    rewardDailyPool: 900,
    rewardMaxSpread: 4,
    rewardMinShares: 50,
    outcomes: [
      { id: 'yes', label: 'Yes', probability: 38, change24h: 5.4, volume: 19_600_000, color: '#0F9D58' },
    ],
    rules: 'Resolves to "Yes" if an uncrewed SpaceX Starship upper stage achieves escape velocity on a heliocentric transfer trajectory toward Mars during calendar year 2027.',
    resolutionSource: 'SpaceX Mission Logs & NASA JPL Horizons',
    history: buildHistory(606, [{ id: 'yes', probability: 38, change24h: 5.4 }]),
    comments: SAMPLE_COMMENTS,
    holders: SAMPLE_HOLDERS,
  },
  {
    id: 'ethereum-all-time-high-q1',
    slug: 'ethereum-new-ath-q1-2027',
    title: 'Ethereum hits new all-time high in Q1 2027?',
    category: 'Crypto',
    tags: ['Ethereum', 'Crypto', 'Trending'],
    type: 'binary',
    iconMonogram: 'ETH',
    iconBg: '#627EEA',
    volumeTotal: 42_100_000,
    volume24h: 2_890_000,
    liquidity: 1_450_000,
    endDate: 'Mar 31, 2027',
    cadence: 'Q1 2027',
    createdAt: '2026-11-04',
    commentCount: 276,
    rewardDailyPool: 1600,
    rewardMaxSpread: 3,
    rewardMinShares: 75,
    outcomes: [
      { id: 'yes', label: 'Yes', probability: 58, change24h: 4.0, volume: 42_100_000, color: '#0F9D58' },
    ],
    rules: 'Resolves to "Yes" if ETH/USD trades above its previous all-time high of $4,891.70 on Coinbase or Binance spot markets between January 1 and March 31, 2027.',
    resolutionSource: 'Coinbase ETH/USD Spot Feed',
    history: buildHistory(707, [{ id: 'yes', probability: 58, change24h: 4.0 }]),
    comments: SAMPLE_COMMENTS,
    holders: SAMPLE_HOLDERS,
  },
  {
    id: 'us-recession-2027',
    slug: 'us-recession-in-2027',
    title: 'US recession in 2027?',
    category: 'Economy',
    tags: ['Economy', 'Finance', 'Fed', 'Trending'],
    type: 'binary',
    iconMonogram: 'GDP',
    iconBg: '#0F172A',
    volumeTotal: 61_500_000,
    volume24h: 2_410_000,
    liquidity: 2_100_000,
    endDate: 'Dec 31, 2027',
    cadence: 'Annual',
    createdAt: '2026-07-30',
    commentCount: 382,
    rewardDailyPool: 2200,
    rewardMaxSpread: 3,
    rewardMinShares: 100,
    outcomes: [
      { id: 'yes', label: 'Yes', probability: 23, change24h: -1.8, volume: 61_500_000, color: '#0F9D58' },
    ],
    rules: 'Resolves to "Yes" if the National Bureau of Economic Research declares a recession starting in 2027, or if two consecutive quarters of negative real US GDP growth occur during 2027.',
    resolutionSource: 'BEA Advance/Second GDP Estimates & NBER',
    history: buildHistory(808, [{ id: 'yes', probability: 23, change24h: -1.8 }]),
    comments: SAMPLE_COMMENTS,
    holders: SAMPLE_HOLDERS,
  },
  {
    id: 'nvidia-q4-earnings-beat',
    slug: 'nvidia-beats-q4-revenue-estimate',
    title: 'NVIDIA beats Q4 FY27 revenue guidance?',
    category: 'Earnings',
    tags: ['Earnings', 'Semiconductors', 'AI', 'Finance', 'New'],
    type: 'binary',
    iconMonogram: 'NVDA',
    iconBg: '#16A34A',
    volumeTotal: 22_900_000,
    volume24h: 2_050_000,
    liquidity: 960_000,
    endDate: 'Feb 25, 2027',
    cadence: 'Earnings',
    createdAt: '2026-12-14',
    isNew: true,
    breaking: true,
    commentCount: 164,
    rewardDailyPool: 1100,
    rewardMaxSpread: 3,
    rewardMinShares: 50,
    outcomes: [
      { id: 'yes', label: 'Yes', probability: 78, change24h: 2.3, volume: 22_900_000, color: '#0F9D58' },
    ],
    rules: 'Resolves to "Yes" if NVIDIA reports GAAP quarterly revenue strictly exceeding the midpoint consensus estimate published by FactSet 24 hours prior to release.',
    resolutionSource: 'NVIDIA Investor Relations SEC 8-K Filing',
    history: buildHistory(909, [{ id: 'yes', probability: 78, change24h: 2.3 }]),
    comments: SAMPLE_COMMENTS,
    holders: SAMPLE_HOLDERS,
  },
  {
    id: 'crude-oil-above-90',
    slug: 'wti-crude-oil-hits-90-q1-2027',
    title: 'WTI crude oil closes above $90 in Q1?',
    category: 'Finance',
    tags: ['Oil', 'Finance', 'Geopolitics', 'Economy'],
    type: 'binary',
    iconMonogram: 'WTI',
    iconBg: '#334155',
    volumeTotal: 14_700_000,
    volume24h: 890_000,
    liquidity: 620_000,
    endDate: 'Mar 31, 2027',
    cadence: 'Q1 2027',
    createdAt: '2026-11-18',
    commentCount: 92,
    rewardDailyPool: 750,
    rewardMaxSpread: 4,
    rewardMinShares: 50,
    outcomes: [
      { id: 'yes', label: 'Yes', probability: 34, change24h: 1.9, volume: 14_700_000, color: '#0F9D58' },
    ],
    rules: 'Resolves to "Yes" if the front-month NYMEX WTI crude oil futures contract settles at or above $90.00/bbl on any trading day before April 1, 2027.',
    resolutionSource: 'CME Group NYMEX Settlement Data',
    history: buildHistory(1010, [{ id: 'yes', probability: 34, change24h: 1.9 }]),
    comments: SAMPLE_COMMENTS,
    holders: SAMPLE_HOLDERS,
  },
  {
    id: 'eu-us-tariff-truce',
    slug: 'us-eu-tariff-agreement-q2-2027',
    title: 'US and EU sign tariff reduction framework?',
    category: 'Geopolitics',
    tags: ['Tariffs', 'Geopolitics', 'World', 'Politics'],
    type: 'binary',
    iconMonogram: 'EU',
    iconBg: '#1D4ED8',
    volumeTotal: 27_300_000,
    volume24h: 1_310_000,
    liquidity: 1_050_000,
    endDate: 'Jun 30, 2027',
    cadence: 'Q2 2027',
    createdAt: '2026-10-22',
    commentCount: 183,
    rewardDailyPool: 1000,
    rewardMaxSpread: 4,
    rewardMinShares: 50,
    outcomes: [
      { id: 'yes', label: 'Yes', probability: 52, change24h: 3.7, volume: 27_300_000, color: '#0F9D58' },
    ],
    rules: 'Resolves to "Yes" if the Office of the United States Trade Representative and the European Commission jointly announce a signed bilateral framework reducing duties on at least two covered sectors.',
    resolutionSource: 'USTR & European Commission Joint Statement',
    history: buildHistory(1111, [{ id: 'yes', probability: 52, change24h: 3.7 }]),
    comments: SAMPLE_COMMENTS,
    holders: SAMPLE_HOLDERS,
  },
  {
    id: 'best-picture-oscars-2027',
    slug: 'academy-awards-best-picture-2027',
    title: 'Oscars 2027: Best Picture winner?',
    category: 'Culture',
    tags: ['Culture', 'Trending', 'New'],
    type: 'multi',
    iconMonogram: 'OS',
    iconBg: '#B45309',
    volumeTotal: 16_200_000,
    volume24h: 1_120_000,
    liquidity: 740_000,
    endDate: 'Mar 14, 2027',
    cadence: 'Awards',
    createdAt: '2026-12-05',
    isNew: true,
    commentCount: 118,
    outcomes: [
      { id: 'harbor', label: 'The Glass Harbor', probability: 37, change24h: 2.4, volume: 6_400_000, color: '#1652F0' },
      { id: 'meridian', label: 'Meridian Line', probability: 26, change24h: -1.1, volume: 4_800_000, color: '#0F9D58' },
      { id: 'solstice', label: 'Winter Solstice', probability: 18, change24h: 0.8, volume: 3_100_000, color: '#D97706' },
      { id: 'other', label: 'Other film', probability: 19, change24h: -2.1, volume: 1_900_000, color: '#64748B' },
    ],
    rules: 'Resolves to the motion picture announced as winner of Best Picture during the 99th Academy Awards ceremony broadcast.',
    resolutionSource: 'Academy of Motion Picture Arts and Sciences',
    history: buildHistory(1212, [
      { id: 'harbor', probability: 37, change24h: 2.4 },
      { id: 'meridian', probability: 26, change24h: -1.1 },
      { id: 'solstice', probability: 18, change24h: 0.8 },
      { id: 'other', probability: 19, change24h: -2.1 },
    ]),
    comments: SAMPLE_COMMENTS,
    holders: SAMPLE_HOLDERS,
  },
  {
    id: 'super-bowl-lxi-winner',
    slug: 'super-bowl-lxi-champion-2027',
    title: 'Super Bowl LXI Champion?',
    category: 'Sports',
    tags: ['Sports', 'Trending'],
    type: 'multi',
    iconMonogram: 'NFL',
    iconBg: '#1E3A8A',
    volumeTotal: 88_400_000,
    volume24h: 5_200_000,
    liquidity: 3_180_000,
    endDate: 'Feb 14, 2027',
    cadence: 'Feb 2027',
    createdAt: '2026-09-02',
    breaking: true,
    commentCount: 541,
    rewardDailyPool: 2500,
    rewardMaxSpread: 3,
    rewardMinShares: 100,
    outcomes: [
      { id: 'chiefs', label: 'Kansas City', probability: 22, change24h: 1.5, volume: 27_400_000, color: '#DC3545' },
      { id: 'bills', label: 'Buffalo', probability: 18, change24h: 2.2, volume: 22_100_000, color: '#1652F0' },
      { id: 'lions', label: 'Detroit', probability: 17, change24h: -0.6, volume: 19_800_000, color: '#0284C7' },
      { id: 'eagles', label: 'Philadelphia', probability: 14, change24h: -1.4, volume: 19_100_000, color: '#0F9D58' },
    ],
    rules: 'Resolves to the winning franchise of Super Bowl LXI scheduled for February 14, 2027 at SoFi Stadium.',
    resolutionSource: 'NFL Official Game Record',
    history: buildHistory(1313, [
      { id: 'chiefs', probability: 22, change24h: 1.5 },
      { id: 'bills', probability: 18, change24h: 2.2 },
      { id: 'lions', probability: 17, change24h: -0.6 },
      { id: 'eagles', probability: 14, change24h: -1.4 },
    ]),
    comments: SAMPLE_COMMENTS,
    holders: SAMPLE_HOLDERS,
  },
  {
    id: 'tsmc-arizona-2nm',
    slug: 'tsmc-arizona-2nm-production-2027',
    title: 'TSMC announces US 2nm wafer ramp before 2028?',
    category: 'Tech',
    tags: ['Semiconductors', 'Tech', 'AI', 'World'],
    type: 'binary',
    iconMonogram: 'TSM',
    iconBg: '#B91C1C',
    volumeTotal: 11_400_000,
    volume24h: 640_000,
    liquidity: 480_000,
    endDate: 'Dec 31, 2027',
    cadence: 'Annual',
    createdAt: '2026-11-29',
    commentCount: 74,
    outcomes: [
      { id: 'yes', label: 'Yes', probability: 41, change24h: 0.9, volume: 11_400_000, color: '#0F9D58' },
    ],
    rules: 'Resolves to "Yes" if TSMC confirms risk or volume production of N2 (2nm) wafers at any Arizona fabrication facility before January 1, 2028.',
    resolutionSource: 'TSMC Earnings Call Transcripts & Press Releases',
    history: buildHistory(1414, [{ id: 'yes', probability: 41, change24h: 0.9 }]),
    comments: SAMPLE_COMMENTS,
    holders: SAMPLE_HOLDERS,
  },
  {
    id: 'uk-snap-election-2027',
    slug: 'uk-general-election-called-2027',
    title: 'UK general election called in 2027?',
    category: 'Elections',
    tags: ['Elections', 'World', 'Politics'],
    type: 'binary',
    iconMonogram: 'UK',
    iconBg: '#312E81',
    volumeTotal: 9_800_000,
    volume24h: 410_000,
    liquidity: 520_000,
    endDate: 'Dec 31, 2027',
    cadence: 'Annual',
    createdAt: '2026-11-10',
    commentCount: 68,
    outcomes: [
      { id: 'yes', label: 'Yes', probability: 11, change24h: -0.7, volume: 9_800_000, color: '#0F9D58' },
    ],
    rules: 'Resolves to "Yes" if the UK Prime Minister formally requests dissolution of Parliament and announces a general election polling date prior to December 31, 2027.',
    resolutionSource: 'GOV.UK & UK Parliament Official Announcements',
    history: buildHistory(1515, [{ id: 'yes', probability: 11, change24h: -0.7 }]),
    comments: SAMPLE_COMMENTS,
    holders: SAMPLE_HOLDERS,
  },
  {
    id: 'solana-etf-inflows-5b',
    slug: 'spot-solana-etf-inflows-5b-2027',
    title: 'Spot Solana ETFs exceed $5B net inflows in 2027?',
    category: 'Crypto',
    tags: ['Crypto', 'Finance', 'New'],
    type: 'binary',
    iconMonogram: 'SOL',
    iconBg: '#7C3AED',
    volumeTotal: 15_900_000,
    volume24h: 1_190_000,
    liquidity: 670_000,
    endDate: 'Dec 31, 2027',
    cadence: 'Annual',
    createdAt: '2026-12-19',
    isNew: true,
    commentCount: 132,
    outcomes: [
      { id: 'yes', label: 'Yes', probability: 66, change24h: 5.1, volume: 15_900_000, color: '#0F9D58' },
    ],
    rules: 'Resolves to "Yes" if cumulative net inflows across US-listed spot Solana ETFs surpass $5.0 billion according to Bloomberg ETF flow data before end of 2027.',
    resolutionSource: 'Bloomberg Terminal US ETF Flows',
    history: buildHistory(1616, [{ id: 'yes', probability: 66, change24h: 5.1 }]),
    comments: SAMPLE_COMMENTS,
    holders: SAMPLE_HOLDERS,
  },
];

export const INITIAL_POSITIONS: Position[] = [
  {
    id: 'pos-1',
    marketId: 'fed-decision-jan-2027',
    marketTitle: 'Fed decision in January?',
    marketImage: IMG_FED,
    outcomeId: 'cut-25',
    outcomeLabel: '25 bps decrease',
    side: 'Yes',
    shares: 1800,
    avgPrice: 55,
    currentPrice: 62,
  },
  {
    id: 'pos-2',
    marketId: 'bitcoin-150k-2027',
    marketTitle: 'Bitcoin above $150,000 before July 2027?',
    marketImage: IMG_BTC,
    outcomeId: 'yes',
    outcomeLabel: 'Yes',
    side: 'Yes',
    shares: 2100,
    avgPrice: 41,
    currentPrice: 44,
  },
  {
    id: 'pos-3',
    marketId: 'nvidia-q4-earnings-beat',
    marketTitle: 'NVIDIA beats Q4 FY27 revenue guidance?',
    marketMonogram: 'NVDA',
    marketIconBg: '#16A34A',
    outcomeId: 'yes',
    outcomeLabel: 'Yes',
    side: 'Yes',
    shares: 950,
    avgPrice: 74,
    currentPrice: 78,
  },
  {
    id: 'pos-4',
    marketId: 'us-recession-2027',
    marketTitle: 'US recession in 2027?',
    marketMonogram: 'GDP',
    marketIconBg: '#0F172A',
    outcomeId: 'yes',
    outcomeLabel: 'No',
    side: 'No',
    shares: 1000,
    avgPrice: 73,
    currentPrice: 77,
  },
];

export const INITIAL_OPEN_ORDERS: OpenOrder[] = [
  {
    id: 'ord-1',
    marketId: 'ethereum-all-time-high-q1',
    marketTitle: 'Ethereum hits new all-time high in Q1 2027?',
    outcomeId: 'yes',
    outcomeLabel: 'Yes',
    side: 'Yes',
    action: 'Buy',
    limitPrice: 54,
    shares: 500,
    filledShares: 120,
    expiration: 'GTC',
    createdAt: '2h ago',
  },
  {
    id: 'ord-2',
    marketId: 'spacex-mars-window-launch',
    marketTitle: 'SpaceX launches uncrewed Starship to Mars in 2027?',
    outcomeId: 'yes',
    outcomeLabel: 'No',
    side: 'No',
    action: 'Buy',
    limitPrice: 58,
    shares: 350,
    filledShares: 0,
    expiration: 'End of Day',
    createdAt: '6h ago',
  },
];

export const INITIAL_ACTIVITY: TradeActivity[] = [
  {
    id: 'act-1',
    marketId: 'fed-decision-jan-2027',
    marketTitle: 'Fed decision in January?',
    marketImage: IMG_FED,
    trader: 'Theo_Alpha',
    avatarBg: '#0F172A',
    initials: 'TA',
    action: 'bought',
    side: 'Yes',
    outcomeLabel: '25 bps decrease',
    price: 62,
    shares: 15000,
    amount: 9300,
    timestamp: '12s ago',
  },
  {
    id: 'act-2',
    marketId: 'bitcoin-150k-2027',
    marketTitle: 'Bitcoin above $150,000 before July 2027?',
    marketImage: IMG_BTC,
    trader: 'Claire Quant',
    avatarBg: '#0F9D58',
    initials: 'CQ',
    action: 'bought',
    side: 'No',
    price: 56,
    shares: 3200,
    amount: 1792,
    timestamp: '48s ago',
  },
  {
    id: 'act-3',
    marketId: 'best-ai-model-q1-2027',
    marketTitle: 'Which company has the #1 AI model at end of Q1 2027?',
    marketImage: IMG_AI,
    trader: 'MeridianBook',
    avatarBg: '#1652F0',
    initials: 'MB',
    action: 'bought',
    side: 'Yes',
    outcomeLabel: 'Google',
    price: 46,
    shares: 8400,
    amount: 3864,
    timestamp: '2m ago',
  },
  {
    id: 'act-4',
    marketId: 'super-bowl-lxi-winner',
    marketTitle: 'Super Bowl LXI Champion?',
    marketMonogram: 'NFL',
    marketIconBg: '#1E3A8A',
    trader: 'kyle.eth',
    avatarBg: '#7C3AED',
    initials: 'KE',
    action: 'sold',
    side: 'Yes',
    outcomeLabel: 'Kansas City',
    price: 22,
    shares: 2100,
    amount: 462,
    timestamp: '4m ago',
  },
  {
    id: 'act-5',
    marketId: 'champions-league-winner-2027',
    marketTitle: 'Champions League Winner 2026–27?',
    marketImage: IMG_UCL,
    trader: 'NorthstarVol',
    avatarBg: '#DC3545',
    initials: 'NV',
    action: 'bought',
    side: 'Yes',
    outcomeLabel: 'Arsenal',
    price: 19,
    shares: 12000,
    amount: 2280,
    timestamp: '7m ago',
  },
  {
    id: 'act-6',
    marketId: 'nvidia-q4-earnings-beat',
    marketTitle: 'NVIDIA beats Q4 FY27 revenue guidance?',
    marketMonogram: 'NVDA',
    marketIconBg: '#16A34A',
    trader: 'SoniaMacro',
    avatarBg: '#D97706',
    initials: 'SM',
    action: 'bought',
    side: 'Yes',
    price: 78,
    shares: 1850,
    amount: 1443,
    timestamp: '11m ago',
  },
  {
    id: 'act-7',
    marketId: 'spacex-mars-window-launch',
    marketTitle: 'SpaceX launches uncrewed Starship to Mars in 2027?',
    marketImage: IMG_ROCKET,
    trader: 'OrbitalDesk',
    avatarBg: '#0284C7',
    initials: 'OD',
    action: 'bought',
    side: 'Yes',
    price: 38,
    shares: 4500,
    amount: 1710,
    timestamp: '16m ago',
  },
  {
    id: 'act-8',
    marketId: 'ethereum-all-time-high-q1',
    marketTitle: 'Ethereum hits new all-time high in Q1 2027?',
    marketMonogram: 'ETH',
    marketIconBg: '#627EEA',
    trader: 'DeltaHedge',
    avatarBg: '#7C3AED',
    initials: 'DH',
    action: 'bought',
    side: 'No',
    price: 42,
    shares: 6100,
    amount: 2562,
    timestamp: '22m ago',
  },
  {
    id: 'act-9',
    marketId: 'eu-us-tariff-truce',
    marketTitle: 'US and EU sign tariff reduction framework?',
    marketMonogram: 'EU',
    marketIconBg: '#1D4ED8',
    trader: 'LumenArb',
    avatarBg: '#0F9D58',
    initials: 'LA',
    action: 'sold',
    side: 'No',
    price: 48,
    shares: 900,
    amount: 432,
    timestamp: '31m ago',
  },
  {
    id: 'act-10',
    marketId: 'congress-bipartisan-ai-bill',
    marketTitle: 'US Congress passes federal AI safety bill before 2028?',
    marketImage: IMG_CAPITOL,
    trader: 'CapitolFlow',
    avatarBg: '#475569',
    initials: 'CF',
    action: 'bought',
    side: 'No',
    price: 71,
    shares: 1900,
    amount: 1349,
    timestamp: '44m ago',
  },
];

export const LEADERBOARD_ENTRIES: LeaderboardEntry[] = [
  { rank: 1, trader: 'Theo_Alpha', handle: '@theo_alpha', avatarBg: '#0F172A', initials: 'TA', profit: 1482400, volume: 28450000, winRate: 74.2, marketsTraded: 162, deltaLabel: '+18.4%' },
  { rank: 2, trader: 'MeridianBook', handle: '@meridianbook', avatarBg: '#1652F0', initials: 'MB', profit: 1126800, volume: 41200000, winRate: 68.5, marketsTraded: 304, deltaLabel: '+11.2%' },
  { rank: 3, trader: 'LumenArb', handle: '@lumenarb', avatarBg: '#0F9D58', initials: 'LA', profit: 894300, volume: 35600000, winRate: 71.0, marketsTraded: 248, deltaLabel: '+9.6%' },
  { rank: 4, trader: 'Claire Quant', handle: '@clairequant', avatarBg: '#059669', initials: 'CQ', profit: 642150, volume: 19800000, winRate: 66.8, marketsTraded: 129, deltaLabel: '+6.1%' },
  { rank: 5, trader: 'NorthstarVol', handle: '@northstarvol', avatarBg: '#DC3545', initials: 'NV', profit: 581900, volume: 22400000, winRate: 64.1, marketsTraded: 185, deltaLabel: '+4.8%' },
  { rank: 6, trader: 'DeltaHedge', handle: '@deltahedge', avatarBg: '#7C3AED', initials: 'DH', profit: 493200, volume: 17300000, winRate: 62.9, marketsTraded: 211, deltaLabel: '+5.3%' },
  { rank: 7, trader: 'KiteCapital', handle: '@kitecapital', avatarBg: '#D97706', initials: 'KC', profit: 412750, volume: 15900000, winRate: 61.5, marketsTraded: 96, deltaLabel: '+3.9%' },
  { rank: 8, trader: 'OrbitalDesk', handle: '@orbitaldesk', avatarBg: '#0284C7', initials: 'OD', profit: 368400, volume: 14100000, winRate: 65.0, marketsTraded: 88, deltaLabel: '+7.2%' },
  { rank: 9, trader: 'SoniaMacro', handle: '@soniamacro', avatarBg: '#EA580C', initials: 'SM', profit: 294800, volume: 11850000, winRate: 59.4, marketsTraded: 142, deltaLabel: '+2.4%' },
  { rank: 10, trader: 'CapitolFlow', handle: '@capitolflow', avatarBg: '#475569', initials: 'CF', profit: 241600, volume: 10200000, winRate: 58.9, marketsTraded: 117, deltaLabel: '+1.8%' },
];
