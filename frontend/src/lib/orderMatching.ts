import type { ApiOrder } from './api';

const PRICE_SCALE = 10_000_000n;

export interface CompleteSetSelection {
  orderIds: number[];
  amountStroops: bigint;
}

interface SelectionParams {
  marketId: string;
  marketOutcomeCount: number;
  action: 'Buy' | 'Sell';
  ourOutcome: number;
  ourOrderId: number;
  ourPriceRaw: bigint;
  ourRemaining: bigint;
  orders: ApiOrder[];
  viewer: string;
}

/**
 * Finds one order per outcome whose prices cross a complete set. The contract
 * settles crossing sets pro-rata, so exact complements are not required.
 */
export function selectCompleteSetOrders({
  marketId,
  marketOutcomeCount,
  action,
  ourOutcome,
  ourOrderId,
  ourPriceRaw,
  ourRemaining,
  orders,
  viewer,
}: SelectionParams): CompleteSetSelection | null {
  if (marketOutcomeCount < 2 || ourRemaining <= 0n) return null;
  if (ourPriceRaw <= 0n || ourPriceRaw >= PRICE_SCALE) return null;

  const expectedSide = action === 'Buy' ? 0 : 1;
  const target = PRICE_SCALE - ourPriceRaw;
  if (target <= 0n) return null;

  const byOutcome = new Map<number, ApiOrder[]>();
  for (const order of orders) {
    if (order.market_id !== marketId) continue;
    if (order.owner === viewer) continue;
    if (order.outcome === ourOutcome) continue;
    if (order.side !== expectedSide) continue;
    if (!Number.isFinite(order.outcome) || order.outcome < 0 || order.outcome >= marketOutcomeCount) {
      continue;
    }
    if (BigInt(order.remaining) <= 0n) continue;
    const price = BigInt(order.price);
    if (price <= 0n || price >= PRICE_SCALE) continue;

    const ordersAtOutcome = byOutcome.get(order.outcome) ?? [];
    ordersAtOutcome.push(order);
    byOutcome.set(order.outcome, ordersAtOutcome);
  }

  const otherOutcomes = Array.from({ length: marketOutcomeCount }, (_, index) => index).filter(
    (index) => index !== ourOutcome,
  );
  if (otherOutcomes.some((index) => !byOutcome.get(index)?.length)) return null;

  const records = otherOutcomes
    .map((outcome) => ({
      outcome,
      options: byOutcome
        .get(outcome)!
        .map((order) => ({ price: BigInt(order.price), order })),
    }))
    .sort((a, b) => a.options.length - b.options.length);

  for (const record of records) {
    record.options.sort((a, b) => {
      if (a.price !== b.price) {
        return action === 'Buy'
          ? a.price < b.price
            ? -1
            : 1
          : a.price > b.price
            ? -1
            : 1;
      }
      return BigInt(b.order.remaining) > BigInt(a.order.remaining) ? 1 : -1;
    });
  }

  const suffixMax: bigint[] = new Array(records.length + 1).fill(0n);
  const suffixMin: bigint[] = new Array(records.length + 1).fill(0n);
  for (let index = records.length - 1; index >= 0; index -= 1) {
    let max = 0n;
    let min = 0n;
    for (const option of records[index].options) {
      if (option.price > max) max = option.price;
      if (min === 0n || option.price < min) min = option.price;
    }
    suffixMax[index] = suffixMax[index + 1] + max;
    suffixMin[index] = suffixMin[index + 1] + min;
  }

  const selected = new Map<number, ApiOrder>();
  const usedOwners = new Set<string>([viewer]);
  const memo = new Set<string>();

  const search = (index: number, sum: bigint): boolean => {
    if (action === 'Sell' && sum > target) return false;
    if (index === records.length) {
      return action === 'Buy' ? sum >= target : sum <= target;
    }
    if (action === 'Buy' && sum + suffixMax[index] < target) return false;
    if (action === 'Sell' && sum + suffixMin[index] > target) return false;

    const key = `${index}:${sum.toString()}:${Array.from(usedOwners).sort((a, b) => a.localeCompare(b)).join(',')}`;
    if (memo.has(key)) return false;
    memo.add(key);

    const record = records[index];
    for (const option of record.options) {
      if (usedOwners.has(option.order.owner)) continue;

      selected.set(record.outcome, option.order);
      usedOwners.add(option.order.owner);
      if (search(index + 1, sum + option.price)) return true;
      usedOwners.delete(option.order.owner);
      selected.delete(record.outcome);
    }
    return false;
  };

  if (!search(0, 0n)) return null;

  const orderIds: number[] = [];
  let amountStroops = ourRemaining;
  for (let index = 0; index < marketOutcomeCount; index += 1) {
    if (index === ourOutcome) {
      orderIds.push(ourOrderId);
      continue;
    }
    const order = selected.get(index);
    if (!order) return null;
    orderIds.push(order.order_id);
    const remaining = BigInt(order.remaining);
    if (remaining < amountStroops) amountStroops = remaining;
  }

  if (amountStroops <= 0n) return null;
  return { orderIds, amountStroops };
}
