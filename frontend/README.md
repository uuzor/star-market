# Star Market frontend

A mobile-first prediction-market client for the Star Market stack. The visual
language borrows the density and clarity of Kalshi, Polymarket, and Bayse without
copying their layouts: warm paper background, editorial display type, compact
market cards, a probability chart, and a sticky trade ticket.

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
- `VITE_USDC_CONTRACT_ID` — official Circle testnet USDC SAC used for balances
  and settlement. The current default is `CBIELTK6…`; users need a USDC
  trustline before they can receive or trade it.
- `VITE_CLOB_CONTRACT_ID` — the deployed CLOB contract that receives orders.
- `VITE_GAMMA_API_URL` — Polymarket Gamma endpoint for live market metadata.

## Routes

- `/` — discovery: featured market, category rail, market grid, and activity tape
- `/market/:id` — event header, probability chart, market lines, rules,
  activity, order book, and trade ticket
- `/settlements` — public settlement ledger for every indexed market and pending
  curator request. It shows the creation, Polygon relay, Axelar delivery, and
  resolution transactions with a five-step lifecycle tracker.

## Wiring

- **Wallet:** Freighter is connected through `@stellar/freighter-api`, checked
  against Stellar testnet, and persisted across reloads. The provider also
  watches for account changes and disconnects cleanly. There is no demo wallet.
- **USDC balance:** when a Freighter address is connected, the ticket checks the
  account's official USDC trustline on Horizon, reads the configured SAC through
  Soroban RPC simulation, and offers a Freighter-signed `changeTrust` transaction
  when the trustline is missing. The balance is shown in the header and trade
  ticket, and `Max` uses it.
- **Categories:** category links preserve the active view, show counts, filter
  the market grid and hero, update the detail sidebar, and combine with search
  and sorting.
- **Live markets:** `/api/markets` rows are enriched with Polymarket Gamma
  metadata (`condition_ids` plus tags) so indexed CLOB markets get their real
  title, prices, outcome labels, source link, and category. A row whose Gamma
  metadata cannot be read is omitted rather than invented. Clicking a live
  card loads `/api/markets/:id`, its order book, and its recent trades.
- **Executions:** the ticket builds and signs `split`, `merge`, `place_order`,
  `match_orders`, `cancel_order`, `redeem`, and `refund` through Freighter.
  Buys escrow USDC, sells escrow shares, and the client crosses indexed
  opposite orders after placing. Transaction hashes link to Stellar Expert.
- **Books and ranges:** order-book levels, price history, volume, traders, and
  activity all come from the indexer; empty books and empty charts say so.
- **Multi-outcome markets:** the scoreboard, line list, order book, trade
  ticket, position strip, and mobile bar select any outcome from 2 to 32.

## Current boundary

The UI has no demo or preview dataset. It needs the indexer API for markets,
books, and activity, and Freighter on Stellar testnet for signed transactions.
The product is the CLOB; creator pools are intentionally out of scope.
