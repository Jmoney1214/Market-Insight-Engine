import { describe, expect, it } from "vitest";
import { isMarketDataTokenValid, parseMarketDataSymbols } from "./marketData.js";

describe("market-data read bridge validation", () => {
  it("parses and deduplicates a bounded symbol list", () => {
    expect(parseMarketDataSymbols("AAPL, MSFT,AAPL")).toEqual(["AAPL", "MSFT"]);
  });

  it("rejects empty, malformed, and oversized symbol lists", () => {
    expect(parseMarketDataSymbols("")).toBeNull();
    expect(parseMarketDataSymbols("$BAD")).toBeNull();
    expect(parseMarketDataSymbols(Array.from({ length: 51 }, (_, i) => `S${i}`).join(","))).toBeNull();
  });

  it("requires the exact configured bearer token", () => {
    expect(isMarketDataTokenValid("Bearer secret-token", "secret-token")).toBe(true);
    expect(isMarketDataTokenValid("Bearer wrong-token", "secret-token")).toBe(false);
    expect(isMarketDataTokenValid(undefined, "secret-token")).toBe(false);
    expect(isMarketDataTokenValid("Bearer secret-token", undefined)).toBe(false);
  });
});
