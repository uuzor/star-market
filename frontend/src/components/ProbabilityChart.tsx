import { useMemo, useRef, useState } from 'react';
import type { HistoryPoint, MarketOutcome, Timeframe } from '../types';
import { formatProb } from '../utils/format';

interface ProbabilityChartProps {
  history: HistoryPoint[];
  outcomes: MarketOutcome[];
  isBinary?: boolean;
  timeframe: Timeframe;
  onTimeframeChange: (tf: Timeframe) => void;
  height?: number;
  selectedOutcomeIds?: string[];
  onToggleOutcome?: (outcomeId: string) => void;
  compact?: boolean;
  historySource?: 'polymarket' | 'stellar';
}

const TIMEFRAMES: Timeframe[] = ['1H', '6H', '1D', '1W', '1M', 'ALL'];

export function ProbabilityChart({
  history,
  outcomes,
  isBinary = false,
  timeframe,
  onTimeframeChange,
  height = 260,
  selectedOutcomeIds,
  onToggleOutcome,
  compact = false,
  historySource,
}: ProbabilityChartProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  const visibleOutcomes = useMemo(() => {
    if (isBinary) return outcomes.slice(0, 1);
    if (selectedOutcomeIds && selectedOutcomeIds.length > 0) {
      return outcomes.filter((o) => selectedOutcomeIds.includes(o.id));
    }
    return outcomes.slice(0, 4);
  }, [isBinary, outcomes, selectedOutcomeIds]);

  const width = 720;
  const padTop = 18;
  const padBottom = 28;
  const padLeft = 4;
  const padRight = 40;
  const innerW = width - padLeft - padRight;
  const innerH = height - padTop - padBottom;

  // Dynamic Y axis domain for readability while staying within 0-100
  const { yMin, yMax, ticks } = useMemo(() => {
    if (history.length === 0 || visibleOutcomes.length === 0) {
      return { yMin: 0, yMax: 100, ticks: [0, 25, 50, 75, 100] };
    }
    let minVal = 100;
    let maxVal = 0;
    for (const pt of history) {
      for (const out of visibleOutcomes) {
        const v = pt.values[out.id] ?? 0;
        if (v < minVal) minVal = v;
        if (v > maxVal) maxVal = v;
      }
    }
    const span = Math.max(20, maxVal - minVal);
    const pad = span * 0.22;
    const rawMin = Math.max(0, Math.floor((minVal - pad) / 10) * 10);
    const rawMax = Math.min(100, Math.ceil((maxVal + pad) / 10) * 10);
    const lo = rawMax - rawMin < 20 ? Math.max(0, rawMax - 20) : rawMin;
    const hi = rawMax - lo < 20 ? Math.min(100, lo + 20) : rawMax;
    const step = (hi - lo) / 4;
    return {
      yMin: lo,
      yMax: hi,
      ticks: [lo, lo + step, lo + step * 2, lo + step * 3, hi].map((t) => Math.round(t)),
    };
  }, [history, visibleOutcomes]);

  const xFor = (idx: number) => {
    if (history.length <= 1) return padLeft;
    return padLeft + (idx / (history.length - 1)) * innerW;
  };

  const yFor = (val: number) => {
    if (yMax === yMin) return padTop + innerH / 2;
    return padTop + ((yMax - val) / (yMax - yMin)) * innerH;
  };

  const buildPath = (outcomeId: string) => {
    return history
      .map((pt, i) => {
        const x = xFor(i);
        const y = yFor(pt.values[outcomeId] ?? 0);
        return `${i === 0 ? 'M' : 'L'} ${x.toFixed(1)} ${y.toFixed(1)}`;
      })
      .join(' ');
  };

  const buildAreaPath = (outcomeId: string) => {
    if (history.length === 0) return '';
    const line = buildPath(outcomeId);
    const lastX = xFor(history.length - 1).toFixed(1);
    const firstX = xFor(0).toFixed(1);
    const baseY = (padTop + innerH).toFixed(1);
    return `${line} L ${lastX} ${baseY} L ${firstX} ${baseY} Z`;
  };

  const handlePointerMove = (clientX: number) => {
    if (!containerRef.current || history.length === 0) return;
    const rect = containerRef.current.getBoundingClientRect();
    const relX = ((clientX - rect.left) / rect.width) * width;
    const ratio = (relX - padLeft) / innerW;
    const idx = Math.round(Math.max(0, Math.min(1, ratio)) * (history.length - 1));
    setHoverIdx(idx);
  };

  const hoveredPoint = hoverIdx !== null ? history[hoverIdx] : null;
  const xLabelIndices = useMemo(() => {
    if (history.length <= 5) return history.map((_, i) => i);
    return [
      0,
      Math.floor(history.length * 0.25),
      Math.floor(history.length * 0.5),
      Math.floor(history.length * 0.75),
      history.length - 1,
    ];
  }, [history]);

  const primaryBinaryColor = isBinary ? '#1652F0' : '#1652F0';

  return (
    <div className="w-full">
      {/* Multi-outcome clickable legend */}
      {!isBinary && !compact && (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 mb-2">
          {outcomes.slice(0, 4).map((out) => {
            const active = visibleOutcomes.some((v) => v.id === out.id);
            const displayVal = hoveredPoint ? hoveredPoint.values[out.id] : out.probability;
            return (
              <button
                key={out.id}
                type="button"
                onClick={() => onToggleOutcome?.(out.id)}
                className={`inline-flex items-center gap-1.5 text-xs font-medium transition-opacity whitespace-nowrap shrink-0 cursor-pointer ${
                  active ? 'opacity-100' : 'opacity-40 hover:opacity-70'
                }`}
              >
                <span
                  className="w-2.5 h-2.5 rounded-full shrink-0"
                  style={{ backgroundColor: out.color }}
                />
                <span className="text-[#4B5563] dark:text-[#CBD5E1]">{out.label}</span>
                <span className="font-semibold tabular-nums text-[#15181C] dark:text-white">
                  {formatProb(displayVal ?? out.probability)}
                </span>
              </button>
            );
          })}
        </div>
      )}

      {/* SVG Plot Area */}
      <div
        ref={containerRef}
        className="relative w-full select-none touch-none cursor-crosshair"
        onMouseMove={(e) => handlePointerMove(e.clientX)}
        onMouseLeave={() => setHoverIdx(null)}
        onTouchMove={(e) => {
          if (e.touches[0]) handlePointerMove(e.touches[0].clientX);
        }}
        onTouchEnd={() => setHoverIdx(null)}
      >
        <svg
          viewBox={`0 0 ${width} ${height}`}
          className="w-full h-auto block overflow-visible"
          role="img"
          aria-label="Probability over time chart"
        >
          <defs>
            <linearGradient id="polyBinaryGrad" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={primaryBinaryColor} stopOpacity="0.16" />
              <stop offset="100%" stopColor={primaryBinaryColor} stopOpacity="0.01" />
            </linearGradient>
          </defs>

          {/* Horizontal dashed gridlines + right Y axis labels */}
          {ticks.map((tick) => {
            const y = yFor(tick);
            return (
              <g key={tick}>
                <line
                  x1={padLeft}
                  y1={y}
                  x2={width - padRight}
                  y2={y}
                  stroke="currentColor"
                  className="text-[#E5E7EB] dark:text-[#2F4156]"
                  strokeDasharray="3 4"
                  strokeWidth="1"
                />
                <text
                  x={width - padRight + 8}
                  y={y + 4}
                  fontSize="11"
                  fill="currentColor"
                  className="text-[#6B7280] dark:text-[#94A3B8] font-mono-tabular"
                >
                  {tick}%
                </text>
              </g>
            );
          })}

          {/* Binary subtle area gradient */}
          {isBinary && visibleOutcomes[0] && (
            <path d={buildAreaPath(visibleOutcomes[0].id)} fill="url(#polyBinaryGrad)" />
          )}

          {/* Lines */}
          {visibleOutcomes.map((out) => {
            const strokeColor = isBinary ? primaryBinaryColor : out.color;
            return (
              <path
                key={out.id}
                d={buildPath(out.id)}
                fill="none"
                stroke={strokeColor}
                strokeWidth="2.2"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            );
          })}

          {/* Rightmost live dots or hover crosshair */}
          {hoverIdx !== null && hoveredPoint ? (
            <g>
              <line
                x1={xFor(hoverIdx)}
                y1={padTop}
                x2={xFor(hoverIdx)}
                y2={padTop + innerH}
                stroke="currentColor"
                className="text-[#9CA3AF] dark:text-[#64748B]"
                strokeWidth="1"
                strokeDasharray="2 2"
              />
              {visibleOutcomes.map((out) => {
                const v = hoveredPoint.values[out.id] ?? 0;
                const strokeColor = isBinary ? primaryBinaryColor : out.color;
                return (
                  <circle
                    key={out.id}
                    cx={xFor(hoverIdx)}
                    cy={yFor(v)}
                    r="4.5"
                    fill={strokeColor}
                    stroke="#FFFFFF"
                    strokeWidth="2"
                  />
                );
              })}
            </g>
          ) : (
            history.length > 0 &&
            visibleOutcomes.map((out) => {
              const lastIdx = history.length - 1;
              const v = history[lastIdx].values[out.id] ?? 0;
              const strokeColor = isBinary ? primaryBinaryColor : out.color;
              return (
                <circle
                  key={out.id}
                  cx={xFor(lastIdx)}
                  cy={yFor(v)}
                  r="4"
                  fill={strokeColor}
                  stroke="#FFFFFF"
                  strokeWidth="1.5"
                />
              );
            })
          )}

          {/* Bottom X axis time labels */}
          {xLabelIndices.map((idx) => (
            <text
              key={idx}
              x={xFor(idx)}
              y={height - 6}
              textAnchor={idx === 0 ? 'start' : idx === history.length - 1 ? 'end' : 'middle'}
              fontSize="11"
              fill="currentColor"
              className="text-[#6B7280] dark:text-[#94A3B8] font-mono-tabular"
            >
              {history[idx]?.label ?? ''}
            </text>
          ))}
        </svg>

        {/* Floating Tooltip */}
        {hoveredPoint && hoverIdx !== null && (
          <div
            className="pointer-events-none absolute top-2 z-20 rounded-lg border border-[#E5E7EB] dark:border-[#33465D] bg-white/95 dark:bg-[#16222E]/95 backdrop-blur-sm px-2.5 py-2 shadow-md text-xs"
            style={{
              left:
                hoverIdx > history.length * 0.62
                  ? 'auto'
                  : `calc(${(xFor(hoverIdx) / width) * 100}% + 12px)`,
              right:
                hoverIdx > history.length * 0.62
                  ? `calc(${((width - xFor(hoverIdx)) / width) * 100}% + 12px)`
                  : 'auto',
            }}
          >
            <div className="text-[11px] font-medium text-[#6B7280] dark:text-[#94A3B8] mb-1">
              {hoveredPoint.label}
            </div>
            <div className="flex flex-col gap-0.5">
              {visibleOutcomes.map((out) => (
                <div key={out.id} className="flex items-center justify-between gap-4">
                  <span className="flex items-center gap-1.5 text-[#374151] dark:text-[#E2E8F0]">
                    <span
                      className="w-2 h-2 rounded-full shrink-0"
                      style={{ backgroundColor: isBinary ? primaryBinaryColor : out.color }}
                    />
                    <span className="truncate max-w-[120px]">{out.shortLabel ?? out.label}</span>
                  </span>
                  <span className="font-semibold tabular-nums text-[#15181C] dark:text-white">
                    {(hoveredPoint.values[out.id] ?? 0).toFixed(2)}%
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Timeframe selector row */}
      <div className="flex items-center justify-between mt-3 pt-2 border-t border-[#F0F1F3] dark:border-[#2C3E50]">
        <div className="flex items-center gap-1">
          {TIMEFRAMES.map((tf) => {
            const active = timeframe === tf;
            return (
              <button
                key={tf}
                type="button"
                onClick={() => onTimeframeChange(tf)}
                className={`px-2.5 py-1 rounded-md text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  active
                    ? 'bg-[#15181C] text-white dark:bg-white dark:text-[#15181C]'
                    : 'text-[#6B7280] dark:text-[#94A3B8] hover:text-[#15181C] dark:hover:text-white hover:bg-[#F4F5F7] dark:hover:bg-[#27384B]'
                }`}
              >
                {tf}
              </button>
            );
          })}
        </div>
        {!compact && (
          <span className="text-[11px] font-medium text-[#6B7280] dark:text-[#94A3B8] hidden sm:inline">
            {historySource === 'polymarket'
              ? 'Polymarket history (%)'
              : historySource === 'stellar'
                ? 'Stellar CLOB history (%)'
                : 'Implied probability (%)'}
          </span>
        )}
      </div>
    </div>
  );
}
