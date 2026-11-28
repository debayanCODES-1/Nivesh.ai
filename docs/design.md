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
