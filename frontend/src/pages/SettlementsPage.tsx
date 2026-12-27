import { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import {
  ArrowUpRight,
  Check,
  CircleAlert,
  Clock3,
  RefreshCw,
  Waypoints,
} from "lucide-react";
import {
  fetchGammaMarket,
  fetchSettlements,
  type ApiSettlement,
} from "../lib/api";

const STAGE_LABEL: Record<string, string> = {
  queued: "Queued",
  created: "Created",
  open: "Open",
  closed: "Awaiting result",
  relayed: "Relaying",
  delivered: "Settled",
  resolved: "Resolved by resolver",
  refundable: "Refundable",
  error: "Error",
};

const STELLAR_EXPLORER = "https://stellar.expert/explorer/testnet/tx/";
const POLYGON_EXPLORER = "https://amoy.polygonscan.com/tx/";
const POLL_MS = 20_000;

type StepState = "done" | "current" | "pending" | "skipped";

interface ProgressStep {
  key: string;
  title: string;
  detail: string;
  state: StepState;
  href?: string;
  linkLabel?: string;
  tx?: string;
}

function formatUnix(value: number | null): string {
  if (!value) return "Not set";
  return new Date(value * 1000).toLocaleString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

function formatIso(value: string | null): string {
  if (!value) return "Unknown";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

function shortHash(value: string): string {
  const clean = value.replace(/^0x/, "");
  return clean.length > 20 ? `${clean.slice(0, 10)}…${clean.slice(-6)}` : value;
}

function outcomeLabel(value: number | null): string {
  if (value === null) return "Pending";
  if (value === 255) return "VOID";
  if (value === 0) return "YES";
  if (value === 1) return "NO";
  return `OUTCOME ${value}`;
}

function outcomeTone(value: number | null): string {
  if (value === 0) return "yes";
  if (value === 1) return "no";
  if (value === 255) return "void";
  if (value === null) return "pending";
  return "other";
}

function buildSteps(row: ApiSettlement): ProgressStep[] {
  const now = Date.now() / 1000;
  const resolved = row.winning_outcome !== null;
  const resolver = row.settled_via === "resolver" && resolved;
  const closed = row.close_at !== null && now >= row.close_at;
  const steps: ProgressStep[] = [
    {
      key: "created",
      title: "Created on Stellar",
      detail:
        row.creation_ledger !== null
          ? `Ledger ${row.creation_ledger.toLocaleString()}`
          : row.created_at
            ? formatIso(row.created_at)
            : "Waiting for the creation event",
      state: row.creation_tx ? "done" : "pending",
      href: row.creation_tx ? `${STELLAR_EXPLORER}${row.creation_tx}` : undefined,
      linkLabel: "Creation tx",
      tx: row.creation_tx ?? undefined,
    },
    {
      key: "closed",
      title: "Trading closed",
      detail: row.close_at ? formatUnix(row.close_at) : "Close time not indexed",
      state: closed ? "done" : "pending",
    },
    {
      key: "relayed",
      title: "Result relayed on Polygon",
      detail: row.relay_tx
        ? "relayResult confirmed"
        : resolver
          ? "Bypassed by resolver"
          : "No relay transaction recorded",
      state: row.relay_tx ? "done" : resolver ? "skipped" : "pending",
      href: row.relay_tx ? `${POLYGON_EXPLORER}${row.relay_tx}` : undefined,
      linkLabel: "Amoy tx",
      tx: row.relay_tx ?? undefined,
    },
    {
      key: "delivered",
      title: "Delivered via Axelar",
      detail: row.delivery_tx
        ? "Axelar GMP delivery confirmed"
        : resolver
          ? "Resolved on Stellar directly"
          : "Waiting for delivery",
      state: row.delivery_tx ? "done" : resolver ? "skipped" : "pending",
      href: row.delivery_tx ? `${STELLAR_EXPLORER}${row.delivery_tx}` : undefined,
      linkLabel: "Delivery tx",
      tx: row.delivery_tx ?? undefined,
    },
    {
      key: "resolved",
      title: "Resolved",
      detail:
        row.winning_outcome === null
          ? "Waiting for the winning outcome"
          : `Outcome ${outcomeLabel(row.winning_outcome)}`,
      state: resolved ? "done" : "pending",
      href:
        row.resolve_tx && row.resolve_tx !== row.delivery_tx
          ? `${STELLAR_EXPLORER}${row.resolve_tx}`
          : undefined,
      linkLabel: "Resolve tx",
      tx: row.resolve_tx && row.resolve_tx !== row.delivery_tx ? row.resolve_tx : undefined,
    },
  ];

  const currentIndex = steps.findIndex((step) => step.state === "pending");
  if (currentIndex >= 0) steps[currentIndex] = { ...steps[currentIndex], state: "current" };
  return steps;
}

function stageTone(stage: string): string {
  return stage.replace(/[^a-z-]/g, "");
}

export function SettlementsPage() {
  const [rows, setRows] = useState<ApiSettlement[]>([]);
  const [titles, setTitles] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const next = await fetchSettlements(100);
      setRows(next);
      setLastUpdated(new Date());

      const missing = next.filter((row) => !row.question && row.market_id);
      if (missing.length > 0) {
        const results = await Promise.allSettled(
          missing.map((row) => fetchGammaMarket(row.market_id as string)),
        );
        const additions: Record<string, string> = {};
        results.forEach((result, index) => {
          if (result.status === "fulfilled" && result.value) {
            additions[missing[index].market_id as string] = result.value.title;
          }
        });
        if (Object.keys(additions).length > 0) {
          setTitles((previous) => ({ ...previous, ...additions }));
        }
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not load settlements");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
    const timer = window.setInterval(() => void load(), POLL_MS);
    return () => window.clearInterval(timer);
  }, [load]);

  const summary = useMemo(
    () => [
      { label: "Markets", value: rows.length, tone: "total" },
      { label: "Open", value: rows.filter((row) => row.stage === "open").length, tone: "open" },
      {
        label: "Awaiting result",
        value: rows.filter((row) => ["closed", "relayed"].includes(row.stage)).length,
        tone: "waiting",
      },
      {
        label: "Settled",
        value: rows.filter((row) => ["delivered", "resolved"].includes(row.stage)).length,
        tone: "settled",
      },
      { label: "Needs attention", value: rows.filter((row) => row.stage === "error").length, tone: "error" },
    ],
    [rows],
  );

  return (
    <div className="settlements-page">
      <section className="settlements-hero" aria-labelledby="settlements-title">
        <div className="settlements-hero__copy">
          <span className="eyebrow">
            <Waypoints size={13} /> SETTLEMENT LEDGER
          </span>
          <h1 id="settlements-title">
            Every market.
            <br />
            <em>Every hop.</em>
          </h1>
          <p>
            Follow each Stellar CLOB market from creation to close, through the
            Polygon relay and Axelar delivery, down to the final payout. Every
            transaction links to its explorer.
          </p>
          <div className="settlements-hero__actions">
            <button className="button button--dark" onClick={() => void load()} disabled={loading}>
              <RefreshCw size={15} className={loading ? "spin" : undefined} />
              {loading ? "Refreshing" : "Refresh ledger"}
            </button>
            <Link to="/create" className="button button--ghost">
              List a market <ArrowUpRight size={14} />
            </Link>
          </div>
        </div>

        <div className="settlements-hero__readout" aria-label="Settlement index status">
          <span>LIVE INDEX</span>
          <strong>{rows.length}</strong>
          <small>markets tracked</small>
          <div>
            <span>Last update</span>
            <b>{lastUpdated ? lastUpdated.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", second: "2-digit" }) : "Waiting"}</b>
          </div>
          <div>
            <span>Auto refresh</span>
            <b>20 seconds</b>
          </div>
        </div>
      </section>

      <section className="settlements-summary" aria-live="polite" aria-label="Settlement summary">
        {summary.map((item) => (
          <div key={item.label} className={`settlements-summary__item settlements-summary__item--${item.tone}`}>
            <span>{item.label}</span>
            <strong>{item.value}</strong>
          </div>
        ))}
      </section>

      {error && (
        <div className="settlements-alert" role="alert">
          <CircleAlert size={17} />
          <div>
            <strong>Settlement API unavailable</strong>
            <p>{error}</p>
          </div>
          <button className="text-link" onClick={() => void load()}>Retry</button>
        </div>
      )}

      <section className="settlement-list" aria-busy={loading} aria-labelledby="settlement-list-title">
        <div className="section-heading">
          <div>
            <div className="section-kicker">
              <Waypoints size={14} /> LIFECYCLE
            </div>
            <h2 id="settlement-list-title">Market settlements</h2>
          </div>
          <span className="live-index">
            <i /> {loading ? "Syncing" : "On-chain"}
          </span>
        </div>

        {loading && rows.length === 0 && (
          <div className="settlement-loading">
            <RefreshCw size={20} className="spin" /> Reading the settlement ledger…
          </div>
        )}

        {!loading && !error && rows.length === 0 && (
          <div className="empty-state">
            <h3>No markets indexed yet</h3>
            <p>List a Polymarket condition to create the first Stellar settlement row.</p>
            <Link to="/create" className="button button--dark">List a market</Link>
          </div>
        )}

        {rows.map((row) => {
          const title =
            row.question ??
            (row.market_id ? titles[row.market_id] : null) ??
            "Polymarket market";
          const steps = buildSteps(row);
          const outcome = outcomeLabel(row.winning_outcome);
          return (
            <article
              className={`settlement-row settlement-row--${stageTone(row.stage)}`}
              key={`${row.condition_id}-${row.market_id ?? "request"}`}
            >
              <div className="settlement-row__head">
                <div className="settlement-row__identity">
                  <div className="settlement-title-line">
                    {row.market_id ? (
                      <Link className="settlement-title" to={`/market/${row.market_id}`}>
                        {title}
                      </Link>
                    ) : (
                      <span className="settlement-title">{title}</span>
                    )}
                    <span className={`settlement-pill settlement-pill--${stageTone(row.stage)}`}>
                      {STAGE_LABEL[row.stage] ?? row.stage}
                    </span>
                  </div>
                  <div className="settlement-meta">
                    <span className="settlement-condition" title={row.condition_id}>
                      {shortHash(row.condition_id)}
                    </span>
                    {row.close_at !== null && (
                      <span>
                        <Clock3 size={12} /> Closes {formatUnix(row.close_at)}
                      </span>
                    )}
                    {row.refund_after !== null && <span>Refund opens {formatUnix(row.refund_after)}</span>}
                    {row.settled_via && <span>via {row.settled_via}</span>}
                  </div>
                </div>
                <div className={`settlement-outcome settlement-outcome--${outcomeTone(row.winning_outcome)}`}>
                  <span>Outcome</span>
                  <strong>{outcome}</strong>
                </div>
              </div>

              <ol className="settlement-progress" aria-label={`Settlement progress for ${title}`}>
                {steps.map((step) => (
                  <li
                    key={step.key}
                    className={`settlement-step settlement-step--${step.state}`}
                    aria-current={step.state === "current" ? "step" : undefined}
                  >
                    <span className="settlement-step__dot" aria-hidden="true">
                      {step.state === "done" ? <Check size={10} /> : step.state === "skipped" ? "–" : null}
                    </span>
                    <div>
                      <strong>{step.title}</strong>
                      <small>{step.detail}</small>
                      {step.href && step.linkLabel && (
                        <a
                          className="settlement-tx"
                          href={step.href}
                          target="_blank"
                          rel="noreferrer"
                          title={step.tx}
                        >
                          {step.linkLabel}
                          {step.tx && <span className="settlement-tx__hash">{shortHash(step.tx)}</span>}
                          <ArrowUpRight size={11} />
                        </a>
                      )}
                    </div>
                  </li>
                ))}
              </ol>

              {row.error && (
                <div className="settlement-error">
                  <CircleAlert size={14} /> {row.error}
                </div>
              )}
            </article>
          );
        })}
      </section>
    </div>
  );
}
