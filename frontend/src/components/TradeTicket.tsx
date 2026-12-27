import { useEffect, useState } from "react";
import { AlertCircle, Check, ChevronDown, ExternalLink, Info, Loader2, RefreshCw, Wallet, X } from "lucide-react";
import type { Book, Market, OpenOrder, Position } from "../types";
import { fetchMarketOrders, fetchMarketPosition } from "../lib/api";
import {
  PRICE_SCALE,
  SIDE_BUY,
  SIDE_SELL,
  cancelOrder,
  centsToRawPrice,
  matchOrders,
  mergeShares,
  orderIdFromResult,
  placeOrder,
  redeemPosition,
  refundPosition,
  sharesToStroops,
  splitUsdc,
  usdcToStroops,
} from "../lib/clob";
import { useWallet } from "./Wallet";

interface TradeTicketProps {
  market: Market;
  initialOutcome?: number;
  book: Book | null;
  onExecuted?: () => void | Promise<void>;
}

export function TradeTicket({ market, initialOutcome = 0, book, onExecuted }: TradeTicketProps) {
  const [side, setSide] = useState<"Buy" | "Sell">("Buy");
  const [outcomeIndex, setOutcomeIndex] = useState(initialOutcome);
  const [amount, setAmount] = useState("25");
  const [limit, setLimit] = useState("");
  const [mintAmount, setMintAmount] = useState("25");
  const [position, setPosition] = useState<Position | null>(null);
  const [orders, setOrders] = useState<OpenOrder[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [txHash, setTxHash] = useState<string | null>(null);
  const [refreshKey, setRefreshKey] = useState(0);
  const { address, balance, balanceLoading, trustline, trustlineLoading, addTrustline, open, refreshBalance, network } = useWallet();

  const outcome = market.outcomes[outcomeIndex] ?? market.outcomes[0];
  const outcomeBook = book?.outcomes.find((row) => row.outcome === outcomeIndex);
  const best = side === "Buy"
    ? outcomeBook?.asks[0] ?? (outcomeIndex === 0 ? book?.yesAsks[0] : book?.noAsks[0])
    : outcomeBook?.bids[0] ?? (outcomeIndex === 0 ? book?.yesBids[0] : book?.noBids[0]);

  useEffect(() => setOutcomeIndex(initialOutcome), [initialOutcome]);
  useEffect(() => {
    setLimit(String(Math.max(1, Math.min(99, Math.round(best?.price ?? outcome.price)))));
  }, [outcomeIndex, side, best?.price, outcome.price]);

  useEffect(() => {
    if (!address) {
      setPosition(null);
      setOrders([]);
      return;
    }
    let cancelled = false;
    Promise.all([
      fetchMarketPosition(market.id, address),
      fetchMarketOrders(market.id, { owner: address, status: "open", limit: 100 }),
    ])
      .then(([nextPosition, nextOrders]) => {
        if (!cancelled) {
          setPosition(nextPosition);
          setOrders(nextOrders);
        }
      })
      .catch(() => undefined);
    return () => { cancelled = true; };
  }, [address, market.id, refreshKey]);

  const price = Math.max(1, Math.min(99, Number.parseFloat(limit) || 0));
  const inputAmount = Number.parseFloat(amount) || 0;
  const shares = side === "Buy" ? (price > 0 ? inputAmount / (price / 100) : 0) : inputAmount;
  const positionShares = position
    ? position.outcomes[String(outcomeIndex)] ?? (outcomeIndex === 0 ? position.yes : position.no)
    : 0;
  const completeSets = position
    ? Math.min(...Object.values(position.outcomes), position.yes, position.no)
    : 0;
  const insufficientBuy = side === "Buy" && balance !== null && inputAmount > balance;
  const insufficientSell = side === "Sell" && shares > positionShares;
  const busyNow = Boolean(busy);
  const tradingOpen = !market.resolved && market.status === "open";
  const onTestnet = network.toUpperCase().includes("TEST");

  const refreshAll = async () => {
    setRefreshKey((key) => key + 1);
    await refreshBalance();
    try {
      await onExecuted?.();
    } catch {
      // The transaction succeeded; a stale read should not turn it into an error.
    }
  };

  const run = async (label: string, action: () => Promise<string>) => {
    setBusy(label);
    setError(null);
    setNotice(null);
    setTxHash(null);
    try {
      const message = await action();
      setNotice(message);
      await refreshAll();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy(null);
    }
  };

  const submit = () => {
    if (!address) {
      open();
      return;
    }
    if (!onTestnet) {
      setError("Switch Freighter to Stellar Testnet before signing.");
      return;
    }
    if (busyNow || !tradingOpen || trustline === false || inputAmount <= 0 || insufficientBuy || insufficientSell) return;
    void run("Waiting for Freighter…", async () => {
      const rawPrice = centsToRawPrice(price);
      if (rawPrice <= 0n || rawPrice >= BigInt(PRICE_SCALE)) throw new Error("Choose a price between 1¢ and 99¢");
      const amountStroops = side === "Buy"
        ? (usdcToStroops(inputAmount) * BigInt(PRICE_SCALE)) / rawPrice
        : sharesToStroops(shares);
      if (amountStroops <= 0n) throw new Error("Amount is too small");

      const placed = await placeOrder({
        marketId: market.id,
        outcome: outcomeIndex,
        side: side === "Buy" ? SIDE_BUY : SIDE_SELL,
        priceRaw: rawPrice,
        amountStroops,
        address,
      });
      const orderId = orderIdFromResult(placed.value);
      setTxHash(placed.hash);
      setBusy("Matching the book…");

      const opposite = side === "Buy" ? SIDE_SELL : SIDE_BUY;
      const candidates = (await fetchMarketOrders(market.id, { status: "open", limit: 200 }))
        .filter((order) =>
          order.owner !== address &&
          order.outcome === outcomeIndex &&
          order.side === opposite &&
          (side === "Buy" ? centsToRawPrice(order.price) <= rawPrice : centsToRawPrice(order.price) >= rawPrice))
        .sort((a, b) => side === "Buy" ? a.price - b.price : b.price - a.price);

      let remaining = amountStroops;
      for (const candidate of candidates) {
        if (remaining <= 0n) break;
        const available = sharesToStroops(candidate.remaining);
        if (available <= 0n) continue;
        const cross = available < remaining ? available : remaining;
        try {
          await matchOrders(
            side === "Buy" ? orderId : candidate.orderId,
            side === "Buy" ? candidate.orderId : orderId,
            cross,
            address,
          );
          remaining -= cross;
        } catch {
          break;
        }
      }
      const filled = Number(amountStroops - remaining) / 1e7;
      const resting = Number(remaining) / 1e7;
      return filled > 0
        ? `Order #${orderId} filled ${filled.toFixed(2)} shares${resting > 0 ? `; ${resting.toFixed(2)} resting` : ""}.`
        : `Order #${orderId} is resting at ${price.toFixed(0)}¢.`;
    });
  };

  const cancel = (orderId: number) => {
    if (!address) return;
    void run(`Cancelling order #${orderId}…`, async () => {
      const result = await cancelOrder(orderId, address);
      setTxHash(result.hash);
      return `Order #${orderId} cancelled and escrow returned.`;
    });
  };

  const mint = () => {
    if (!address) {
      open();
      return;
    }
    if (!onTestnet) {
      setError("Switch Freighter to Stellar Testnet before signing.");
      return;
    }
    const value = Number.parseFloat(mintAmount) || 0;
    if (value <= 0) return;
    if (trustline === false) {
      setError("Add the official USDC trustline before minting shares.");
      return;
    }
    if (balance !== null && value > balance) {
      setError("Mint amount exceeds your testnet USDC balance.");
      return;
    }
    void run("Minting complete set…", async () => {
      const result = await splitUsdc(market.id, usdcToStroops(value), address);
      setTxHash(result.hash);
      return `Minted ${value.toFixed(2)} shares of each of ${market.outcomeCount} outcomes.`;
    });
  };

  const merge = () => {
    if (!address || completeSets <= 0) return;
    void run("Merging complete set…", async () => {
      const result = await mergeShares(market.id, sharesToStroops(completeSets), address);
      setTxHash(result.hash);
      return `Merged ${completeSets.toFixed(2)} complete sets into USDC.`;
    });
  };

  const redeem = () => {
    if (!address) return;
    void run("Redeeming position…", async () => {
      const result = await redeemPosition(market.id, address);
      setTxHash(result.hash);
      return `Redeemed ${(Number(result.value ?? 0) / 1e7).toFixed(2)} USDC.`;
    });
  };

  const refund = () => {
    if (!address) return;
    void run("Refunding free shares…", async () => {
      const result = await refundPosition(market.id, address);
      setTxHash(result.hash);
      return `Refunded ${(Number(result.value ?? 0) / 1e7).toFixed(2)} USDC.`;
    });
  };

  return (
    <aside className="trade-ticket" id="trade">
      <div className="trade-ticket__topline">
        <div className="segmented">
          {(["Buy", "Sell"] as const).map((item) => (
            <button key={item} className={side === item ? "segmented__item segmented__item--active" : "segmented__item"} onClick={() => setSide(item)}>
              {item}
            </button>
          ))}
        </div>
        <span className="order-type">Limit <ChevronDown size={14} /></span>
      </div>

      <div className="trade-ticket__question">
        <span className="eyebrow">SIGNED ON STELLAR</span>
        <strong>{market.shortTitle}</strong>
      </div>

      <div className="trade-outcomes">
        {market.outcomes.map((item, index) => (
          <button key={item.label} onClick={() => setOutcomeIndex(index)} className={`trade-outcome ${outcomeIndex === index ? "trade-outcome--active" : ""} trade-outcome--${item.tone}`}>
            <span>{item.label}</span>
            <strong>{item.price}¢</strong>
          </button>
        ))}
      </div>

      <div className="ticket-limit-row">
        <label htmlFor="limit-price">Limit price</label>
        <div className="ticket-limit-input">
          <input id="limit-price" inputMode="decimal" value={limit} onChange={(event) => setLimit(event.target.value.replace(/[^0-9.]/g, ""))} aria-label="Limit price in cents" />
          <span>¢</span>
          <button type="button" className="ticket-best" onClick={() => setLimit(String(Math.max(1, Math.min(99, Math.round(best?.price ?? outcome.price)))))}>Best</button>
        </div>
      </div>

      <div className="amount-block">
        <div className="amount-label">
          <span>{side === "Buy" ? "Amount" : "Shares"}</span>
          <span className="balance-label">
            Balance {!address ? "Wallet not connected" : side === "Sell" ? `${positionShares.toFixed(2)} ${outcome.label} shares` : balanceLoading ? "Reading USDC…" : balance === null ? "USDC unavailable" : `${balance.toFixed(2)} USDC`}
          </span>
        </div>
        <div className="amount-input-wrap">
          {side === "Buy" && <span>$</span>}
          <input inputMode="decimal" value={amount} onChange={(event) => setAmount(event.target.value.replace(/[^0-9.]/g, ""))} aria-label={side === "Buy" ? "Trade amount in USDC" : "Shares to sell"} />
          <span className="amount-currency">{side === "Buy" ? "USDC" : "shares"}</span>
        </div>
        <div className="quick-amounts">
          {[10, 25, 50, 100].map((quick) => <button key={quick} onClick={() => setAmount(String(quick))}>+{quick}</button>)}
          <button
            onClick={() => setAmount(side === "Sell" ? positionShares.toFixed(2) : balance === null ? "0" : Math.max(0, balance).toFixed(2))}
            disabled={side === "Buy" ? balance === null : positionShares <= 0}
          >Max</button>
        </div>
      </div>

      <div className="trade-summary">
        <div><span>Estimated shares</span><strong>{shares.toFixed(2)}</strong></div>
        <div><span>{side === "Buy" ? `Payout if ${outcome.label.toLowerCase()} wins` : "Proceeds if filled"}</span><strong className="positive">${(side === "Buy" ? shares : shares * price / 100).toFixed(2)}</strong></div>
        {market.outcomeCount > 2 && <div><span>Outcomes</span><strong>{market.outcomeCount}</strong></div>}
      </div>

      {!tradingOpen && <p className="balance-warning">Trading is closed for this market. Open orders can still be cancelled.</p>}
      {address && trustline === false && (
        <p className="balance-warning">
          Official USDC trustline missing.{" "}
          <button className="ticket-trustline" onClick={() => void addTrustline()} disabled={trustlineLoading}>
            {trustlineLoading ? "Adding…" : "Add trustline"}
          </button>
        </p>
      )}
      {insufficientBuy && <p className="balance-warning">Amount exceeds your official testnet USDC balance.</p>}
      {insufficientSell && <p className="balance-warning">You only hold {positionShares.toFixed(2)} {outcome.label} shares.</p>}
      {error && <p className="trade-feedback trade-feedback--error"><AlertCircle size={14} /> {error}</p>}
      {notice && <p className="trade-feedback"><Check size={14} /> {notice}</p>}
      {txHash && <a className="trade-tx" href={`https://stellar.expert/explorer/testnet/tx/${txHash}`} target="_blank" rel="noreferrer">View transaction <ExternalLink size={12} /></a>}

      <button className="trade-submit" onClick={submit} disabled={busyNow || (!tradingOpen && Boolean(address)) || (Boolean(address) && (trustline === false || inputAmount <= 0 || insufficientBuy || insufficientSell))}>
        {busyNow ? <Loader2 size={17} className="spin" /> : <Wallet size={17} />}
        {!address ? "Connect wallet to trade" : !tradingOpen ? "Trading closed" : busy ? busy : insufficientBuy ? "Insufficient USDC" : insufficientSell ? "Insufficient shares" : side === "Buy" ? `Buy ${outcome.label}` : `Sell ${outcome.label}`}
      </button>

      {address && (
        <div className="ticket-position">
          <div className="ticket-position__head">
            <span>Your position</span>
            <button onClick={() => setRefreshKey((key) => key + 1)} aria-label="Refresh position"><RefreshCw size={13} /></button>
          </div>
          <div className="ticket-position__balances">
            {market.outcomes.map((item, index) => (
              <span key={`${item.label}-${index}`}>
                <b>{(position?.outcomes[String(index)] ?? (index === 0 ? position?.yes : index === 1 ? position?.no : 0) ?? 0).toFixed(2)}</b>{" "}
                {item.label}
              </span>
            ))}
          </div>
          <div className="ticket-mint">
            <input value={mintAmount} onChange={(event) => setMintAmount(event.target.value.replace(/[^0-9.]/g, ""))} aria-label="USDC to split into a complete set" />
            <button type="button" onClick={mint} disabled={busyNow || !tradingOpen || trustline === false}>Mint complete set</button>
            <button type="button" onClick={merge} disabled={busyNow || completeSets <= 0 || market.resolved}>Merge</button>
          </div>
          {market.resolved && <button type="button" className="ticket-redeem" onClick={redeem} disabled={busyNow}>Redeem winning shares</button>}
          {!market.resolved && market.status === "refundable" && <button type="button" className="ticket-redeem" onClick={refund} disabled={busyNow}>Refund free shares</button>}
          {orders.length > 0 && (
            <div className="ticket-orders">
              <div className="ticket-position__head"><span>Open orders</span></div>
              {orders.map((order) => (
                <div className="ticket-order" key={order.orderId}>
                  <span>#{order.orderId} {order.side === SIDE_BUY ? "BUY" : "SELL"} {market.outcomes[order.outcome]?.label ?? `OUTCOME ${order.outcome + 1}`} @ {order.price.toFixed(0)}¢</span>
                  <span>{order.remaining.toFixed(2)} left</span>
                  <button onClick={() => cancel(order.orderId)} disabled={busyNow} aria-label={`Cancel order ${order.orderId}`}><X size={13} /></button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      <p className="trade-disclaimer">
        <Info size={13} /> Testnet only — use Circle's official testnet USDC. Signed limit orders escrow funds or shares; matching is permissionless, and unmatched orders rest on the Stellar book.
      </p>
    </aside>
  );
}
