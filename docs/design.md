# voice_trades: design and latency budget

## Architecture

Use Python 3.12 with `asyncio` for orchestration and FastAPI for HTTP/WebSocket
delivery. This keeps ASR, validation, audit, and broker boundaries in one
testable runtime without putting CPU-heavy work on the event loop; VAD/ASR
inference must run in a provider process or async network client. `uvloop` is
an optional production event-loop optimization, not a correctness dependency.
The web client is a React/Vite TypeScript PWA. Postgres and Redis are optional
production services; in-memory state and a paper broker make local development
possible without credentials.

The streaming path is:

`audio source -> 20-40 ms frames -> VAD/streaming ASR -> partial transcript ->
fast parser (+ conditional LLM fallback) -> validation -> in-memory signal ->
WebSocket -> explicit user confirmation -> broker adapter -> position monitor`

The first implementation should ship provider interfaces and safe local/paper
behavior. Live ASR, Dhan order execution, market feed, and deploy infrastructure
must remain isolated behind adapters until their current official contracts and
credentials are verified. No v1 code path may place an order without a
user-confirmation event; paper mode is the default.

## Latency budget

| Stage | p50 target | p95 target |
|---|---:|---:|
| Audio capture + VAD endpointing | 100 ms | 200 ms |
| Streaming ASR | 300 ms | 600 ms |
| Deterministic parser | <5 ms | 15 ms |
| LLM fallback (only when needed) | 400 ms | 900 ms |
| Validation | <10 ms | 25 ms |
| WebSocket delivery | 20 ms | 60 ms |
| Confirm tap -> broker acknowledgement | 80 ms | 200 ms |

These are component targets, not measured guarantees. Instrument each stage
using monotonic timestamps and report percentiles from real-time replay before
claiming a result. YouTube ingest has an unavoidable upstream HLS/live
distribution floor, commonly several seconds; the app can minimize its own
buffering but cannot remove source-to-viewer delay.

## Deployment and operational boundaries

Deploy latency-sensitive server workloads in AWS `ap-south-1` (Mumbai) to
reduce network distance to Indian broker infrastructure. Broker routing,
exchange processing, YouTube distribution, and third-party ASR latency remain
outside the application's control. Keep credentials in a managed secret store,
write audit events asynchronously off the hot path, and never log secrets or
PCM/transcripts beyond the configured retention policy.

## Principal risks and open verification

- Confirm WhisperFlow offers a supported streaming API and Hindi/English
  code-mixing before choosing it as a production provider; do not invent its
  protocol.
- Confirm each DhanHQ v2 endpoint, authorization flow, order semantics,
  WebSocket schema, and native stop/target support against current official
  documentation. Unknown operations must fail closed, not masquerade as live.
- YouTube ingest may violate platform terms or creator expectations if used
  without permission. Obtain creator consent and verify current YouTube terms.
- ASR/parser errors can create dangerous drafts; user review, hard validation,
  paper-first defaults, auditability, and a kill switch are mandatory.
- SEBI/broker/API, finfluencer, privacy, and data-retention obligations require
  legal review; this design makes no compliance claim.

## Measurement plan

Use a real-time audio replay harness with monotonic per-stage timestamps,
language-mix and all-fields-correct metrics, and p50/p95/p99 reporting. Keep
baseline measurements in CI and fail a run when p95 regresses by more than
15%. Do not tune buffers, concurrency, or speculative parsing based on
assumptions alone.

---

# Full trading-terminal expansion: Phase 1 design

This section extends the initial voice-trading MVP into the proposed retail
terminal. It is a target architecture, not a claim that the current application
already has these capabilities. Today the app is paper-only, uses in-memory hot
state and JSONL audit storage, and does not connect its runtime to PostgreSQL
or Redis. Implementation should continue one phase at a time; each phase must
be runnable and verified before the next begins.

## Product principles and release boundaries

- The product is an execution and portfolio workspace, not a recommendation
  engine. Indicators, alerts, and scans must show their exact user-configured
  rule and data timestamp; never predict returns or issue personalized
  buy/sell directions.
- Paper mode is the default. Live execution remains disabled until broker and
  legal gates, authenticated data, durable audit, security review, and replay
  accuracy gates have all passed.
- Broker state is authoritative for orders, fills, positions, holdings, and
  available funds. Local state is a timestamped projection and must visibly
  degrade to read-only when stale or disconnected.
