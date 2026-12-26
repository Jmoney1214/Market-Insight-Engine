import { lt, sql } from "drizzle-orm";
import { db, marketBarsTable, pool } from "@workspace/db";
import type { NewMarketBarRow } from "@workspace/db";
import { alpacaFeed, hasAlpaca } from "./providers/config.js";
import { logger } from "./logger.js";

const ADVISORY_LOCK_KEY = "721045133271";
const SYMBOL_REFRESH_MS = 5 * 60 * 1000;
const RETENTION_SWEEP_MS = 6 * 60 * 60 * 1000;
const DEFAULT_SYMBOL_LIMIT = 30;
const MAX_SYMBOL_LIMIT = 5000;
const RECONNECT_BASE_MS = 1_000;
const RECONNECT_MAX_MS = 60_000;

type StreamState =
  | "disabled"
  | "starting"
  | "standby"
  | "connecting"
  | "authenticated"
  | "subscribed"
  | "reconnecting"
  | "blocked"
  | "error";

export type MarketDataStreamStatus = {
  enabled: boolean;
  state: StreamState;
  feed: string;
  subscribedSymbols: number;
  eligibleUniverseSymbols: number;
  excludedByLimit: number;
  barsReceived: number;
  barsPersisted: number;
  reconnectAttempts: number;
  lastMessageAt: string | null;
  lastBarAt: string | null;
  lastPersistedAt: string | null;
  lastError: string | null;
};

type AlpacaBarEvent = {
  T?: string;
  S?: string;
  t?: string;
  o?: number;
  h?: number;
  l?: number;
  c?: number;
  v?: number;
  n?: number;
  vw?: number;
};

type PoolConnection = {
  query<T extends Record<string, unknown> = Record<string, unknown>>(
    text: string,
    values?: any[],
  ): Promise<{ rows: T[]; rowCount: number | null }>;
  on(event: "error", listener: (err: Error) => void): unknown;
  release(err?: Error | boolean): void;
};
type UniverseRow = { symbol: string; universe_count: number | string };

const status: MarketDataStreamStatus = {
  enabled: false,
  state: "disabled",
  feed: alpacaFeed,
  subscribedSymbols: 0,
  eligibleUniverseSymbols: 0,
  excludedByLimit: 0,
  barsReceived: 0,
  barsPersisted: 0,
  reconnectAttempts: 0,
  lastMessageAt: null,
  lastBarAt: null,
  lastPersistedAt: null,
  lastError: null,
};

let started = false;
let stopping = false;
let fatalStreamError = false;
let socket: WebSocket | null = null;
let lockClient: PoolConnection | null = null;
let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
let lockRetryTimer: ReturnType<typeof setTimeout> | null = null;
let symbolRefreshTimer: ReturnType<typeof setInterval> | null = null;
let retentionTimer: ReturnType<typeof setInterval> | null = null;
let subscribed = new Set<string>();
let persistQueue: Promise<void> = Promise.resolve();

function configuredSymbolLimit(): number {
  const raw = Number(process.env["ALPACA_STREAM_SYMBOL_LIMIT"] ?? DEFAULT_SYMBOL_LIMIT);
  if (!Number.isInteger(raw) || raw < 1) return DEFAULT_SYMBOL_LIMIT;
  return Math.min(raw, MAX_SYMBOL_LIMIT);
}

function configuredRetentionDays(): number {
  const raw = Number(process.env["ALPACA_STREAM_RETENTION_DAYS"] ?? "30");
  if (!Number.isInteger(raw) || raw < 2) return 30;
  return Math.min(raw, 365);
}

/** Pure boundary parser shared by the live collector and its tests. */
export function parseAlpacaMinuteBar(
  event: AlpacaBarEvent,
  feed: string,
  receivedAt = new Date(),
): NewMarketBarRow | null {
  if (event.T !== "b" && event.T !== "u") return null;
  const symbol = typeof event.S === "string" ? event.S.toUpperCase() : "";
  if (!/^[A-Z][A-Z0-9.-]{0,9}$/.test(symbol)) return null;
  if (!["iex", "sip", "delayed_sip"].includes(feed)) return null;

  const timestamp = typeof event.t === "string" ? Date.parse(event.t) : NaN;
  const values = [event.o, event.h, event.l, event.c, event.v];
  if (!Number.isFinite(timestamp) || values.some((value) => typeof value !== "number" || !Number.isFinite(value))) {
    return null;
  }

  const open = event.o as number;
  const high = event.h as number;
  const low = event.l as number;
  const close = event.c as number;
  const volume = event.v as number;
  if (
    open <= 0 ||
    high <= 0 ||
    low <= 0 ||
    close <= 0 ||
    volume < 0 ||
    !Number.isSafeInteger(volume) ||
    high < low ||
    high < open ||
    high < close ||
    low > open ||
    low > close
  ) {
    return null;
  }

  const tradeCount =
    typeof event.n === "number" && Number.isInteger(event.n) && event.n >= 0
      ? event.n
      : null;
  const vwap =
    typeof event.vw === "number" && Number.isFinite(event.vw) && event.vw > 0
      ? event.vw
      : null;

  return {
    symbol,
    timeframe: "1Min",
    feed,
    barAt: new Date(timestamp),
    open,
    high,
    low,
    close,
    volume: Math.trunc(volume),
    tradeCount,
    vwap,
    sourceEvent: event.T,
    receivedAt,
  };
}

