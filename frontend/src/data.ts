import type { Activity, Market, Pool } from "./types";

export const categories = [
  "Trending",
  "Politics",
  "Sports",
  "Crypto",
  "Economy",
  "Tech",
  "Culture",
  "World",
] as const;

export const categoryInfo: Record<(typeof categories)[number], { description: string; short: string }> = {
  Trending: { description: "The most active markets across every category.", short: "All" },
  Politics: { description: "Elections, legislation, and power.", short: "Politics" },
  Sports: { description: "Games, series, and season outcomes.", short: "Sports" },
  Crypto: { description: "Tokens, protocols, and on-chain milestones.", short: "Crypto" },
  Economy: { description: "Rates, indices, and macro data.", short: "Economy" },
  Tech: { description: "Products, launches, and science.", short: "Tech" },
  Culture: { description: "Music, film, and the internet.", short: "Culture" },
  World: { description: "Global elections and geopolitics.", short: "World" },
};

const iso = (value: string) => new Date(value).toISOString();

export const markets: Market[] = [
  {
    id: "nfl-buf-den-2026-12-25",
    title: "Buffalo Bills vs. Denver Broncos",
    shortTitle: "Bills vs. Broncos",
    category: "Sports",
    eyebrow: "NFL · Moneyline",
    mark: { label: "BUF", tone: "#1d4ed8", glyph: "B" },
    closesAt: iso("2026-12-26T01:00:00Z"),
    closeLabel: "Tonight, 1:00 AM",
    volume: 6_460_000,
    liquidity: 412_000,
    traders: 12_400,
    change: 7.4,
    yes: 53,
    no: 47,
    sparkline: [38, 41, 40, 44, 43, 47, 49, 48, 51, 52, 53],
    outcomes: [
      { label: "Bills", price: 53, code: "BUF", tone: "yes" },
      { label: "Broncos", price: 47, code: "DEN", tone: "no" },
    ],
    description:
      "Buffalo hosts Denver under the lights with playoff seeding on the line. The market resolves to the team declared the winner by the NFL, including overtime.",
    resolution:
      "Resolves YES for Buffalo if the NFL declares Buffalo the winner. Resolves NO for Denver. Postponement follows the NFL's official reschedule; a cancellation with no make-up game voids the market.",
    live: true,
    featured: true,
    tags: ["NFL", "Tonight", "Featured"],
  },
  {
    id: "trump-removed-before-2028",
    title: "Will Trump be removed from office before 2028?",
    shortTitle: "Trump removed before 2028?",
    category: "Politics",
    eyebrow: "Politics · US",
    mark: { label: "US", tone: "#b42318", glyph: "US" },
    closesAt: iso("2028-01-01T05:00:00Z"),
    closeLabel: "Jan 1, 2028",
    volume: 24_800_000,
    liquidity: 1_240_000,
    traders: 31_800,
    change: -3.2,
    yes: 18,
    no: 82,
    sparkline: [26, 25, 27, 24, 22, 23, 21, 20, 21, 19, 18],
    outcomes: [
      { label: "Yes", price: 18, tone: "yes" },
      { label: "No", price: 82, tone: "no" },
    ],
    description:
      "A removal requires a formal process that ends with the president leaving office before January 1, 2028. Resignation and conviction after impeachment both count; losing an election does not.",
    resolution:
      "Resolves YES on resignation, removal after impeachment, or any other event that results in the president no longer holding office before the deadline. A temporary transfer of power under the 25th Amendment does not qualify unless it becomes permanent.",
    tags: ["US", "Impeachment", "High volume"],
  },
  {
    id: "fed-cut-january-2027",
    title: "Will the Fed cut rates in January 2027?",
    shortTitle: "Fed cuts in January?",
    category: "Economy",
    eyebrow: "Economy · FOMC",
    mark: { label: "FED", tone: "#0f766e", glyph: "%" },
    closesAt: iso("2027-01-28T19:00:00Z"),
    closeLabel: "Jan 28, 2027",
    volume: 25_100_000,
    liquidity: 960_000,
    traders: 18_200,
    change: 4.8,
    yes: 64,
    no: 36,
    sparkline: [49, 51, 50, 53, 56, 57, 60, 59, 62, 63, 64],
    outcomes: [
      { label: "Cut", price: 64, tone: "yes" },
      { label: "No cut", price: 36, tone: "no" },
    ],
    description:
      "This market tracks the target range for the federal funds rate after the January 2027 FOMC meeting. A cut of any size qualifies.",
    resolution:
      "Resolves YES if the FOMC lowers the target range at the January 2027 meeting. An intermeeting cut also counts. Resolves NO if the range is unchanged or raised.",
    tags: ["Rates", "FOMC", "Macro"],
  },
  {
    id: "bitcoin-100k-new-year",
    title: "Will Bitcoin close above $100K on New Year's Eve?",
    shortTitle: "Bitcoin above $100K?",
    category: "Crypto",
    eyebrow: "Crypto · Bitcoin",
    mark: { label: "₿", tone: "#f59e0b", glyph: "₿" },
    closesAt: iso("2027-01-01T00:00:00Z"),
    closeLabel: "Dec 31, 2026",
    volume: 2_320_000,
    liquidity: 184_000,
    traders: 8_900,
    change: -5.6,
    yes: 41,
    no: 59,
    sparkline: [58, 55, 56, 52, 54, 49, 51, 47, 45, 43, 41],
    outcomes: [
      { label: "Above $100K", price: 41, tone: "yes" },
      { label: "Below $100K", price: 59, tone: "no" },
    ],
    description:
      "Bitcoin needs a year-end close above six figures. The reference is a 23:59 UTC print on December 31, 2026 from the market's designated exchange aggregate.",
    resolution:
      "Resolves YES if the aggregate BTC/USD price is strictly above $100,000 at 23:59 UTC. Exactly $100,000 resolves NO. Exchange outages are handled by the published fallback source.",
    tags: ["BTC", "Year-end", "Crypto"],
  },
  {
    id: "gpt6-before-july-2027",
    title: "Will OpenAI release GPT-6 before July 2027?",
    shortTitle: "GPT-6 before July?",
    category: "Tech",
    eyebrow: "Tech · AI",
    mark: { label: "AI", tone: "#7c3aed", glyph: "✦" },
    closesAt: iso("2027-07-01T00:00:00Z"),
    closeLabel: "Jul 1, 2027",
    volume: 756_000,
    liquidity: 62_000,
    traders: 4_100,
    change: 2.1,
    yes: 73,
    no: 27,
    sparkline: [65, 67, 66, 69, 70, 68, 71, 72, 72, 73, 73],
    outcomes: [
      { label: "Yes", price: 73, tone: "yes" },
      { label: "No", price: 27, tone: "no" },
    ],
    description:
      "A public, generally available model marketed by OpenAI as GPT-6 must ship before July 1, 2027. A limited preview or API-only research release does not count unless OpenAI calls it GPT-6.",
    resolution:
      "Resolves YES when OpenAI announces general availability of GPT-6 before the deadline. Leaks, rumors, and third-party claims do not count.",
    tags: ["OpenAI", "AI", "Product"],
  },
  {
    id: "nigeria-2027-apc",
    title: "Will the APC win Nigeria's 2027 presidential election?",
    shortTitle: "APC wins Nigeria 2027?",
    category: "World",
    eyebrow: "World · Nigeria",
    mark: { label: "NG", tone: "#15803d", glyph: "NG" },
    closesAt: iso("2027-03-01T00:00:00Z"),
    closeLabel: "Mar 1, 2027",
    volume: 269_000,
    liquidity: 34_000,
    traders: 2_700,
    change: 1.8,
    yes: 44,
    no: 56,
    sparkline: [41, 43, 42, 45, 46, 44, 45, 43, 45, 44, 44],
    outcomes: [
      { label: "APC", price: 44, tone: "yes" },
      { label: "Not APC", price: 56, tone: "no" },
    ],
    description:
      "Nigeria's next presidential election is scheduled for 2027. The market resolves to the party of the candidate officially declared the winner by INEC.",
    resolution:
      "Resolves YES if the APC candidate is declared the winner by INEC. A court-ordered rerun follows the final certified result. Any candidate running under the APC banner counts.",
    tags: ["Africa", "Election", "APC"],
  },
  {
    id: "spacex-mars-2030",
    title: "Will SpaceX land humans on Mars by 2030?",
    shortTitle: "Humans on Mars by 2030?",
    category: "Tech",
    eyebrow: "Science · Space",
    mark: { label: "MARS", tone: "#c2410c", glyph: "M" },
    closesAt: iso("2031-01-01T00:00:00Z"),
    closeLabel: "Jan 1, 2031",
    volume: 1_210_000,
    liquidity: 74_000,
    traders: 6_500,
    change: -1.1,
    yes: 12,
    no: 88,
    sparkline: [16, 15, 15, 14, 13, 14, 12, 13, 12, 12, 12],
    outcomes: [
      { label: "Yes", price: 12, tone: "yes" },
      { label: "No", price: 88, tone: "no" },
    ],
    description:
      "A crewed SpaceX mission must land on the Martian surface and have at least one living crew member reach the surface before 2030 ends.",
    resolution:
      "Resolves YES on a confirmed crewed landing. A flyby, orbit, or uncrewed cargo mission does not count. The crew does not need to return to Earth.",
    tags: ["SpaceX", "Mars", "Science"],
  },
  {
    id: "sp500-7000-2026",
    title: "Will the S&P 500 close above 7,000 in 2026?",
    shortTitle: "S&P 500 above 7,000?",
    category: "Economy",
    eyebrow: "Economy · Equities",
    mark: { label: "SPX", tone: "#1d4ed8", glyph: "↗" },
    closesAt: iso("2027-01-01T05:00:00Z"),
    closeLabel: "Dec 31, 2026",
    volume: 3_180_000,
    liquidity: 223_000,
    traders: 9_100,
    change: 3.7,
    yes: 57,
    no: 43,
    sparkline: [48, 49, 51, 50, 53, 54, 52, 55, 56, 55, 57],
    outcomes: [
      { label: "Yes", price: 57, tone: "yes" },
      { label: "No", price: 43, tone: "no" },
    ],
    description:
      "The S&P 500 must post a daily close above 7,000 before the final trading session of 2026. Intraday prints do not count.",
    resolution:
      "Resolves YES if the official S&P 500 closing value is above 7,000 on any trading day in 2026. A close exactly at 7,000 resolves NO.",
    tags: ["S&P 500", "Equities", "Year-end"],
  },
  {
    id: "thunder-wolves-2026-12-25",
    title: "Oklahoma City Thunder vs. Minnesota Timberwolves",
    shortTitle: "Thunder vs. Timberwolves",
    category: "Sports",
    eyebrow: "NBA · Moneyline",
    mark: { label: "OKC", tone: "#0369a1", glyph: "O" },
    closesAt: iso("2026-12-26T01:00:00Z"),
    closeLabel: "Tonight, 1:00 AM",
    volume: 871_000,
    liquidity: 51_000,
    traders: 3_800,
    change: 2.8,
    yes: 62,
    no: 38,
    sparkline: [55, 56, 58, 57, 59, 60, 60, 61, 62, 61, 62],
    outcomes: [
      { label: "Thunder", price: 62, tone: "yes" },
      { label: "Timberwolves", price: 38, tone: "no" },
    ],
    description:
      "Western Conference contenders meet on Christmas night. The market resolves to the winner declared by the NBA.",
    resolution:
      "Resolves YES for Oklahoma City if the NBA declares Oklahoma City the winner, including overtime. Resolves NO for Minnesota. A postponed game follows the rescheduled final.",
    live: true,
    tags: ["NBA", "Tonight"],
  },
  {
    id: "us-ai-bill-2027",
    title: "Will the U.S. pass a federal AI bill in 2027?",
    shortTitle: "Federal AI bill in 2027?",
    category: "Politics",
    eyebrow: "Politics · Technology",
    mark: { label: "AI", tone: "#0f766e", glyph: "§" },
    closesAt: iso("2027-12-31T05:00:00Z"),
    closeLabel: "Dec 31, 2027",
    volume: 1_840_000,
    liquidity: 98_000,
    traders: 5_600,
    change: 0.4,
    yes: 28,
    no: 72,
    sparkline: [31, 30, 29, 30, 28, 27, 29, 28, 28, 27, 28],
    outcomes: [
      { label: "Yes", price: 28, tone: "yes" },
      { label: "No", price: 72, tone: "no" },
    ],
    description:
      "A bill that creates binding federal rules for frontier AI models must be signed into law in 2027. Funding studies or non-binding resolutions do not count.",
    resolution:
      "Resolves YES on enactment of a qualifying federal statute before January 1, 2028. Agency guidance and state laws do not count.",
    tags: ["AI", "Congress", "Policy"],
  },
  {
    id: "eth-flip-btc-2028",
    title: "Will Ethereum flip Bitcoin's market cap by 2028?",
    shortTitle: "ETH flips BTC?",
    category: "Crypto",
    eyebrow: "Crypto · ETH / BTC",
    mark: { label: "ETH", tone: "#4338ca", glyph: "◆" },
    closesAt: iso("2029-01-01T00:00:00Z"),
    closeLabel: "Jan 1, 2029",
    volume: 845_000,
    liquidity: 43_000,
    traders: 4_900,
    change: -0.8,
    yes: 9,
    no: 91,
    sparkline: [12, 12, 11, 10, 10, 9, 10, 9, 9, 9, 9],
    outcomes: [
      { label: "Yes", price: 9, tone: "yes" },
      { label: "No", price: 91, tone: "no" },
    ],
    description:
      "Ethereum's fully diluted market capitalization must exceed Bitcoin's for at least one full UTC day before 2028 ends.",
    resolution:
      "Resolves YES on a qualifying 24-hour period using the market's reference aggregate. A brief intraday flip does not count.",
    tags: ["ETH", "BTC", "Long-term"],
  },
  {
    id: "eurovision-2027-winner",
    title: "Will Sweden win Eurovision 2027?",
    shortTitle: "Sweden wins Eurovision?",
    category: "Culture",
    eyebrow: "Culture · Eurovision",
    mark: { label: "SE", tone: "#be123c", glyph: "♫" },
    closesAt: iso("2027-05-15T00:00:00Z"),
    closeLabel: "May 15, 2027",
    volume: 410_000,
    liquidity: 21_000,
    traders: 1_900,
    change: 1.2,
    yes: 34,
    no: 66,
    sparkline: [31, 32, 33, 32, 34, 33, 35, 34, 34, 33, 34],
    outcomes: [
      { label: "Sweden", price: 34, tone: "yes" },
      { label: "Another country", price: 66, tone: "no" },
    ],
    description:
      "The Eurovision grand final winner is decided by jury and televote. Sweden must be declared the winner by the EBU.",
    resolution:
      "Resolves YES if Sweden wins the 2027 grand final. A national selection or semi-final win does not count.",
    tags: ["Eurovision", "Music", "Europe"],
  },
];

