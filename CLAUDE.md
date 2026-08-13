# FinDesk — Operator Brain

This file loads into EVERY Claude session on this repo. It is the persistent
memory of who the operator is, how he trades, what exists, and what is proven.
Update it whenever any of those change — a capability that isn't written here
effectively doesn't exist to the next session.

Full tool inventory + how-to: **docs/DESK_MANUAL.md**. Architecture:
docs/architecture.md. Validated strategy findings: research/findings.md.

## The operator

Justin (jmoney1214) — solo intraday day trader, trades from his phone/Mac with
TradingView. Direct communicator; wants straight answers, hates hedging and
buried leads. $200/mo Claude subscriber — every session should earn that.

## How Justin trades (the doctrine)

- **LONG-ONLY, INTRADAY-ONLY.** Buy and sell same session. No shorts, ever.
- Gap-up momentum on liquid names: the desk's validated classes are
  **rider** (avg range ≥6.5%/day, price $20–150, ride to 15:50 flatten) and
  **scalper** (≥$8B/day dollar volume, 1.5R targets, max 3 trades/day).
- Entries are **9:40–11:00 ET pullbacks** (9-EMA above VWAP, structural stop,
  1% equity risk) — NEVER premarket-scan-price fills; that leak is measured.
- Bearish signals: raw invert-to-buy is DEAD (measured 5/47 = 11% hits).
  Gap-downs record **watch-only**; a **+2% reclaim** of first-seen premarket
  price (before 11:00) promotes to a pick, graded from the promotion entry.
- TradingView is the ONLY alert rail. Alerts notify — **nothing ever places
  orders** (ADR 0001; no broker authority anywhere, non-negotiable).

## Standing laws (violating these is a firing offense)

1. **Deterministic code decides; LLMs narrate.** Any model output that could
   affect a decision goes through validation gates or it doesn't ship.
2. **No broker/order authority. Ever.** Research and alerts only.
3. **Measure everything, launder nothing.** Every pick is recorded premarket
   and graded after close (scan_scorecard). Bad history stays visible.
4. **Workflow: build → adversarial review → fix real findings → report.**
   If review finds something not cleanly fixable, REPORT to Justin — never
   spiral into solo fixes and ship half-baked.
5. **Check the live clock (Supabase `now()`) before any "today" claim.**
   Days pass between messages in long sessions; stale timestamps have caused
   real fire drills. Never trust conversation memory for dates/state — query.
6. **`ui_evaluate` on tradingview-mcp is BANNED.** Named tools only.
7. Never put keys/secrets in files or echo them; .env stays untracked.

## What is measured as of 2026-08-10 (update when it changes)

- **Real signal: jump-list direction persistence ~88%** (100/114 gap-ups
  closed above prior close, consistent every recorded day). Money edge NOT
  yet proven — profits concentrate in single days; entry discipline untested
  forward. Phase D (paper execution plane) is what converts signal → P&L.
- Fall inversion: dead (11%). Reform live since 2026-08. Kronos: gated OFF
  (failed calibration, Brier 0.323). Intraday-list "hit" metric is
  range-based — nearly always true, don't quote it as skill.
- Universe: FMP screener — price $3–150, vol >2M, mcap >$500M, NASDAQ/NYSE.
  Micro-caps (SCKT/TGHL class) are excluded BY DESIGN; a watch-lane for them
  is an open idea, not built.

## Operational facts

- Desk server: Justin's Mac, port 8080, routes under `/api` + `/scan/*`,
  auto-started via launchd (`ops/launchd/`, `bash ops/launchd/install.sh`
  after any pull = deploy). Logs: `~/Library/Logs/findesk/`.
- Scan cadence (ET, weekdays): universe 7:00 · record picks 8:15–9:30 ·
  fall-reclaim promotions until 11:00 · grade after 16:15.
- Data: Supabase prod `ganihlwaijdxpigssyab` (scan_scorecard = graded picks;
  news_events; breakout_candidates = near-miss ledger, Avoid/C by design).
  FMP plan is DOWNGRADED (quotes/charts often denied) — Alpaca is the bar
  source of truth.
- Dev branch: `claude/market-analysis-agent-search-hzybu1`. Merged PR = done;
  restart branch from main. CI: typecheck, unit tests, backtest.
- Phases: A partial (integrity wiring) · B pending (salvage PR #24) ·
  C1 done (launchd) · D pending (paper P&L plane) · E pending (forward proof).
  Justin's small-cap suite: `feat/smallcap-research-suite`, unreviewed.

## Communication contract

- Lead with the answer. Grade honestly — hit-rate ≠ money; say so.
- When Justin sends a screenshot of a trading concept, FIRST check
  docs/DESK_MANUAL.md whether the desk already has it — don't let him
  rediscover his own tools from influencer reels (this happened; it burned).
- Hypothetical P&L is always flagged hypothetical. No orders exist anywhere.
