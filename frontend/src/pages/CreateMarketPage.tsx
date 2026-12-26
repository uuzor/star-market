import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import {
  ArrowRight,
  ArrowUpRight,
  Check,
  CircleAlert,
  Clock3,
  FileSearch,
  Loader2,
  Radio,
  ShieldCheck,
  Sparkles,
} from "lucide-react";
import {
  fetchCuratorRequest,
  previewCuratorReference,
  submitCuratorRequest,
  type CuratorCandidate,
  type CuratorPreview,
  type CuratorRequest,
} from "../lib/api";

type Submission = {
  condition_id: string;
  question: string;
  status: string;
  market_id: string | null;
  market_status?: string | null;
  close_at?: number | null;
  refund_after?: number | null;
  stellar_tx?: string | null;
  relay_tx?: string | null;
  error?: string | null;
  already_indexed?: boolean;
};

const STATUS_COPY: Record<string, { title: string; detail: string }> = {
  queued: {
    title: "Request queued",
    detail: "The curator wallet will sign the Stellar market creation. Keep this page open; it checks again every few seconds.",
  },
  created: {
    title: "Market created on Stellar",
    detail: "The transaction is confirmed. The indexer will project it into the market board shortly.",
  },
  ready: {
    title: "Market is live on Stellar",
    detail: "Trading is open. The result will be relayed through Axelar after the close time.",
  },
  relayed: {
    title: "Result settled through Axelar",
    detail: "The result was relayed to Stellar and the market is resolving.",
  },
  exists: {
    title: "This market is already on Stellar",
    detail: "No new request was needed. Open the market to trade or inspect the order book.",
  },
  error: {
    title: "The curator needs attention",
    detail: "The request is still in the queue and can be retried. Review the error below.",
  },
};

function formatTimestamp(value: number | null | undefined): string {
  if (!value) return "Pending";
  return new Date(value * 1000).toLocaleString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZone: "UTC",
    timeZoneName: "short",
  });
}

function shortId(value: string): string {
  return value.length > 16 ? `${value.slice(0, 10)}…${value.slice(-6)}` : value;
}

function marketPath(conditionId: string): string {
  return `/market/${conditionId.replace(/^0x/, "")}`;
}

