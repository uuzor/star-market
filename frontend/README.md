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

Stellar reads are configurable in `.env`:

- `VITE_SOROBAN_RPC_URL` — Soroban RPC endpoint, testnet by default.
- `VITE_USDC_CONTRACT_ID` — the USDC SAC used for balances and settlement.
- `VITE_GAMMA_API_URL` — Polymarket Gamma endpoint for live market metadata.

## Routes

- `/` — discovery: featured market, category rail, market grid, activity tape,
  and a creator-pool entry point
- `/market/:id` — event header, probability chart, market lines, rules,
  activity, order book, and trade ticket
- `/pools` — creator-hosted pools, invite links, and a create-pool flow

## Wiring

- **Wallet:** Freighter is connected through `@stellar/freighter-api`, checked
  against Stellar testnet, and persisted across reloads. The provider also
  watches for account changes and disconnects cleanly. A demo account remains
  available for read-only previews.
- **USDC balance:** when a Freighter address is connected, the ticket reads the
  configured USDC SAC through Soroban RPC simulation. The balance is shown in
  the header and trade ticket, and `Max` uses it.
- **Categories:** category links preserve the active view, show counts, filter
  the market grid and hero, update the detail sidebar, and combine with search
  and sorting.
- **Live markets:** `/api/markets` rows are enriched with Polymarket Gamma
  metadata (`condition_ids` plus tags) so indexed CLOB markets get their real
  title, prices, outcome labels, source link, and category. If Gamma is
  unavailable, the row still appears as an on-chain CLOB market. Clicking a
  live card loads `/api/markets/:id` and its real book.
- **Books and ranges:** live order books replace the preview book when the API
  responds; probability range controls are wired.

## Current boundary

The UI runs on a curated testnet preview dataset when no indexer is present, so
every market state is visible without a backfill. Freighter connection and
balance reads are real. The trade ticket does **not** sign or submit an order
yet; that transaction builder is the next slice, along with pool event
projections and pool settlement transactions.

The frontend is intentionally not a generic Polymarket clone. The differentiated
flow is creator-hosted pools: one market, one shared pot, one invite link.
