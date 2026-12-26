import { useId } from "react";
import type { ChartRange, Market } from "../types";

interface ProbabilityChartProps {
  market: Market;
  tall?: boolean;
  range?: ChartRange;
}

const RANGE_LABELS: Record<ChartRange, string[]> = {
  "1H": ["-45m", "-30m", "-15m", "Now"],
  "6H": ["-6h", "-4h", "-2h", "Now"],
  "1D": ["-24h", "-18h", "-12h", "-6h", "Now"],
  "1W": ["Dec 18", "Dec 20", "Dec 22", "Dec 24", "Today"],
  "1M": ["4w", "3w", "2w", "1w", "Today"],
  ALL: ["Dec 18", "Dec 20", "Dec 22", "Dec 24", "Today"],
};

const RANGE_POINTS: Record<ChartRange, number> = {
  "1H": 4,
  "6H": 4,
  "1D": 5,
  "1W": 8,
  "1M": 11,
  ALL: 11,
};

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
  const series = market.sparkline.slice(-RANGE_POINTS[range]);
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
  const labels = RANGE_LABELS[range];

  return (
    <div className={`probability-chart ${tall ? "probability-chart--tall" : ""}`}>
      <div className="chart-legend">
        <span>
          <i style={{ background: "var(--yes)" }} /> {market.outcomes[0].label}
        </span>
        <span>
          <i style={{ background: "var(--no)" }} /> {market.outcomes[1].label}
        </span>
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
            key={label}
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
        <g transform={`translate(${lastYes.x + 13}, ${lastYes.y - 7})`}>
          <rect width="48" height="25" rx="7" fill="var(--ink)" />
          <text x="24" y="17" textAnchor="middle" className="chart-pill">
            {market.yes}%
          </text>
        </g>
      </svg>
    </div>
  );
}
