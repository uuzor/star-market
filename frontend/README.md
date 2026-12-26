# Star Market frontend

A mobile-first prediction-market client for the Star Market stack. The visual
language borrows the density and clarity of Kalshi, Polymarket, and Bayse without
copying their layouts: warm paper background, editorial display type, compact
market cards, a probability chart, a sticky trade ticket, and a creator-pool flow.

## Run

```bash
cd frontend
npm install
npm run dev
```

The dev server runs on `http://localhost:12000`. Vite proxies `/api` to the
indexer at `http://127.0.0.1:8080`; override it with `VITE_API_BASE_URL` if the
API is elsewhere.

## Routes

- `/` — discovery: featured market, category rail, market grid, activity tape,
  and a creator-pool entry point
- `/market/:id` — event header, probability chart, market lines, rules,
  activity, order book, and trade ticket
- `/pools` — creator-hosted pools, invite links, and a create-pool flow

## Current scope

The UI runs on a curated testnet preview dataset so every market state is
visible without an indexer backfill. The API client already reads `/markets`
and `/markets/:id/book`; when those calls succeed, live book levels replace the
preview order book. Freighter connection reads a real Stellar testnet address
through the official extension API, and a demo/read-only account remains
available. The trade ticket does not sign or submit a Stellar transaction yet;
that transaction builder is the next slice, followed by real pool event
projections.

The frontend is intentionally not a generic Polymarket clone. The differentiated
flow is creator-hosted pools: one market, one shared pot, one invite link.
