import { useCallback, useEffect, useMemo, useState } from 'react';
import { ArrowRight, RefreshCw } from 'lucide-react';
import type { Market } from '../types';
import { fetchSettlements, type ApiSettlement } from '../lib/api';

interface SettlementsViewProps {
  markets: Market[];
  onOpenMarket: (marketId: string) => void;
  onNavigateCreate: () => void;
}

const STAGES = [
  'queued',
  'created',
  'open',
  'closed',
  'paused',
  'refundable',
  'relayed',
  'approval_pending',
  'execution_pending',
  'executed',
  'delivered',
  'resolved',
  'error',
];

export function SettlementsView({
  markets,
  onOpenMarket,
  onNavigateCreate,
}: SettlementsViewProps) {
  const [rows, setRows] = useState<ApiSettlement[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      setRows(await fetchSettlements(200));
      setLastUpdated(new Date());
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not load settlements');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
    const timer = window.setInterval(() => void load(), 20_000);
    return () => window.clearInterval(timer);
  }, [load]);

  const marketByCondition = useMemo(() => {
    const map = new Map<string, Market>();
    for (const market of markets) {
      if (market.conditionId) map.set(market.conditionId.replace(/^0x/, '').toLowerCase(), market);
    }
    return map;
  }, [markets]);

  return (
    <div className="max-w-[1440px] mx-auto px-4 lg:px-6 py-6">
      <div className="flex flex-wrap items-end justify-between gap-4 mb-5">
        <div>
          <div className="text-[11px] font-semibold uppercase tracking-wider text-[#1652F0] dark:text-[#60A5FA]">
            Settlement ledger
          </div>
          <h1 className="mt-1 text-2xl font-bold tracking-tight text-[#15181C] dark:text-white">
            Polygon → Axelar → Stellar
          </h1>
          <p className="mt-1 text-sm text-[#6B7280] dark:text-[#94A3B8]">
            Every result relay is shown at its last confirmed stage. USDC never leaves Stellar.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void load()}
            className="h-9 px-3 rounded-lg border border-[#E5E7EB] dark:border-[#33465D] bg-white dark:bg-[#233242] text-xs font-semibold text-[#374151] dark:text-[#CBD5E1] flex items-center gap-1.5 hover:bg-[#F8F9FA] dark:hover:bg-[#2A3B4E]"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
          <button
            type="button"
            onClick={onNavigateCreate}
            className="h-9 px-3 rounded-lg bg-[#1652F0] hover:bg-[#1040C8] text-white text-xs font-semibold"
          >
            Create market
          </button>
        </div>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2 mb-5">
        {STAGES.map((stage) => {
          const count = rows.filter((row) => row.stage === stage).length;
          return (
            <div
              key={stage}
              className="rounded-lg border border-[#E5E7EB] dark:border-[#2C3E50] bg-white dark:bg-[#233242] px-3 py-2"
            >
              <div className="text-[11px] font-medium capitalize text-[#6B7280] dark:text-[#94A3B8]">
                {stage}
              </div>
              <div className="mt-0.5 text-lg font-bold tabular-nums text-[#15181C] dark:text-white">
                {count}
              </div>
            </div>
          );
        })}
      </div>

      <div className="rounded-xl border border-[#E5E7EB] dark:border-[#2C3E50] bg-white dark:bg-[#233242] overflow-hidden">
        <div className="flex items-center justify-between px-4 py-3 border-b border-[#E5E7EB] dark:border-[#2C3E50]">
          <span className="text-sm font-semibold text-[#15181C] dark:text-white">
            Relay queue ({rows.length})
          </span>
          <span className="text-[11px] text-[#6B7280] dark:text-[#94A3B8]">
            {lastUpdated ? `Updated ${lastUpdated.toLocaleTimeString()}` : 'Loading'}
          </span>
        </div>

        {error && <div className="px-4 py-3 text-sm text-[#DC3545]">{error}</div>}
        {!error && rows.length === 0 && !loading && (
          <div className="px-4 py-12 text-center text-sm text-[#6B7280] dark:text-[#94A3B8]">
            No settlement rows yet. A market appears here after a creator lists it.
          </div>
        )}

        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-[11px] font-semibold uppercase tracking-wide text-[#6B7280] dark:text-[#94A3B8] border-b border-[#E5E7EB] dark:border-[#2C3E50]">
                <th className="px-4 py-2.5">Market</th>
                <th className="px-3 py-2.5">Stage</th>
                <th className="px-3 py-2.5">Winner</th>
                <th className="px-3 py-2.5">Axelar message</th>
                <th className="px-3 py-2.5">Stellar tx</th>
                <th className="px-4 py-2.5 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#F0F1F3] dark:divide-[#2C3E50]">
              {rows.map((row) => {
                const market = marketByCondition.get(
                  row.condition_id.replace(/^0x/, '').toLowerCase(),
                );
                return (
                  <tr key={row.condition_id} className="align-top">
                    <td className="px-4 py-3 min-w-[260px]">
                      <div className="font-semibold text-[#15181C] dark:text-white line-clamp-2">
                        {row.question || market?.title || row.condition_id.slice(0, 16)}
                      </div>
                      <div className="mt-0.5 text-[11px] text-[#6B7280] dark:text-[#94A3B8]">
                        {row.close_at
                          ? `Closes ${new Date(row.close_at * 1_000).toLocaleString()}`
                          : 'Close time pending'}
                      </div>
                    </td>
                    <td className="px-3 py-3">
                      <span className="inline-flex rounded-full bg-[#EEF2FF] dark:bg-[#1652F0]/20 px-2 py-0.5 text-[11px] font-semibold capitalize text-[#1652F0] dark:text-[#93C5FD]">
                        {row.stage}
                      </span>
                      {row.error && (
                        <div className="mt-1 max-w-[220px] text-[11px] text-[#DC3545] line-clamp-2">
                          {row.error}
                        </div>
                      )}
                    </td>
                    <td className="px-3 py-3 text-xs text-[#374151] dark:text-[#E2E8F0]">
                      {row.winning_outcome === null
                        ? '—'
                        : row.winning_outcome === 255
                          ? 'Void / refund'
                          : (market?.outcomes[row.winning_outcome]?.label ??
                            `Outcome ${row.winning_outcome + 1}`)}
                    </td>
                    <td className="px-3 py-3 text-xs">
                      {row.message_id ? (
                        <span className="font-mono-tabular text-[#374151] dark:text-[#E2E8F0]">
                          {row.message_id.slice(0, 10)}…{row.message_id.slice(-6)}
                        </span>
                      ) : row.relay_tx ? (
                        <span className="text-[#0F9D58]">Broadcast</span>
                      ) : (
                        <span className="text-[#6B7280]">Waiting</span>
                      )}
                    </td>
                    <td className="px-3 py-3 text-xs">
                      {row.execution_tx || row.resolve_tx ? (
                        <span className="font-mono-tabular text-[#374151] dark:text-[#E2E8F0]">
                          {(row.execution_tx || row.resolve_tx || '').slice(0, 8)}…
                        </span>
                      ) : (
                        <span className="text-[#6B7280]">—</span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-right">
                      {market ? (
                        <button
                          type="button"
                          onClick={() => onOpenMarket(market.id)}
                          className="inline-flex items-center gap-1 rounded-md bg-[#F4F5F7] dark:bg-[#16222E] px-2.5 py-1.5 text-xs font-semibold text-[#374151] dark:text-[#CBD5E1] hover:bg-[#E5E7EB] dark:hover:bg-[#2C3F54]"
                        >
                          Trade <ArrowRight className="w-3 h-3" />
                        </button>
                      ) : (
                        <span className="text-[11px] font-medium text-[#6B7280] dark:text-[#94A3B8]">
                          Pending index
                        </span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
