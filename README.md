# voice_trades

Low-latency, human-confirmed structuring of trade signals spoken on livestreams.
The application transcribes and structures what a stream says; it does not
generate trade ideas or recommendations. **Paper mode is the only mode wired
into the web application.** Every order card remains subject to hard validation
and an explicit confirmation event.

## 10-minute local quickstart

Requirements: Python 3.12+, Node.js 22+, and npm.

```sh
python -m pip install -e '.[dev]'
npm ci --prefix apps/web
make demo
```

In one terminal:

```sh
make server
```

In another terminal:

```sh
make web
```

Open `http://localhost:5173`. To ingest a YouTube live audio stream, install
`ffmpeg` and `yt-dlp`, set `DEEPGRAM_API_KEY` in the server environment, and
paste the HTTPS livestream URL. Confirm the creator's permission and verify
current YouTube terms before ingesting. YouTube distribution adds several
seconds of source latency that this application cannot remove.

`make demo` exercises PCM framing, a known transcript fixture, parsing,
validation, and a simulated paper fill. Its generated audio is a synthetic
tone—not speech—and it does **not** benchmark recognition accuracy or live ASR.

## Container quickstart

Copy `.env.example` to `.env`, set a local-only `POSTGRES_PASSWORD`, optionally
set `DEEPGRAM_API_KEY`, then run:

```sh
docker compose up --build
```

Open `http://localhost:8080`. Postgres and Redis are provisioned for deployment
work but the current application still uses in-memory hot state and JSONL audit
storage.

## Vercel frontend deployment

The root `vercel.json` builds and serves the React/Vite frontend as a static
site. The FastAPI backend is not deployed as a Vercel Function: it uses
WebSockets and long-running stream tasks, so host it on a WebSocket-capable
service separately. Configure these Vercel project environment variables for
the frontend:

- `VITE_API_BASE_URL`: the HTTPS origin of the FastAPI deployment, without a
  path (for example, `https://api.example.com`).
- `VITE_WS_URL`: optional explicit `wss://` endpoint. If omitted, the frontend
  derives `/ws` from `VITE_API_BASE_URL`.

Set `WEB_ALLOWED_ORIGINS` on the API deployment to the exact Vercel site
origin(s), comma-separated. Use separate Production and Preview values as
needed; wildcard origins are rejected. Only public URLs belong in `VITE_*`
variables—never put API keys or other secrets in frontend build variables.
Vercel Git integration can deploy the configured branch automatically after
the repository is connected in the Vercel dashboard.

## Workspace map

- `apps/server`: audio ingest, Deepgram streaming adapter, FastAPI/WebSocket
  gateway, metrics, and append-only audit writer.
- `apps/web`: mobile-first React PWA interface.
- `packages/parser`: deterministic English/Hindi/Hinglish parser, typed
  Pydantic schema, instrument validation, and risk gates.
- `packages/broker`: explicit-confirmation paper broker and fail-closed
  DhanHQ v2 adapter.
- `bench`: real-time PCM replay and 105 expected-output parser fixtures.
- `docs`: platform design, compliance questions, operational runbook, and
  [data-source/license register](./docs/data-source-register.md). See
  [integration notes](./docs/integrations.md) for provider boundaries and
  external-service assumptions.

## Safety and integration status

Wispr Flow's official product site currently describes a dictation application,
not a documented developer streaming ASR API. The adapter is intentionally
disabled rather than using an invented endpoint. The web voice chat uses
browser speech recognition and speech synthesis where supported; Wispr Flow can
also dictate into its text field through its normal keyboard-input workflow.
Voice-chat stock orders are simulated against synthetic demo prices and require
a separate confirmation; they never reach a broker. Deepgram Nova-3 is
available as the configured streaming provider. Dhan order, funds, portfolio,
order-book, market-feed, and Super Order methods are based on the official
[DhanHQ Python client](https://github.com/dhan-oss/DhanHQ-py) source; live mode
is not connected to the web confirmation path, trigger-order mapping is
disabled, and market-feed-driven UI/position monitoring is not production
integrated.

PostgreSQL and Redis are provisioned but not integrated. Authenticated users,
durable database persistence, encrypted token storage/KMS rotation, market
status/holiday service, VAD endpointing in the active ingest path, local Whisper
fallback, tier-2 LLM parser, persistent per-user context, general-purpose voice
command recognition, daily P&L feed, multi-process fan-out, and production AWS
Terraform are not yet implemented. Real-money trading is not safe or enabled.

See [COMPLIANCE.md](./docs/COMPLIANCE.md) and [the runbook](./docs/runbook.md)
before operating any stream or broker integration.
