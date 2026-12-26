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