export function CreateMarketPage() {
  const [reference, setReference] = useState("");
  const [preview, setPreview] = useState<CuratorPreview | null>(null);
  const [selectedId, setSelectedId] = useState("");
  const [previewing, setPreviewing] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submission, setSubmission] = useState<Submission | null>(null);

  const candidates = preview?.candidates ?? [];
  const selected = useMemo(
    () => candidates.find((candidate) => candidate.condition_id === selectedId) ?? null,
    [candidates, selectedId],
  );
  const eligible = candidates.filter((candidate) => candidate.eligible);

  useEffect(() => {
    if (!submission || submission.status === "exists" || submission.status === "relayed") return;
    let active = true;
    const refresh = () => {
      fetchCuratorRequest(submission.condition_id)
        .then((next: CuratorRequest) => {
          if (active) setSubmission((current) => (current ? { ...current, ...next } : { ...next, market_id: null }));
        })
        .catch(() => undefined);
    };
    const timer = window.setInterval(refresh, 8_000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [submission]);

  const previewMarket = async (event: React.FormEvent) => {
    event.preventDefault();
    const value = reference.trim();
    if (!value) return;
    setPreviewing(true);
    setError(null);
    setSubmission(null);
    try {
      const result = await previewCuratorReference(value);
      setPreview(result);
      setSelectedId(result.candidates.find((candidate) => candidate.eligible)?.condition_id ?? result.candidates[0]?.condition_id ?? "");
    } catch (err) {
      setPreview(null);
      setSelectedId("");
      setError(err instanceof Error ? err.message : "Could not read that market");
    } finally {
      setPreviewing(false);
    }
  };

  const submit = async () => {
    if (!selected || !selected.eligible) return;
    setSubmitting(true);
    setError(null);
    try {
      const result = await submitCuratorRequest(selected.condition_id);
      setSubmission(result);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not queue that market");
    } finally {
      setSubmitting(false);
    }
  };

  const reset = () => {
    setPreview(null);
    setSelectedId("");
    setSubmission(null);
    setError(null);
  };

  const status = submission ? STATUS_COPY[submission.status] : null;
  const canLinkMarket =
    Boolean(submission) &&
    (Boolean(submission?.market_id) || Boolean(submission?.already_indexed) || submission?.status === "created" || submission?.status === "ready");

  return (
    <div className="create-page">
      <section className="create-hero">
        <div className="create-hero__copy">
          <span className="eyebrow"><Sparkles size={13} /> CURATOR REQUEST</span>
          <h1>Turn a Polymarket link into a <em>Stellar market.</em></h1>
          <p>
            Paste a Polymarket market or event link. We read its real condition, check the binary
            V1 rules, and queue it for the curator that creates the Stellar CLOB and registers the
            Axelar result route.
          </p>
          <div className="create-proof">
            <span><ShieldCheck size={14} /> Binary V1 only</span>
            <span><Clock3 size={14} /> 24h close lead</span>
            <span><Radio size={14} /> Axelar settlement</span>
          </div>
        </div>
        <div className="create-hero__steps">
          <div><span>01</span><strong>Paste a link</strong><small>Condition ID also works.</small></div>
          <div><span>02</span><strong>Preview the policy</strong><small>No wallet signature yet.</small></div>
          <div><span>03</span><strong>Curator creates it</strong><small>One signed Stellar transaction.</small></div>
          <div><span>04</span><strong>Result arrives</strong><small>Polygon → Axelar → Stellar.</small></div>
        </div>
      </section>

      {submission && status && (
        <section className={`create-receipt create-receipt--${submission.status}`} aria-live="polite">
          <div className="create-receipt__icon">
            {submission.status === "error" ? <CircleAlert size={23} /> : submission.status === "queued" ? <Clock3 size={23} /> : <Check size={23} />}
          </div>
          <div className="create-receipt__copy">
            <span className="eyebrow">REQUEST STATUS · {submission.status.toUpperCase()}</span>
            <h2>{status.title}</h2>
            <p>{submission.error || status.detail}</p>
            <div className="create-receipt__meta">
              <span>Condition <code>{shortId(submission.condition_id)}</code></span>
              {submission.close_at && <span>Close <code>{formatTimestamp(submission.close_at)}</code></span>}
            </div>
            <div className="create-receipt__actions">
              {canLinkMarket && (
                <Link className="button button--dark" to={marketPath(submission.condition_id)}>
                  Open market <ArrowUpRight size={15} />
                </Link>
              )}
              {submission.stellar_tx && (
                <a className="text-link" href={`https://stellar.expert/explorer/testnet/tx/${submission.stellar_tx}`} target="_blank" rel="noreferrer">
                  Stellar transaction <ArrowUpRight size={13} />
                </a>
              )}
              {submission.relay_tx && (
                <a className="text-link" href={`https://amoy.polygonscan.com/tx/${submission.relay_tx}`} target="_blank" rel="noreferrer">
                  Amoy transaction <ArrowUpRight size={13} />
                </a>
              )}
              <button className="text-link create-reset" onClick={reset}>List another market <ArrowRight size={13} /></button>
            </div>
          </div>
        </section>
      )}

      <section className="create-workspace">
        <div className="create-card">
          <div className="create-card__head">
            <span className="create-step">01</span>
            <div>
              <span className="eyebrow">SOURCE MARKET</span>
              <h2>Find the Polymarket market.</h2>
              <p>Use a <code>/market/…</code> link for one condition, or an <code>/event/…</code> link to choose from its binary markets.</p>
            </div>
          </div>

          <form className="create-search" onSubmit={previewMarket}>
            <label htmlFor="polymarket-reference">Polymarket URL or condition ID</label>
            <div className="create-search__row">
              <div className="create-search__input">
                <FileSearch size={17} />
                <input
                  id="polymarket-reference"
                  value={reference}
                  onChange={(event) => setReference(event.target.value)}
                  placeholder="https://polymarket.com/event/…"
                  autoComplete="off"
                  spellCheck={false}
                />
              </div>
              <button className="button button--dark" type="submit" disabled={previewing || !reference.trim()}>
                {previewing ? <Loader2 size={15} className="spin" /> : <ArrowRight size={15} />}
                {previewing ? "Reading" : "Preview"}
              </button>
            </div>
            <div className="create-examples">
              <span>Try a live example</span>
              <button type="button" onClick={() => setReference("0x010959a0dc02a26610038d024375095c9d5c9b6e5727333f2eb57020263007b3")}>
                0x010959…007b3
              </button>
            </div>
          </form>

          {error && <div className="create-error"><CircleAlert size={16} /> {error}</div>}

          {preview && (
            <div className="candidate-section">
              <div className="candidate-section__head">
                <span className="eyebrow">MATCHES · {candidates.length}</span>
                <span className="candidate-section__hint">{eligible.length} eligible</span>
              </div>
              <div className="candidate-list">
                {candidates.map((candidate) => (
                  <CandidateRow
                    key={candidate.condition_id}
                    candidate={candidate}
                    selected={candidate.condition_id === selectedId}
                    onSelect={() => setSelectedId(candidate.condition_id)}
                  />
                ))}
              </div>
              {eligible.length === 0 && (
                <p className="candidate-empty">None of these markets pass the current Stellar policy. Pick another market or condition ID.</p>
              )}
            </div>
          )}
        </div>

        <aside className="create-review">
          <div className="create-review__top">
            <span className="eyebrow">02 · REVIEW</span>
            <span className={`create-review__badge ${selected?.eligible ? "is-good" : ""}`}>
              {selected?.eligible ? "READY" : "SELECT A MARKET"}
            </span>
          </div>
          {selected ? (
            <>
              <h3>{selected.question}</h3>
              <div className="review-outcomes">
                {selected.outcomes.map((outcome) => (
                  <span key={outcome.label}>
                    <b>{outcome.label}</b>
                    <strong>{outcome.price === null ? "—" : `${outcome.price}¢`}</strong>
                  </span>
                ))}
              </div>
              <div className="review-grid">
                <div><span>Stellar close</span><strong>{formatTimestamp(selected.close_at)}</strong></div>
                <div><span>Refund opens</span><strong>{formatTimestamp(selected.refund_after)}</strong></div>
              </div>
              <div className={`review-rule ${selected.eligible ? "is-good" : "is-bad"}`}>
                {selected.eligible ? <Check size={14} /> : <CircleAlert size={14} />}
                {selected.eligible ? "Passes binary V1, close-lead, and refund checks" : selected.reason}
              </div>
              <div className="review-source">
                <span>Condition</span>
                <code>{shortId(selected.condition_id)}</code>
                <a href={selected.source_url} target="_blank" rel="noreferrer">Source <ArrowUpRight size={12} /></a>
              </div>
              {selected.already_indexed ? (
                <Link className="button button--ink create-submit" to={marketPath(selected.condition_id)}>
                  Already on Stellar <ArrowUpRight size={15} />
                </Link>
              ) : (
                <button className="button button--ink create-submit" onClick={submit} disabled={!selected.eligible || submitting}>
                  {submitting ? <Loader2 size={15} className="spin" /> : <Sparkles size={15} />}
                  {submitting ? "Queueing…" : "Send to curator"}
                </button>
              )}
              <p className="create-review__note">
                The curator wallet signs the Stellar transaction. Your wallet is not asked to sign
                this request. Do not send real money to a testnet market.
              </p>
            </>
          ) : (
            <div className="create-review__empty">
              <span className="create-empty-orb"><FileSearch size={23} /></span>
              <h3>Preview a market first.</h3>
              <p>The review panel will show the exact close time, refund time, outcomes, and policy checks before anything is queued.</p>
            </div>
          )}
        </aside>
      </section>
    </div>
  );
}

function CandidateRow({ candidate, selected, onSelect }: { candidate: CuratorCandidate; selected: boolean; onSelect: () => void }) {
  return (
    <button
      type="button"
      className={`candidate ${selected ? "candidate--selected" : ""} ${candidate.eligible ? "" : "candidate--blocked"}`}
      onClick={onSelect}
      aria-pressed={selected}
    >
      <span className="candidate__radio" aria-hidden="true">{selected && <Check size={12} />}</span>
      <span className="candidate__body">
        <strong>{candidate.question}</strong>
        <small>
          {candidate.version.toUpperCase()} · {candidate.outcomes.map((outcome) => outcome.label).join(" / ")} · closes {formatTimestamp(candidate.close_at)}
        </small>
        {candidate.reason && <em>{candidate.reason}</em>}
      </span>
      <span className={`candidate__status ${candidate.eligible ? "is-good" : "is-bad"}`}>
        {candidate.already_indexed ? "ON STELLAR" : candidate.eligible ? "ELIGIBLE" : "BLOCKED"}
      </span>
    </button>
  );
}
