import { describe, expect, it } from "vitest";
import { parseAlpacaMinuteBar, reconnectDelayMs } from "./marketDataStreamer.js";

describe("Alpaca minute-bar parser", () => {
  const valid = {
    T: "b",
    S: "AAPL",
    t: "2026-12-26T14:31:00Z",
    o: 250,
    h: 252,
    l: 249,
    c: 251,
    v: 12_345,
    n: 120,
    vw: 250.75,
  };

  it("normalizes completed bars and preserves feed provenance", () => {
    const receivedAt = new Date("2026-12-26T14:32:01Z");
    const result = parseAlpacaMinuteBar(valid, "sip", receivedAt);

    expect(result).toMatchObject({
      symbol: "AAPL",
      timeframe: "1Min",
      feed: "sip",
      open: 250,
      high: 252,
      low: 249,
      close: 251,
      volume: 12_345,
      tradeCount: 120,
      vwap: 250.75,
      sourceEvent: "b",
      receivedAt,
    });
    expect(result?.barAt.toISOString()).toBe("2026-12-26T14:31:00.000Z");
  });

  it("accepts late-trade corrections as upserts for the same minute", () => {
    const result = parseAlpacaMinuteBar({ ...valid, T: "u", c: 251.25 }, "iex");

    expect(result?.sourceEvent).toBe("u");
    expect(result?.close).toBe(251.25);
  });

  it("rejects non-bar events, invalid symbols, invalid feeds and bad OHLC", () => {
    expect(parseAlpacaMinuteBar({ ...valid, T: "q" }, "sip")).toBeNull();
    expect(parseAlpacaMinuteBar({ ...valid, S: "bad symbol" }, "sip")).toBeNull();
    expect(parseAlpacaMinuteBar(valid, "unknown")).toBeNull();
    expect(parseAlpacaMinuteBar({ ...valid, h: 248 }, "sip")).toBeNull();
  });

  it("rejects missing or non-finite values", () => {
    expect(parseAlpacaMinuteBar({ ...valid, v: Number.NaN }, "sip")).toBeNull();
    expect(parseAlpacaMinuteBar({ ...valid, t: "not-a-date" }, "sip")).toBeNull();
  });
});

describe("market-data reconnect backoff", () => {
  it("uses bounded exponential backoff", () => {
    expect(reconnectDelayMs(0)).toBe(1_000);
    expect(reconnectDelayMs(1)).toBe(2_000);
    expect(reconnectDelayMs(2)).toBe(4_000);
    expect(reconnectDelayMs(20)).toBe(60_000);
  });
});
