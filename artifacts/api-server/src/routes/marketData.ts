import { timingSafeEqual } from "node:crypto";
import { Router } from "express";
import { sql } from "drizzle-orm";
import { db } from "@workspace/db";
import { logger } from "../lib/logger.js";
import { getMarketDataStreamStatus } from "../lib/marketDataStreamer.js";

const router = Router();
const SYMBOL_PATTERN = /^[A-Z][A-Z0-9.-]{0,15}$/;

export function parseMarketDataSymbols(raw: string): string[] | null {
  const symbols = [...new Set(raw.split(",").map((value) => value.trim().toUpperCase()))];
  if (
    symbols.length < 1 ||
    symbols.length > 50 ||
    symbols.some((symbol) => !SYMBOL_PATTERN.test(symbol))
  ) {
    return null;
  }
  return symbols;
}

export function isMarketDataTokenValid(
  authorization: string | undefined,
  expectedToken: string | undefined,
): boolean {
  if (!expectedToken || !authorization?.startsWith("Bearer ")) return false;
  const provided = Buffer.from(authorization.slice(7).trim());
  const expected = Buffer.from(expectedToken);
  return provided.length === expected.length && timingSafeEqual(provided, expected);
}

/**
 * Read-only bridge for TIS. Returns recent bars collected by the persistent
 * Alpaca WebSocket worker; it never writes or changes the stream subscription.
 */
router.get("/market-data/bars", async (req, res) => {
  const expectedToken = process.env["TIS_MARKET_DATA_TOKEN"];
  if (!expectedToken) {
    res.status(503).json({ error: "TIS market-data read token is not configured." });
    return;
  }
  if (!isMarketDataTokenValid(req.headers.authorization, expectedToken)) {
    res.status(401).json({ error: "Valid TIS market-data bearer token required." });
    return;
  }

  const rawSymbols = String(req.query["symbols"] ?? "");
  const symbols = parseMarketDataSymbols(rawSymbols);
  if (!symbols) {
    res.status(400).json({ error: "symbols must contain 1-50 unique valid US equity tickers." });
    return;
  }

  const feed = String(req.query["feed"] ?? getMarketDataStreamStatus().feed).toLowerCase();
  if (!["iex", "sip", "delayed_sip"].includes(feed)) {
    res.status(400).json({ error: "feed must be iex, sip, or delayed_sip." });
    return;
  }

  const limit = Number(req.query["limit"] ?? 100);
  if (!Number.isInteger(limit) || limit < 51 || limit > 500) {
    res.status(400).json({ error: "limit must be an integer between 51 and 500." });
    return;
  }

  try {
    const result = await db.execute(sql`
      WITH ranked AS (
        SELECT
          symbol, bar_at, open, high, low, close, volume,
          trade_count, vwap,
          ROW_NUMBER() OVER (PARTITION BY symbol ORDER BY bar_at DESC) AS row_num
        FROM public.market_bars
        WHERE symbol = ANY(${symbols}::text[])
          AND feed = ${feed}
          AND timeframe = '1Min'
      )
      SELECT symbol, bar_at, open, high, low, close, volume, trade_count, vwap
      FROM ranked
      WHERE row_num <= ${limit}
      ORDER BY symbol ASC, bar_at ASC
    `);

    const barsBySymbol: Record<string, Array<Record<string, unknown>>> =
      Object.fromEntries(symbols.map((symbol) => [symbol, []]));
    const rows = result.rows as Array<Record<string, unknown>>;
    for (const row of rows) {
      const symbol = String(row["symbol"]);
      barsBySymbol[symbol]?.push({
        t: (row["bar_at"] instanceof Date
          ? row["bar_at"]
          : new Date(String(row["bar_at"]))).toISOString(),
        o: Number(row["open"]),
        h: Number(row["high"]),
        l: Number(row["low"]),
        c: Number(row["close"]),
        v: Number(row["volume"]),
        n: row["trade_count"] === null ? null : Number(row["trade_count"]),
        vw: row["vwap"] === null ? null : Number(row["vwap"]),
      });
    }

    const symbolsWithBars = symbols.filter((symbol) => (barsBySymbol[symbol]?.length ?? 0) > 0);
    res.json({
      provider: "alpaca",
      source: "persistent_websocket_store",
      timeframe: "1Min",
      feed,
      symbols_requested: symbols,
      symbols_with_bars: symbolsWithBars,
      bars_count: rows.length,
      bars_by_symbol: barsBySymbol,
      stream_status: getMarketDataStreamStatus(),
    });
  } catch (err) {
    logger.error({ err: String(err) }, "Persistent market-data read failed");
    res.status(503).json({ error: "Persistent market-data store is unavailable." });
  }
});

export default router;
