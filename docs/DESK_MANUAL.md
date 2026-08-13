# FinDesk Desk Manual — everything Justin owns and when to use it

The living inventory. **Every shipped capability gets a row here in its
shipping PR** — if it's not in this file, the next session (and Justin) won't
know it exists. Keep entries to two lines: what it is, when to reach for it.

## On the charts (TradingView — paste from `tools/pine/`)

| Tool | What / when |
|---|---|
| `volume_profile.pine` | **Volume Profile — Cheap/Fair/Expensive.** Session volume-by-price: POC ("Fair"), value area, zone table, 3 zone-transition alerts (enter-cheap / **reclaim-fair = the pullback-to-PoC entry** / extended-expensive). Use on any 1–15m chart to judge whether price is at accepted value or extended. |
| `morning_scan_overlay.pine` | Recreates a Morning Scan row on the chart: gap, premarket $vol, multi-trade count, class badge (RIDER/SCALPER/CAUTION/AVOID). Use when eyeballing whether a chart is scan-grade. |
| `morning_scan_jumpday_long.pine` | The **rider** strategy twin (validated: IONQ unseen PF 1.53). Strategy-tester it on any hyper-volatile mover. |
| `morning_scan_largecap_scalper.pine` | The **scalper** twin (validated: AMD unseen PF 1.47), 1.5R targets. |
| `intraday_trend_pullback` / `opening_range_breakout` / `rsi_divergence` | Educational baselines — not validated edges. |

## Alerts & TradingView automation (on the Mac)

| Tool | What / when |
|---|---|
| `/tv-alerts` skill | Wire a desk-approved long setup to a TradingView alert (native push to phone). Say "alert me on SYMBOL". Alerts notify, never order. |
| `/tv-cockpit` skill | Inject a Pine twin, run the strategy tester, prove parity vs the Node engine. Needs TradingView Desktop with `--remote-debugging-port=9222`. |
| Manual TV price alerts | Beware: a static price alert doesn't track bands and "crossing up" waits for a re-cross — fire late by design. Prefer study-based or desk-driven alerts. |

## The desk pipeline (runs itself via launchd)

| Piece | What / when |
|---|---|
| Morning scan | 7:00 universe (FMP screener: $3–150, >2M vol, >$500M mcap) → 8:15–9:30 picks recorded (jump / fall-watch / intraday) → reclaim promotions till 11:00 → graded after close. Dashboard: findesk scorecard card. |
| Scorecard (`scan_scorecard`) | The measured track record. Ask "grade today" / "list trades" any time — answers come from here with receipts. |
| Fall-watch + reclaim | Gap-downs are watch-only; +2% reclaim of first-seen premarket price promotes to a pick graded from the promotion entry. Watching whether reclaims earn an edge. |
| Research crew | Catalyst verifier → source guardian → judge panel etc. — fabrication-guarded catalyst research per symbol (`/api/research`). Run on finalists before conviction entries. Currently hand-driven; not yet auto-wired to the scan. |
| Kronos forecaster | Neural price forecaster. **Gated OFF** — failed calibration (Brier 0.323). Stays invisible until it earns the gate on live grades. |
| Backtest harness (`tools/research/`) | Point-in-time replays + parameter sweeps on real Alpaca bars. Use for any "would X have been better?" question — e.g. POC-anchored vs EMA-anchored entries — BEFORE changing the engine. |
| Event studies / memory / accuracy ranker | Wave 5 measurement plumbing; captures outcomes, not yet wired into decisions (Layer-1 wiring pending Justin's go). |

## Ops (Mac)

| Action | Command |
|---|---|
| Deploy new code | `git pull origin main && bash ops/launchd/install.sh` |
| Server status | `launchctl print gui/$(id -u)/com.findesk.api-server \| grep -E "state\|pid"` |
| Live logs | `tail -f ~/Library/Logs/findesk/api-server.out.log` |
| Health | `curl -s localhost:8080/api/healthz` (note the `/api`) |
| Board now | `curl -s localhost:8080/scan/premarket` |

## Dashboards (published artifacts)

- **Desk Trade Log** — full graded ledger, filterable, with the honest edge math.
- **Desk P&L (per-day)** — day dashboards on request: "build me a P&L dashboard".
- Both are hypothetical $1k/pick scan→close until Phase D ships real paper fills.

## Open items

- Phase B (salvage PR #24: regime/orderflow lenses, diagnostics) — green-lit.
- Phase D (paper execution plane — real forward P&L, kills the "hypothetical" flag).
- Phase E (forward proof, net-expectancy gate). Layer-1 learning-loop wiring (needs Justin's go).
- Small-cap suite branch (Justin's, unreviewed) + micro-cap watch-lane idea (SCKT class).
- POC-vs-EMA entry backtest (proposed 2026-08-10, awaiting go).
- **GEX regime filter** (proposed 2026-08-12, from operator): compute daily
  SPY/SPX dealer gamma exposure; hypothesis — negative-gamma days favor the
  rider (trend amplification), positive-gamma days favor the scalper (chop).
  Backtest against the graded scorecard FIRST; if it splits performance, feed
  it to the regime lens in Phase B. Index-level regime signal, not a
  stock-picker — never an entry system on its own.