export function reconnectDelayMs(attempt: number): number {
  const safeAttempt = Math.max(0, Math.min(Math.trunc(attempt), 16));
  return Math.min(RECONNECT_MAX_MS, RECONNECT_BASE_MS * 2 ** safeAttempt);
}

export function getMarketDataStreamStatus(): MarketDataStreamStatus {
  return { ...status };
}

async function loadStreamSymbols(): Promise<string[]> {
  if (!lockClient) throw new Error("Market-data stream leader lock is not held");
  const limit = configuredSymbolLimit();
  const result = await lockClient.query<UniverseRow>(
    `SELECT s.symbol, count(*) OVER() AS universe_count
       FROM public.symbols AS s
      WHERE s.eligible IS TRUE
        AND s.tradable IS TRUE
      ORDER BY
        CASE WHEN EXISTS (
          SELECT 1 FROM public.watchlist AS w
           WHERE upper(w.ticker) = s.symbol
        ) THEN 0 ELSE 1 END,
        s.avg_dollar_volume DESC NULLS LAST,
        s.symbol ASC
      LIMIT $1`,
    [limit],
  );
  const symbols = result.rows
    .map((row) => row.symbol.toUpperCase())
    .filter((symbol) => /^[A-Z][A-Z0-9.-]{0,9}$/.test(symbol));
  status.eligibleUniverseSymbols = Number(result.rows[0]?.universe_count ?? 0);
  status.excludedByLimit = Math.max(0, status.eligibleUniverseSymbols - symbols.length);
  return [...new Set(symbols)];
}

async function persistBars(events: NewMarketBarRow[]): Promise<void> {
  if (events.length === 0) return;
  const unique = new Map<string, NewMarketBarRow>();
  for (const event of events) {
    unique.set(`${event.symbol}|${event.feed}|${event.barAt.toISOString()}`, event);
  }
  const rows = [...unique.values()];
  const chunkSize = 250;
  for (let offset = 0; offset < rows.length; offset += chunkSize) {
    const chunk = rows.slice(offset, offset + chunkSize);
    await db
      .insert(marketBarsTable)
      .values(chunk)
      .onConflictDoUpdate({
        target: [
          marketBarsTable.symbol,
          marketBarsTable.timeframe,
          marketBarsTable.feed,
          marketBarsTable.barAt,
        ],
        set: {
          open: sql`excluded.open`,
          high: sql`excluded.high`,
          low: sql`excluded.low`,
          close: sql`excluded.close`,
          volume: sql`excluded.volume`,
          tradeCount: sql`excluded.trade_count`,
          vwap: sql`excluded.vwap`,
          sourceEvent: sql`excluded.source_event`,
          receivedAt: sql`excluded.received_at`,
        },
      });
    status.barsPersisted += chunk.length;
  }
  status.lastPersistedAt = new Date().toISOString();
}

async function sweepRetention(): Promise<void> {
  const cutoff = new Date(Date.now() - configuredRetentionDays() * 86_400_000);
  await db.delete(marketBarsTable).where(lt(marketBarsTable.barAt, cutoff));
  logger.info({ retentionDays: configuredRetentionDays() }, "Market-bar retention sweep completed");
}

function sendSubscription(action: "subscribe" | "unsubscribe", symbols: string[]): void {
  if (!socket || socket.readyState !== WebSocket.OPEN || symbols.length === 0) return;
  socket.send(JSON.stringify({ action, bars: symbols, updatedBars: symbols }));
}

