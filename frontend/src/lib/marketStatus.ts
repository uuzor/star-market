import type { Market } from '../types';

const CLOSED_STATUSES = new Set(['paused', 'closed', 'refundable', 'resolved']);

export function isTradingClosed(market: Market, nowSeconds = Math.floor(Date.now() / 1_000)): boolean {
  return (
    Boolean(market.resolved || market.paused) ||
    CLOSED_STATUSES.has(market.status ?? '') ||
    (typeof market.closeAt === 'number' &&
      market.closeAt > 0 &&
      nowSeconds >= market.closeAt)
  );
}