- Every live order is created from an explicit user confirmation. Persist the
  confirmation, reviewed fields, edits, and idempotent order intent before
  dispatch. If durable persistence is unavailable, reject the live action.
- Market-data rights are scoped per user/account and display surface. Do not
  redistribute data, charts, exports, alerts, or screenshots beyond the
  applicable vendor and exchange permissions.

## Experience and assistant design

- Offer dark and light themes with a persistent user override and the
  operating-system preference as the first-visit default. Use layered,
  translucent glass surfaces and colorful charts/analytics while preserving
  readable contrast and non-color-only gain/loss and risk states.
- Keep the Voice Console as a separate page. Voice order entry may capture a
  user's explicit intent and fields, but must resolve ambiguity, pass the same
  deterministic validation as a typed order, speak back the exact order and
  risk fields, and require a distinct spoken confirmation before submission.
- The chat assistant uses an original, mobile-message-inspired interface and
  is limited to product help. It has no account-data context or order tools and
  must not recommend trades. Send only the user's message to a configured
  provider; keep it unavailable by default until provider privacy, retention,
  and safety requirements are reviewed.

## Information architecture

Primary navigation groups related capabilities while retaining the requested
pages:

1. **Home**: customizable dashboard, market status, indices, portfolio
   snapshot, open positions, watchlists, notifications, and scheduled events.
2. **Markets**: breadth, sectors, gainers/losers, volume, pre-open, and global
   cues only where licensed feeds exist.
3. **Explore**: watchlists, transparent screeners, and user-rule opportunities.
4. **Charts**: multi-pane chart workspace, indicators, drawings, alerts, replay,
   positions/orders overlays, and chart-originated order tickets.
5. **Instrument**: quote/depth, chart, fundamentals, corporate actions, news,
   and rule explanations, with unavailable/licensing-restricted sections hidden.
6. **Derivatives**: option chain, expiry controls, Greeks/IV/OI analytics,
   strategy payoff, basket review, and futures basis/rollover.
7. **Trade**: order ticket, basket review, order book, trade book, and the
   voice-trading console.
8. **Portfolio**: holdings, positions, funds, analytics, corporate actions,
   and tax-helper exports.
9. **Journal and reports**: trade journal, source attribution, notes, tags,
   performance reports, and exports.
10. **Alerts**: in-app notification center, alert history, delivery state, and
    channel preferences.
11. **Settings**: profile, security, broker connections, risk limits, chart
    preferences, notifications, language, data export, and account deletion.
12. **Help and legal**: risk disclosures, glossary, onboarding, terms, privacy,
    and grievance contact.
13. **Admin/Ops**: separate role-gated application for health, queues,
    provider/broker status, latency, audit search, incident records, and global
    controls. Admin controls must not bypass user-level confirmation.

### Wireframe inventory

Design before implementation: (a) sign-up/OTP/2FA and broker-connect wizard;
(b) risk-profile and paper/live acknowledgement; (c) desktop terminal shell and
mobile navigation; (d) customizable home grid; (e) markets overview; (f) chart
workspace with ticket drawer; (g) instrument detail tabs; (h) option chain and
strategy builder; (i) order/trade book; (j) holdings/positions/funds tabs;
(k) voice signal queue and editable confirmation card; (l) alerts and
notification center; (m) watchlist/screener builder; (n) journal/report; and
(o) role-gated admin health and audit screens. The first implementation should
wireframe and test core navigation, accessibility, keyboard focus, stale-data
states, empty states, and broker-disconnected states before polishing widgets.

## Target architecture and data flow

```text
React PWA
  REST (settings, snapshots, history) + one authenticated multiplexed WebSocket
        |
FastAPI API / WebSocket gateway (auth, authorization, rate limits, conflation)
        |                     |                         |
  Redis hot state/pubsub   Postgres + Timescale       Arq workers
        |                     |                 /       |       \
  quote fan-out         audit/order intent   ASR/voice  alerts  scans/reports
        |                     |
Dhan/provider adapters <---- order outbox ---- explicit user confirmation
        |
broker feeds and broker order/portfolio APIs
```

### Quote and historical-data path