async function refreshSubscription(initial = false): Promise<void> {
  if (!socket || socket.readyState !== WebSocket.OPEN) return;
  const next = new Set(await loadStreamSymbols());
  const additions = [...next].filter((symbol) => !subscribed.has(symbol));
  const removals = [...subscribed].filter((symbol) => !next.has(symbol));

  if (initial) {
    if (next.size === 0) {
      status.state = "error";
      status.lastError = "No eligible, tradable symbols are available to subscribe.";
      return;
    }
    sendSubscription("subscribe", [...next]);
  } else {
    sendSubscription("subscribe", additions);
    sendSubscription("unsubscribe", removals);
  }

  subscribed = next;
  status.subscribedSymbols = next.size;
  status.state = "subscribed";
  logger.info(
    { subscribedSymbols: next.size, added: additions.length, removed: removals.length, feed: status.feed },
    "Alpaca market-data subscription refreshed",
  );
}

function scheduleReconnect(): void {
  if (stopping || fatalStreamError || reconnectTimer || !lockClient) return;
  const delay = reconnectDelayMs(status.reconnectAttempts);
  status.reconnectAttempts += 1;
  status.state = "reconnecting";
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    void connectStream();
  }, delay);
}

function isFatalAlpacaError(message: string): boolean {
  const lower = message.toLowerCase();
  return (
    lower.includes("not authorized") ||
    lower.includes("unauthorized") ||
    lower.includes("insufficient subscription") ||
    lower.includes("subscription limit") ||
    lower.includes("connection limit exceeded") ||
    lower.includes("invalid api key")
  );
}

function handleMessage(raw: string): void {
  let decoded: unknown;
  try {
    decoded = JSON.parse(raw);
  } catch {
    status.lastError = "Alpaca sent a non-JSON WebSocket message.";
    return;
  }
  const messages = Array.isArray(decoded) ? decoded : [decoded];
  const bars: NewMarketBarRow[] = [];

  for (const value of messages) {
    if (!value || typeof value !== "object") continue;
    const message = value as Record<string, unknown>;
    status.lastMessageAt = new Date().toISOString();

    if (message["T"] === "error") {
      const detail = String(message["msg"] ?? "Unknown Alpaca stream error");
      status.lastError = detail.slice(0, 300);
      logger.error({ code: message["code"], message: status.lastError }, "Alpaca stream rejected a request");
      if (isFatalAlpacaError(detail) || [401, 403, 406, 409].includes(Number(message["code"]))) {
        fatalStreamError = true;
        status.state = "blocked";
        socket?.close();
      }
      continue;
    }

    if (message["T"] === "success" && message["msg"] === "authenticated") {
      status.state = "authenticated";
      status.reconnectAttempts = 0;
      status.lastError = null;
      void refreshSubscription(true).catch((err) => {
        status.lastError = String(err).slice(0, 300);
        status.state = "error";
        logger.error({ err }, "Alpaca subscription setup failed");
        socket?.close();
      });
      continue;
    }

    if (message["T"] === "subscription") {
      status.state = "subscribed";
      continue;
    }

    if (message["T"] === "b" || message["T"] === "u") {
      const parsed = parseAlpacaMinuteBar(message as AlpacaBarEvent, status.feed);
      if (parsed) {
        bars.push(parsed);
        status.barsReceived += 1;
        status.lastBarAt = parsed.barAt.toISOString();
      }
    }
  }

  if (bars.length > 0) {
    persistQueue = persistQueue
      .then(() => persistBars(bars))
      .catch((err) => {
        status.lastError = String(err).slice(0, 300);
        status.state = "error";
        logger.error({ err, batchSize: bars.length }, "Persisting Alpaca minute bars failed");
      });
  }
}

async function connectStream(): Promise<void> {
  if (stopping || fatalStreamError || !lockClient) return;
  status.state = "connecting";
  const key = process.env["ALPACA_API_KEY_ID"];
  const secret = process.env["ALPACA_API_SECRET_KEY"];
  if (!key || !secret) {
    status.state = "blocked";
    status.lastError = "Alpaca API credentials are not configured.";
    return;
  }

  const feed = String(alpacaFeed).toLowerCase();
  if (!["sip", "iex", "delayed_sip"].includes(feed)) {
    status.state = "blocked";
    status.lastError = `Unsupported Alpaca feed: ${feed}`;
    return;
  }

  try {
    const current = new WebSocket(`wss://stream.data.alpaca.markets/v2/${feed}`);
    socket = current;
    current.addEventListener("open", () => {
      current.send(JSON.stringify({ action: "auth", key, secret }));
    });
    current.addEventListener("message", (event) => {
      const raw = typeof event.data === "string" ? event.data : String(event.data);
      handleMessage(raw);
    });
    current.addEventListener("error", () => {
      status.lastError = "Alpaca WebSocket transport error.";
      current.close();
    });
    current.addEventListener("close", () => {
      if (socket === current) socket = null;
      subscribed = new Set();
      status.subscribedSymbols = 0;
      if (fatalStreamError) {
        status.state = "blocked";
        return;
      }
      scheduleReconnect();
    });
  } catch (err) {
    status.state = "error";
    status.lastError = String(err).slice(0, 300);
    logger.error({ err }, "Could not open Alpaca WebSocket");
    scheduleReconnect();
  }
}

