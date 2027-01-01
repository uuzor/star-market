import { formatProb, getGaugeColor } from '../utils/format';

interface ProbabilityGaugeProps {
  probability: number;
}

export function ProbabilityGauge({ probability }: ProbabilityGaugeProps) {
  const clamped = Math.max(0, Math.min(100, probability));
  const color = getGaugeColor(clamped);
  const radius = 22;
  const circumference = Math.PI * radius; // semicircle length
  const dashOffset = circumference * (1 - clamped / 100);

  return (
    <div className="flex flex-col items-center shrink-0 w-[56px]" aria-label={`${formatProb(clamped)} chance`}>
      <div className="relative w-[56px] h-[30px] overflow-hidden">
        <svg viewBox="0 0 56 32" className="w-[56px] h-[32px]">
          <path
            d="M 6 28 A 22 22 0 0 1 50 28"
            fill="none"
            stroke="currentColor"
            className="text-[#E5E7EB] dark:text-[#2F4156]"
            strokeWidth="4.5"
            strokeLinecap="round"
          />
          <path
            d="M 6 28 A 22 22 0 0 1 50 28"
            fill="none"
            stroke={color}
            strokeWidth="4.5"
            strokeLinecap="round"
            strokeDasharray={circumference}
            strokeDashoffset={dashOffset}
            style={{ transition: 'stroke-dashoffset 0.35s cubic-bezier(0.16, 1, 0.3, 1)' }}
          />
        </svg>
        <span className="absolute inset-x-0 bottom-0 text-center text-[11px] font-bold leading-none tabular-nums text-[#15181C] dark:text-white">
          {formatProb(clamped)}
        </span>
      </div>
      <span className="text-[10px] font-medium text-[#6B7280] dark:text-[#94A3B8] mt-1 leading-none">
        chance
      </span>
    </div>
  );
}