The market-data worker loads a validated instrument master and maintains
reference-counted subscriptions for active watchlists, charts, positions,
option chains, and alerts. It normalizes provider messages, timestamps receipt
with a monotonic clock, updates a bounded in-memory/Redis quote cache, and
publishes conflated updates. The gateway sends at most about 10 UI updates per
second per symbol, prioritizes order/position events over quote refreshes, and
applies bounded per-client queues; persistently slow clients are disconnected
with a recoverable status. Historical candles and tick aggregates are stored
in TimescaleDB hypertables with retention and continuous aggregates, subject to
the data license. Redis is a cache, not the source of truth.

### Voice-signal path

The existing pipeline remains a distinct module: authorized stream/audio
source -> 20 ms frames -> VAD endpointing -> streaming ASR partial/final events
-> deterministic parser -> validator -> signal draft -> multiplexed WebSocket
-> user edits and explicit confirmation -> order intent. Signals show source,
transcript span, confidence, age, live-price difference, and every validation
result. Source attribution and P&L reporting are retrospective records of
trades the user chose to place, never an endorsement of a stream.

### Order and portfolio path

On confirmation, revalidate the edited ticket against current LTP, instrument
master, market session, product/quantity limits, risk profile, margin response,
and applicable exchange restrictions. Append a confirmation/audit event and a
unique order intent in one durable transaction, then dispatch through the
broker adapter. Deduplicate by stable client-generated intent ID. A timeout is
an unknown outcome: query broker state before any retry; if reconciliation is
not possible, freeze that intent and show an explicit uncertain state. Consume
broker order/trade/position updates and reconcile periodically; never infer a
fill solely from a quote. Paper execution follows the same interface and
confirmation workflow but is clearly labelled simulated.

### Notifications and scheduled work

Broker, feed, alert, calendar, and voice events become versioned internal
events. A worker applies per-user preferences, dedupe keys, rate limits,
quiet-hours policy, and retry policy, then records delivery attempts and
receipts. Critical risk events (such as a daily-loss trip) bypass quiet hours.
Market schedules are resolved using a versioned IST calendar with official
holidays, special sessions, and early closes; never derive sessions from a
weekday-only hardcoded clock. Delivery deep links are authorized on arrival,
not trusted merely because a notification contains an ID.

## Data model and ownership

Use PostgreSQL for relational/account data and append-only event records;
TimescaleDB is the initial choice for time-series candles and aggregates.
Prefer explicit tenant/user IDs, foreign keys, unique idempotency constraints,
effective timestamps, and soft deletion where audit/legal retention requires
it. Evaluate row-level security and authorization together; a client-supplied
user ID is not authentication.

Core logical entities:

- `users`, `auth_sessions`, `devices`, `user_settings`, `risk_profiles`, and
  `broker_connections` (only encrypted token references/metadata in the
  database; secrets managed by a KMS-backed secret store).
- `instruments`, versioned `instrument_master_imports`, `trading_sessions`,
  `market_data_sources`, and source/license/refresh metadata.
- `watchlists`, `watchlist_items`, `saved_layouts`, `chart_templates`,
  `drawings`, `screeners`, and user-configured `alerts`.
- `voice_sources`, `signal_drafts`, `signal_edits`, and parse/validation
  snapshots with transcript retention controls.
- `order_intents`, broker `orders`, `trades/fills`, `positions`,
  `holdings_snapshots`, `funds_snapshots`, and reconciliation checkpoints.
- `audit_events` (append-only), transactional `outbox_events`, and
  `notifications`, `notification_preferences`, `delivery_attempts`, and
  `delivery_receipts`.
- `journal_entries`, report/export jobs, and (behind a flag) backtest runs and
  results.
- Time-series hypertables for licensed quotes/candles/tick aggregates, with
  explicit retention, downsampling, and deletion policy.

Audit events must include actor, event and correlation IDs, server timestamp,
source, immutable before/after fields where relevant, and append-only
integrity controls. Avoid storing raw audio by default. Transcript retention,
exports, deletion exceptions, and legal holds require counsel-approved policy.
The exact schema, migrations, retention rules, and authorization matrix are
Phase 2 design outputs before any account data is persisted.

## Technology choices

- Keep the existing React + TypeScript + Vite client and Python asyncio +
  FastAPI service. Use TanStack Query for request/cache lifecycles and Zustand
  for local UI state; isolate the streaming WebSocket client in a typed store
  with reconnect, subscription lifecycle, bounded queues, and backpressure.
