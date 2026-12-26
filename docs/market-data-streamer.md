# Persistent Alpaca Market-Data Streamer

## Purpose

The API server maintains one authenticated Alpaca stock-data WebSocket, receives completed one-minute bars, stores them in Supabase Postgres, and applies late-trade corrections as upserts. It is a read-only market-data process: it does not use Alpaca's trading API and cannot place orders.

## Runtime controls

| Variable | Default | Meaning |
|---|---:|---|
| `ALPACA_STREAM_ENABLED` | `false` | Explicitly opt in to starting the collector |
| `ALPACA_STREAM_SYMBOL_LIMIT` | `30` | Maximum eligible symbols subscribed at once |
| `ALPACA_STREAM_RETENTION_DAYS` | `30` | Calendar-day retention for minute bars |
| `ALPACA_FEED` | `sip` | Alpaca feed; each stored row records its feed |

The collector reads `ALPACA_API_KEY_ID` and `ALPACA_API_SECRET_KEY` from the process environment. Secrets are never logged.

The default 30-symbol cap is deliberately conservative. The current FinDesk database contains roughly 3,942 eligible/tradable symbols and is on a constrained database tier. Streaming and retaining every one-minute bar for every symbol would create roughly 1.5 million rows per regular session before indexes and metadata. Do not raise the cap to the full universe until database capacity, retention, and Alpaca feed entitlement have been explicitly reviewed.

The symbol selector prioritizes the existing watchlist, then eligible/tradable symbols by descending average dollar volume. It refreshes subscriptions every five minutes. With the current empty watchlist, it selects the most liquid eligible symbols.

## Reliability

- A PostgreSQL session advisory lock elects one collector process and prevents duplicate Alpaca connections when multiple API instances run.
- The connection authenticates before subscribing.
- The collector subscribes only to `bars` and `updatedBars`; trades and quotes are not needed for this bar-building milestone.
- Transport interruptions reconnect with bounded exponential backoff.
- Authentication, feed-entitlement, connection-limit, and subscription-limit errors are marked blocked rather than retried forever.
- Completed bars are validated for symbol, timestamp, finite OHLCV, and valid OHLC relationships.
- Late-trade `updatedBars` are upserted against the same (symbol, timeframe, feed, timestamp) key.
- A serialized persistence queue preserves event order; inserts are chunked to avoid oversized statements.
- Expired rows are removed every six hours.

## Storage contract

`public.market_bars` stores:

- symbol, timeframe (`1Min`), and feed (`iex`, `sip`, or `delayed_sip`)
- bar timestamp and OHLCV
- trade count and VWAP when provided
- source event (`b` completed bar or `u` late update)
- received timestamp for ingestion-latency measurement

The table has RLS enabled and no public/authenticated grants. The API server writes through Drizzle using its server-side database connection. The assistant does not write directly to Supabase.

## Enable after deployment

Set the runtime variables in the private server environment, deploy the reviewed branch, and restart the single always-on FinDesk API process. Confirm the log messages for leader-lock acquisition, authentication, subscription acknowledgement, and successful persistence. The collector remains disabled until `ALPACA_STREAM_ENABLED=true`.

## Current scope and next milestone

This first collector stage maintains a bounded live symbol set. The next scanner milestone should evaluate the entire eligible/tradable universe using batch discovery and market snapshots, then dynamically promote the best candidates into the stream. A full-universe one-minute history store needs a separate storage design (for example, compact five-minute aggregates and/or object storage); it must not be enabled by simply raising the symbol limit.
