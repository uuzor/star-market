import { useId } from "react";
import type { ChartRange, Market } from "../types";

interface ProbabilityChartProps {
  market: Market;
  tall?: boolean;
  range?: ChartRange;
}

const RANGE_MS: Record<ChartRange, number | null> = {
  "1H": 60 * 60 * 1000,
  "6H": 6 * 60 * 60 * 1000,
  "1D": 24 * 60 * 60 * 1000,
  "1W": 7 * 24 * 60 * 60 * 1000,
  "1M": 30 * 24 * 60 * 60 * 1000,
  ALL: null,
};

function rangePoints(history: { t: number; yes: number }[], range: ChartRange) {
  const window = RANGE_MS[range];
  if (window === null) return history;
  const cutoff = Date.now() - window;
  return history.filter((point) => point.t * 1000 >= cutoff);
}

function axisLabels(points: { t: number; yes: number }[]): string[] {
  if (points.length < 2) return [];
  const start = points[0].t * 1000;
  const end = points[points.length - 1].t * 1000;
  const span = end - start;
  const clock = span <= 2 * 24 * 60 * 60 * 1000;
  return [0, 1, 2, 3].map((index) => {
    const stamp = new Date(start + (span * index) / 3);
    return stamp.toLocaleString("en-US", clock
      ? { month: "short", day: "numeric", hour: "numeric" }
      : { month: "short", day: "numeric" });
  });
}

const WIDTH = 820;
const HEIGHT = 280;
const PAD = { top: 22, right: 64, bottom: 34, left: 46 };

function buildPoints(data: number[], width: number, height: number) {
  return data.map((value, index) => {
    const x = PAD.left + (index / Math.max(1, data.length - 1)) * width;
    const y = PAD.top + (1 - value / 100) * height;
    return { x, y };
  });
}

function path(points: { x: number; y: number }[]): string {
  return points
    .map((point, index) => `${index === 0 ? "M" : "L"} ${point.x.toFixed(1)} ${point.y.toFixed(1)}`)
    .join(" ");
}

export function ProbabilityChart({ market, tall = false, range = "1W" }: ProbabilityChartProps) {
  const gradientId = useId().replace(/:/g, "");
  const width = WIDTH - PAD.left - PAD.right;
  const height = (tall ? HEIGHT + 30 : HEIGHT) - PAD.top - PAD.bottom;
  const points = rangePoints(market.priceHistory, range);
  const labels = axisLabels(points);
  const series = points.map((point) => point.yes);
  const noSeries = series.map((value) => 100 - value);
  const yesPoints = buildPoints(series, width, height);
  const noPoints = buildPoints(noSeries, width, height);
  const yesPath = path(yesPoints);
  const noPath = path(noPoints);
  const lastYes = yesPoints[yesPoints.length - 1];
  const lastNo = noPoints[noPoints.length - 1];
  const area = `${yesPath} L ${PAD.left + width} ${PAD.top + height} L ${PAD.left} ${
    PAD.top + height
  } Z`;
  const pillX = lastYes ? (lastYes.x > PAD.left + width - 60 ? lastYes.x - 61 : lastYes.x + 13) : 0;
  const pillY = lastYes ? Math.max(PAD.top + 4, lastYes.y - 7) : 0;
  if (points.length < 2) {
    return (
      <div className={`probability-chart probability-chart--empty ${tall ? "probability-chart--tall" : ""}`}>
        <p>No matched trades in this range yet. The chart appears after the first on-chain trade.</p>
      </div>
    );
  }

  return (
    <div className={`probability-chart ${tall ? "probability-chart--tall" : ""}`}>
      <div className="chart-legend">
        <span>
          <i style={{ background: "var(--yes)" }} /> {market.outcomes[0].label}
        </span>
        {market.outcomes[1] && (
          <span>
            <i style={{ background: "var(--no)" }} /> {market.outcomes[1].label}
          </span>
        )}
        {market.outcomeCount > 2 && <span className="chart-more">+{market.outcomeCount - 2} more</span>}
      </div>
      <svg viewBox={`0 0 ${WIDTH} ${tall ? HEIGHT + 30 : HEIGHT}`} role="img" aria-label="Probability history">
        <defs>
          <linearGradient id={gradientId} x1="0" x2="0" y1="0" y2="1">
            <stop offset="0%" stopColor="var(--yes)" stopOpacity="0.16" />
            <stop offset="100%" stopColor="var(--yes)" stopOpacity="0" />
          </linearGradient>
        </defs>
        {[0, 25, 50, 75, 100].map((value) => {
          const y = PAD.top + (1 - value / 100) * height;
          return (
            <g key={value}>
              <line
                x1={PAD.left}
                x2={PAD.left + width}
                y1={y}
                y2={y}
                stroke="var(--chart-grid)"
                strokeDasharray={value === 50 ? "0" : "3 5"}
              />
              <text x={PAD.left - 12} y={y + 4} textAnchor="end" className="chart-axis-label">
                {value}%
              </text>
            </g>
          );
        })}
        {labels.map((label, index) => (
          <text
            key={`${label}-${index}`}
            x={PAD.left + (index / (labels.length - 1)) * width}
            y={PAD.top + height + 24}
            textAnchor={index === 0 ? "start" : index === labels.length - 1 ? "end" : "middle"}
            className="chart-axis-label"
          >
            {label}
          </text>
        ))}
        <path d={area} fill={`url(#${gradientId})`} />
        <path d={noPath} fill="none" stroke="var(--no)" strokeWidth="2" opacity="0.64" />
        <path d={yesPath} fill="none" stroke="var(--yes)" strokeWidth="2.6" />
        <circle cx={lastYes.x} cy={lastYes.y} r="5" fill="var(--yes)" />
        <circle cx={lastNo.x} cy={lastNo.y} r="4" fill="var(--no)" />
        <g transform={`translate(${pillX}, ${pillY})`}>
          <rect width="48" height="25" rx="7" fill="var(--ink)" />
          <text x="24" y="17" textAnchor="middle" className="chart-pill">
            {market.yes}%
          </text>
        </g>
      </svg>
    </div>
  );
}