- Adopt a documented design-token/component layer and Tailwind only after
  defining accessible colors, keyboard behavior, and mobile/desktop layouts.
  Avoid making utility-class choice a prerequisite to the first wireframes.
- Use TradingView Lightweight Charts for licensed/owned chart data after
  verifying current package license and API limits; do not assume Advanced
  Charts is available without written entitlement. Use ECharts for heatmaps,
  payoff diagrams, and analytics if its current license and bundle/performance
  fit are confirmed. Keep calculations/data structures independent of render
  libraries.
- Use Web Workers for indicators and large client calculations; virtualization
  for every unbounded table. Only move to WebGL/canvas beyond the measured
  5,000-point interaction threshold.
- Use Postgres + TimescaleDB first rather than adding ClickHouse immediately:
  the initial workload benefits from one transactional and time-series
  platform. Revisit ClickHouse only after measured retention, ingest, or
  analytics workloads justify operational complexity.
- Use Redis for bounded hot state, pub/sub, and a lightweight async job queue
  (Arq is the initial candidate). Keep broker/ASR I/O async; CPU-heavy
  indicators, export rendering, and backtests run in worker processes.
- Keep admin in a separately deployed frontend/API scope with explicit roles,
  strong audit, and no shared privileged browser session. AWS `ap-south-1`
  remains the target deployment region, not a local-development requirement.

## Performance and latency budgets

These are targets for measurement, not guarantees. Component p95s are measured
independently; their percentiles must not be added as if they were a single
end-to-end percentile. The voice targets in the first table retain the existing
MVP budget. New budgets cover the terminal:

| Path / stage | p50 target | p95 target |
|---|---:|---:|
| Audio capture + VAD endpointing | 100 ms | 200 ms |
| Streaming ASR partial -> final | 300 ms | 600 ms |
| Deterministic signal parser | <5 ms | 15 ms |
| Conditional LLM fallback | 400 ms | 900 ms |
| Signal validation | <10 ms | 25 ms |
| Signal WebSocket delivery | 20 ms | 60 ms |
| Confirm -> broker acknowledgement | 80 ms | 200 ms |
| Provider tick -> normalized hot cache | 30 ms | 100 ms |
| Hot quote -> gateway fan-out | 20 ms | 60 ms |
| Tick -> browser paint (conflated) | 50 ms | 100 ms |
| Snapshot API (warm cache) | 30 ms | 100 ms |
| 5,000-candle chart first render | 300 ms | 700 ms |
| Order-ticket open after chart action | 50 ms | 100 ms |
| Alert event -> push-provider acceptance | 500 ms | 2 s |
| App first meaningful paint, mid-range phone/4G | 1.2 s | <2 s |

Load objectives before broad beta: 1,000 authenticated multiplexed WebSocket
clients, 50 clients on one voice pipeline, and a modeled 09:15 notification
burst. Browser chart interactions should hold 60 fps with 5,000 candles; use
profiling on reference mid-range mobile hardware. A chart/network gap, stale
quote, or server overload must be surfaced, not hidden by presenting old data
as live. YouTube distribution delay remains a multi-second external floor and
is reported separately from application latency.

## Data-source and licensing plan

No source is presumed licensed for public redistribution simply because an API
is technically reachable. Maintain a source register with provider, dataset,
license/contract owner, permitted users/surfaces, real-time vs delayed status,
retention/export rules, refresh cadence, outage fallback, and review date.

| Dataset | Preferred source | Phase 1 decision / verification gate |
|---|---|---|
| Instrument master, order book, trades, positions, funds | User-authorized DhanHQ v2 account/API | Use only documented account-scoped APIs; verify scopes, quotas, terms, identifiers, and current order semantics before implementation. |
| Quotes, depth, candles, option chain | DhanHQ if entitled; otherwise a separately licensed NSE/BSE-authorized vendor | Verify real-time display, caching, derived analytics, device count, and redistribution rights in writing. Hide features when rights or endpoints are unavailable. |
| Trading calendar, holidays, special sessions | Official NSE/BSE notices/calendars | Import, version, timestamp, and reconcile updates; no weekday-only or invented holiday fallback. |
| Fundamentals, corporate actions, results | Exchange/company filings or a licensed provider | Define source and freshness per field; do not scrape or show unlicensed aggregations. |
| News and global cues | Contracted/licensed feeds or approved RSS terms | Keep optional; disclose source/timestamp and link to source where permitted. |
| FII/DII flows, breadth, 52-week data | Licensed provider or documented exchange publication | Do not imply real-time completeness without evidence; omit if coverage/licence is unclear. |
| Voice transcription | Existing Deepgram streaming adapter; Wispr Flow only if a supported API is documented | Verify language coverage, retention, privacy, region, costs, and latency. Do not invent a Wispr Flow API. |
| Push/email/SMS/Telegram | User-consented channel/provider adapters | Verify deliverability, data processing, rate limits, and quiet-hours behavior. |