export const featured = markets.filter((market) => market.featured);

export const ticker: { label: string; value: string; tone: "up" | "down" | "flat" }[] = [
  { label: "BUF", value: "53¢", tone: "up" },
  { label: "DEN", value: "47¢", tone: "down" },
  { label: "FED CUT", value: "64%", tone: "up" },
  { label: "BTC > 100K", value: "41%", tone: "down" },
  { label: "GPT-6", value: "73%", tone: "up" },
  { label: "SPX > 7K", value: "57%", tone: "up" },
  { label: "APC 2027", value: "44%", tone: "flat" },
  { label: "MARS 2030", value: "12%", tone: "down" },
];

export const activity: Activity[] = [
  { id: "a1", trader: "0x7a…19f", side: "YES", amount: 1_240, price: 53, at: "12s" },
  { id: "a2", trader: "meridian", side: "NO", amount: 820, price: 47, at: "38s" },
  { id: "a3", trader: "GBN4…Q2", side: "YES", amount: 3_000, price: 52, at: "1m" },
  { id: "a4", trader: "northstar", side: "YES", amount: 440, price: 54, at: "2m" },
  { id: "a5", trader: "0x2c…88a", side: "NO", amount: 2_100, price: 46, at: "3m" },
];

export const pools: Pool[] = [
  {
    id: "pool-bills-crew",
    name: "Christmas crew — Bills vs Broncos",
    marketId: "nfl-buf-den-2026-12-25",
    creator: "tunde.eth",
    members: 8,
    pot: 420,
    feeBps: 100,
    closeLabel: "Locks in 4h",
    outcome: "YES",
    avatarTones: ["#1d4ed8", "#0f766e", "#b45309", "#be123c"],
  },
  {
    id: "pool-fed-watch",
    name: "Macro desk — January Fed",
    marketId: "fed-cut-january-2027",
    creator: "ada.stellar",
    members: 14,
    pot: 1_250,
    feeBps: 50,
    closeLabel: "Locks Jan 28",
    outcome: "SPLIT",
    avatarTones: ["#7c3aed", "#0369a1", "#15803d", "#c2410c"],
  },
  {
    id: "pool-lagos-tech",
    name: "Lagos tech group — AI bill",
    marketId: "us-ai-bill-2027",
    creator: "femi",
    members: 23,
    pot: 2_080,
    feeBps: 150,
    closeLabel: "Locks Dec 31",
    outcome: "NO",
    avatarTones: ["#0f766e", "#b42318", "#4338ca", "#a16207"],
  },
];

export function getMarket(id: string): Market | undefined {
  return markets.find((market) => market.id === id);
}

export function getPool(id: string): Pool | undefined {
  return pools.find((pool) => pool.id === id);
}
