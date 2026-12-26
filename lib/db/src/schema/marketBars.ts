import {
  bigint,
  doublePrecision,
  index,
  integer,
  pgTable,
  primaryKey,
    text,
  timestamp,
} from "drizzle-orm/pg-core";

/**
 * Completed Alpaca one-minute bars retained for intraday research.
 * Feed is part of the key so IEX and SIP observations can never be blended.
 */
export const marketBarsTable = pgTable(
  "market_bars",
  {
    symbol: text("symbol").notNull(),
    timeframe: text("timeframe").notNull().default("1Min"),
    feed: text("feed").notNull(),
    barAt: timestamp("bar_at", { withTimezone: true }).notNull(),
    open: doublePrecision("open").notNull(),
    high: doublePrecision("high").notNull(),
    low: doublePrecision("low").notNull(),
    close: doublePrecision("close").notNull(),
    volume: bigint("volume", { mode: "number" }).notNull(),
    tradeCount: integer("trade_count"),
    vwap: doublePrecision("vwap"),
    sourceEvent: text("source_event").notNull().default("b"),
    receivedAt: timestamp("received_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({
      name: "market_bars_pk",
      columns: [t.symbol, t.timeframe, t.feed, t.barAt],
    }),
    index("market_bars_symbol_feed_time_idx").on(t.symbol, t.feed, t.barAt.desc()),
    index("market_bars_retention_idx").on(t.barAt),
  ],
);

export type MarketBarRow = typeof marketBarsTable.$inferSelect;
export type NewMarketBarRow = typeof marketBarsTable.$inferInsert;