Data-source licensing and legal review are release blockers for showing
non-account market data to users. The source register must be maintained as a
separate operational artifact before market-data UI development begins.

## Principal risks and controls

- **Broker/API contract drift:** isolate every operation behind `BrokerAdapter`,
  pin and test reviewed payloads, and fail closed on unknown order semantics.
- **Incorrect or stale financial state:** timestamp every quote/snapshot, show
  stale/offline states, reconcile broker events, and prevent live actions on
  stale prices or failed risk checks.
- **Duplicate/uncertain orders:** transactional intent/outbox, stable
  idempotency, broker reconciliation, no blind retries, and operator-visible
  uncertain status.
- **Data-rights exposure:** per-source permissions and retention controls;
  disable charts, exports, notifications, or derived data not covered by the
  user's entitlement.
- **Cross-user leakage/account takeover:** authentication, authorization on
  every subscription and route, CSRF/CSP/rate limiting, encrypted secrets,
  2FA, device/session revocation, and tenant-isolation tests.
- **Unsafe UI and accessibility:** WCAG AA, keyboard-first flows, non-color-only
  P&L/state cues, explicit paper/live labels, and confirmation review of every
  material order field.
- **Market schedule errors:** official, versioned calendar and test cases for
  holidays, early closes, and special sessions; on uncertainty, suppress
  scheduled automation and show status as unknown.
- **Notification harm/noise:** event dedupe, user controls, rate limits, quiet
  hours with narrowly scoped critical bypass, delivery receipts, and no
  algorithmic investment advice.
- **Operational overload:** bounded queues, conflated quote delivery, circuit
  breakers, load tests, backpressure, read-only degradation, and a global
  audited kill switch.
- **Compliance uncertainty:** counsel/broker review for SEBI/API, RA/IA,
  finfluencer, privacy, market-data licensing, creator consent, and
  recordkeeping; no compliance claim before written review.

## Phase gates and acceptance criteria

1. **Design (this phase):** IA, wireframe inventory, data flows, logical data
   model, budgets, source plan, and risk register are documented. No feature
   implementation is included in this phase.
2. **Platform foundation:** auth/session model, risk/settings, migration and
   tenant model, typed multiplexed WebSocket, market-data/source interfaces,
   versioned instrument/calendar imports, notification/event skeleton. Paper
   mode only. Tests cover authorization boundaries and stale-feed behavior.
3. **Markets and charts:** licensed-source gate passed; dashboard, markets,
   instrument details, charting, indicators, drawings, and alerts ship with
   deterministic mock fixtures and no fabricated live data.
4. **Orders and portfolio:** broker/paper lifecycle, order/trade books,
   holdings/positions/funds snapshots, reconciliation, margin/charge estimates
   with effective-dated source, durable audit/outbox, and all user confirmations.
5. **Voice console:** preserve the existing voice pipeline; integrate it with
   authenticated per-user streams, durable signals, and order tickets.
6. **Derivatives:** documented option-chain data, calculated analytics with
   reference tests, strategy payoff, and reviewed basket semantics.
7. **Alerts and notifications:** official calendar, preferences, dedupe,
   delivery receipts, deep links, retry/quiet-hours tests, and simulated
   09:15 sequence in `make demo`.
8. **Watchlists, screeners, journal, reports:** user-defined transparent rules,
   source attribution, exports, and privacy/retention controls.
9. **Live hardening and operations:** live Dhan only after written broker/legal
   approval, credential/security review, chaos and load tests, runbooks,
   admin controls, and release gates.
10. **Flagged backtesting and launch:** charges/slippage assumptions,
    overfit warnings, accessibility/security review, and explicit launch
    approval.

At each gate, report focused test results, measured latency/performance,
unimplemented scope, and licensing/compliance blockers. Phase 2 must not start
until the design and data-source assumptions are reviewed.
