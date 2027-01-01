export function formatVolume(value: number): string {
  if (value >= 1_000_000_000) {
    return `$${(value / 1_000_000_000).toFixed(2)}b`;
  }
  if (value >= 1_000_000) {
    return `$${(value / 1_000_000).toFixed(value >= 100_000_000 ? 0 : 1)}m`;
  }
  if (value >= 1_000) {
    return `$${(value / 1_000).toFixed(0)}k`;
  }
  return `$${value.toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export function formatCurrency(value: number, showSign = false): string {
  const abs = Math.abs(value);
  const formatted = abs.toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  if (value < 0) return `-$${formatted}`;
  if (showSign && value > 0) return `+$${formatted}`;
  return `$${formatted}`;
}

export function formatCompactCurrency(value: number, showSign = false): string {
  const abs = Math.abs(value);
  let str: string;
  if (abs >= 1_000_000) {
    str = `$${(abs / 1_000_000).toFixed(2)}M`;
  } else if (abs >= 1_000) {
    str = `$${(abs / 1_000).toFixed(1)}K`;
  } else {
    str = `$${abs.toFixed(0)}`;
  }
  if (value < 0) return `-${str}`;
  if (showSign && value > 0) return `+${str}`;
  return str;
}

export function formatCents(prob: number): string {
  const rounded = Math.max(1, Math.min(99, Math.round(prob * 100) / 100));
  return `${Number.isInteger(rounded) ? rounded : rounded.toFixed(2)}¢`;
}

export function formatProb(prob: number): string {
  return `${Math.max(0, Math.min(100, prob)).toFixed(2)}%`;
}

export function formatShares(shares: number): string {
  return shares.toLocaleString('en-US', {
    minimumFractionDigits: shares >= 100 ? 0 : 2,
    maximumFractionDigits: shares >= 100 ? 0 : 2,
  });
}

export function getGaugeColor(probability: number): string {
  if (probability >= 65) return '#0F9D58';
  if (probability >= 35) return '#D97706';
  return '#DC3545';
}