async function acquireLeaderLock(): Promise<void> {
  if (stopping || lockClient) return;
  let client: PoolConnection | null = null;
  try {
    client = await pool.connect();
    const result = await client.query<{ locked: boolean }>(
      "SELECT pg_try_advisory_lock($1::bigint) AS locked",
      [ADVISORY_LOCK_KEY],
    );
    if (!result.rows[0]?.locked) {
      client.release();
      client = null;
      status.state = "standby";
      lockRetryTimer = setTimeout(() => {
        lockRetryTimer = null;
        void acquireLeaderLock();
      }, 30_000);
      return;
    }

    lockClient = client;
    client.on("error", (err) => {
      logger.error({ err }, "Market-data leader lock connection lost");
      lockClient?.release(true);
      lockClient = null;
      if (symbolRefreshTimer) clearInterval(symbolRefreshTimer);
      if (retentionTimer) clearInterval(retentionTimer);
      symbolRefreshTimer = null;
      retentionTimer = null;
      socket?.close();
      socket = null;
      status.state = "reconnecting";
      lockRetryTimer = setTimeout(() => {
        lockRetryTimer = null;
        void acquireLeaderLock();
      }, 5_000);
    });

    await sweepRetention();
    await connectStream();
    symbolRefreshTimer = setInterval(() => {
      void refreshSubscription().catch((err) => {
        status.lastError = String(err).slice(0, 300);
        logger.error({ err }, "Refreshing Alpaca market-data symbols failed");
      });
    }, SYMBOL_REFRESH_MS);
    retentionTimer = setInterval(() => {
      void sweepRetention().catch((err) => logger.error({ err }, "Market-bar retention sweep failed"));
    }, RETENTION_SWEEP_MS);
  } catch (err) {
    if (lockClient) {
      lockClient.release(true);
      lockClient = null;
    } else if (client) {
      client.release(true);
    }
    status.state = "error";
    status.lastError = String(err).slice(0, 300);
    logger.error({ err }, "Could not acquire market-data leader lock");
    lockRetryTimer = setTimeout(() => {
      lockRetryTimer = null;
      void acquireLeaderLock();
    }, 15_000);
  }
}

/**
 * Starts one process-wide collector. A PostgreSQL session advisory lock keeps
 * multiple API instances from opening duplicate Alpaca WebSocket connections.
 */
export function startMarketDataStreamer(): void {
  if (started) return;
  started = true;

  if (process.env["ALPACA_STREAM_ENABLED"] !== "true") {
    status.state = "disabled";
    logger.info("Alpaca market-data streamer disabled (set ALPACA_STREAM_ENABLED=true to enable)");
    return;
  }
  if (!hasAlpaca) {
    status.state = "blocked";
    status.lastError = "Alpaca API credentials are not configured.";
    logger.warn("Alpaca market-data streamer not started (credentials missing)");
    return;
  }

  status.enabled = true;
  status.state = "starting";
  status.feed = String(alpacaFeed).toLowerCase();
  logger.info(
    { feed: status.feed, symbolLimit: configuredSymbolLimit(), retentionDays: configuredRetentionDays() },
    "Starting persistent Alpaca market-data streamer",
  );
  void acquireLeaderLock();
}

export async function stopMarketDataStreamer(): Promise<void> {
  stopping = true;
  if (reconnectTimer) clearTimeout(reconnectTimer);
  if (lockRetryTimer) clearTimeout(lockRetryTimer);
  if (symbolRefreshTimer) clearInterval(symbolRefreshTimer);
  if (retentionTimer) clearInterval(retentionTimer);
  socket?.close();
  socket = null;
  await persistQueue;
  if (lockClient) {
    try {
      await lockClient.query("SELECT pg_advisory_unlock($1::bigint)", [ADVISORY_LOCK_KEY]);
    } catch {
      // Closing the session also releases its advisory lock.
    }
    lockClient.release();
    lockClient = null;
  }
  status.state = "disabled";
  status.subscribedSymbols = 0;
  status.enabled = false;
}
