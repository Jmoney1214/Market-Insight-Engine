-- Persistent, provenance-aware Alpaca minute bars.
-- Writes are performed by the API server's validated streamer via Drizzle;
-- the assistant reads Supabase directly only and never writes market data.

BEGIN;

CREATE TABLE IF NOT EXISTS public.market_bars (
  symbol text NOT NULL CHECK (symbol ~ '^[A-Z][A-Z0-9.-]{0,9}$'),
  timeframe text NOT NULL DEFAULT '1Min' CHECK (timeframe = '1Min'),
  feed text NOT NULL CHECK (feed IN ('iex', 'sip', 'delayed_sip')),
  bar_at timestamptz NOT NULL,
  open double precision NOT NULL CHECK (open > 0),
  high double precision NOT NULL CHECK (high > 0),
  low double precision NOT NULL CHECK (low > 0),
  close double precision NOT NULL CHECK (close > 0),
  volume bigint NOT NULL CHECK (volume >= 0),
  trade_count integer CHECK (trade_count IS NULL OR trade_count >= 0),
  vwap double precision CHECK (vwap IS NULL OR vwap > 0),
  source_event text NOT NULL DEFAULT 'b' CHECK (source_event IN ('b', 'u')),
  received_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT market_bars_ohlc_valid CHECK (
    high >= low AND high >= open AND high >= close
    AND low <= open AND low <= close
  ),
  CONSTRAINT market_bars_pk PRIMARY KEY (symbol, timeframe, feed, bar_at)
);

CREATE INDEX IF NOT EXISTS market_bars_symbol_feed_time_idx
  ON public.market_bars (symbol, feed, bar_at DESC);
CREATE INDEX IF NOT EXISTS market_bars_retention_idx
  ON public.market_bars (bar_at);

ALTER TABLE public.market_bars ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.market_bars FROM anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.market_bars TO service_role;

INSERT INTO public.data_lineage (
  table_name, domain, producer, write_mechanism, upstream_source,
  cadence, write_verb, claude_writes, notes
)
VALUES (
  'market_bars',
  'market_data',
  'FinDesk Alpaca WebSocket streamer',
  'API server Drizzle upsert; single-process advisory lock',
  'Alpaca US equity minute-bar stream (feed recorded per row)',
  'per completed one-minute bar; retention cleanup every 6 hours',
  'upsert + retention delete',
  false,
  'Completed and corrected one-minute bars. IEX/SIP are stored separately. Default subscription cap is intentionally conservative; increase only after confirming feed entitlement and database capacity.'
)
ON CONFLICT (table_name) DO UPDATE SET
  domain = EXCLUDED.domain,
  producer = EXCLUDED.producer,
  write_mechanism = EXCLUDED.write_mechanism,
  upstream_source = EXCLUDED.upstream_source,
  cadence = EXCLUDED.cadence,
  write_verb = EXCLUDED.write_verb,
  claude_writes = EXCLUDED.claude_writes,
  notes = EXCLUDED.notes,
  updated_at = now();

COMMIT;
