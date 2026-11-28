# Local runbook

## Local API and UI

1. Install Python 3.12+, Node 22+, ffmpeg, and yt-dlp.
2. Install the project and run `python -m pytest -q`.
3. If connecting to a live YouTube audio stream, set `DEEPGRAM_API_KEY` in the
   process environment and confirm that the creator has consented.
4. Start the server with `make server`, then the Vite UI with `make web`.
5. Open `http://localhost:5173`, submit a YouTube live URL, and inspect the
   transcript and order cards.

The app starts in paper mode. Without a local Dhan instrument-master CSV and a
valid LTP cache, validation intentionally blocks execution.

## Container run

Copy `.env.example` to `.env`, set a local-only `POSTGRES_PASSWORD`, optionally
set `DEEPGRAM_API_KEY`, then run `docker compose up --build`. Open
`http://localhost:8080`. PostgreSQL and Redis are provisioned but are not yet
connected to the request path; current audit writes use a local append-only
JSONL file.

## Failure handling

- **No transcript:** verify the ASR key and socket status. Never interpret a
  provider outage as a valid empty signal.
- **Stream ended:** the YouTube reader retries with bounded exponential delay.
  Check YouTube availability, creator consent, DNS, yt-dlp, and ffmpeg.
- **Signal blocked:** read every validation reason; check master CSV date,
  contract identity, LTP, trading hours, limits, and expiry.
- **Paper confirmation fails:** verify explicit confirmation, paper LTP cache,
  and that the kill switch is inactive.
- **Audit writer error:** treat it as an operational failure; do not enable
  trading. Check disk health and permissions. Do not delete the audit log.
- **Broker timeout:** reconcile order status using its correlation ID before
  any retry. The Dhan adapter fails closed if reconciliation cannot determine
  the order outcome.

## Deployment

For production, deploy in AWS `ap-south-1` (Mumbai) to minimize application to
broker network distance. Provision secrets through a managed secret service,
not environment files or source control. Add a private network, TLS termination,
rate limits, authentication, durable Postgres/Redis integration, backups,
alerts, and disaster-recovery procedures before public access.
