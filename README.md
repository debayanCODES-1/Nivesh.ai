<div align="center">

<a href="#voice-trades"><img src="docs/assets/voice-trades-readme-hero.svg" alt="Voice Trades — a voice-powered paper trading workspace" width="100%" /></a>

<h1>Voice Trades</h1>

<p><strong>Hear the signal. Check the details. Confirm the paper trade.</strong></p>

<p>
  <a href="#-get-started">Get started</a> ·
  <a href="#-explore-the-workspace">Explore the workspace</a> ·
  <a href="#-how-it-fits-together">How it fits together</a> ·
  <a href="#-safety-first">Safety first</a>
</p>

<p>
  <img alt="React" src="https://img.shields.io/badge/React-Vite-7c5cff?style=for-the-badge&logo=react&logoColor=white" />
  <img alt="FastAPI" src="https://img.shields.io/badge/API-FastAPI-17a77a?style=for-the-badge&logo=fastapi&logoColor=white" />
  <img alt="Paper trading only" src="https://img.shields.io/badge/Trading-PAPER_ONLY-ff9f43?style=for-the-badge" />
</p>

</div>

<br />

> **A careful assistant for spoken trade signals.** Voice Trades transcribes and
> structures what a stream says; it does not invent trade ideas or give
> recommendations. The web order path is paper-only and requires your explicit
> confirmation.

## ✨ Explore the workspace

<details open>
<summary><strong>🎙️ Listen, transcribe, and review</strong></summary>
<br />

Stream audio through the server's Deepgram adapter, inspect the transcript,
then review a structured signal before it can become an order draft. The
Wispr Flow desktop app can dictate into the web chat as normal keyboard input;
there is no undocumented Wispr Flow streaming API integration.

</details>

<details>
<summary><strong>🧩 Parse with guardrails</strong></summary>
<br />

The deterministic parser handles English, Hindi, and Hinglish trade phrases.
Typed schemas, instrument checks, and risk gates validate the result. Unclear
or invalid signals should be reviewed rather than guessed.

</details>

<details>
<summary><strong>📈 Explore markets with demo data</strong></summary>
<br />

The React workspace includes synthetic market fixtures, charts, watchlists,
portfolio views, and a browser voice assistant. The frontend keeps demo data
available when no API URL is configured; displayed demo prices and paper fills
are not live market data or real executions.

</details>

<details>
<summary><strong>✅ Confirm paper orders explicitly</strong></summary>
<br />

Voice chat can prepare a simulated stock order for review. It does not submit
broker orders, and a separate confirmation is required before a demo paper
fill is recorded.

</details>

## 🚀 Get started

**Requirements:** Python 3.12+, Node.js 22+, and npm.

```sh
python -m pip install -e '.[dev]'
npm ci --prefix apps/web
make demo
```

In one terminal, start the API:

```sh
make server
```

In another terminal, start the web app:

```sh
make web
```

Open [http://localhost:5173](http://localhost:5173).

<details>
<summary><strong>Optional: ingest a permitted YouTube livestream</strong></summary>
<br />

Install `ffmpeg` and `yt-dlp`, set `DEEPGRAM_API_KEY` in the server
environment, and provide the HTTPS livestream URL. Confirm the creator's
permission and check current YouTube terms before ingesting. YouTube
distribution adds source latency that this application cannot remove.

</details>

<details>
<summary><strong>What does <code>make demo</code> test?</strong></summary>
<br />

It exercises PCM framing, a known transcript fixture, parsing, validation,
and a simulated paper fill. Its generated audio is a synthetic tone—not
speech—and it does **not** benchmark recognition accuracy or live ASR.

</details>

## 🧭 How it fits together

```mermaid
flowchart LR
    A["🎙️ Permitted audio"] --> B["☁️ Deepgram streaming adapter"]
    B --> C["📝 Transcript"]
    C --> D["🧩 Deterministic parser"]
    D --> E{"🛡️ Schema, instrument & risk checks"}
    E -->|valid draft| F["👀 Human review"]
    E -->|blocked| G["⛔ No order"]
    F -->|explicit confirmation| H["🧪 Paper broker"]
    H --> I["📊 Simulated fill"]
    style A fill:#29234a,stroke:#9b7dff,color:#fff
    style B fill:#193b43,stroke:#49d7e8,color:#fff
    style C fill:#263a54,stroke:#78aeff,color:#fff
    style D fill:#392950,stroke:#cb8bff,color:#fff
    style E fill:#49361d,stroke:#ffc15a,color:#fff
    style F fill:#244733,stroke:#70e1a1,color:#fff
    style G fill:#48252d,stroke:#ff8293,color:#fff
    style H fill:#243750,stroke:#76b9ff,color:#fff
    style I fill:#1f463a,stroke:#73edbf,color:#fff
```

<details>
<summary><strong>🗺️ Open the workspace map</strong></summary>
<br />

| Area | Responsibility |
| --- | --- |
| [`apps/web`](./apps/web) | Mobile-first React PWA, demo authentication, market workspace, and browser voice chat |
| [`apps/server`](./apps/server) | Audio ingest, Deepgram streaming adapter, FastAPI/WebSocket gateway, metrics, and JSONL audit writer |
| [`packages/parser`](./packages/parser) | Deterministic English/Hindi/Hinglish parser, typed schema, instrument validation, and risk gates |
| [`packages/broker`](./packages/broker) | Explicit-confirmation paper broker and fail-closed DhanHQ v2 adapter |
| [`bench`](./bench) | PCM replay and 105 expected-output parser fixtures |
| [`docs`](./docs) | Design, integration notes, compliance questions, and operational runbook |

</details>

## 🛡️ Safety first

<details>
<summary><strong>What is enabled—and what is not?</strong></summary>
<br />

- **Paper mode is the only mode wired into the web confirmation flow.** Demo
  orders use synthetic prices; they never reach a broker.
- The DhanHQ adapter is fail-closed and is not connected to the web order
  confirmation path. Trigger-order mapping is disabled.
- Wispr Flow is a dictation workflow only. Its streaming adapter stays disabled
  because no documented public streaming API has been verified.
- Browser speech recognition and synthesis are available only where supported.
- PostgreSQL and Redis are provisioned but are not integrated into application
  persistence. The current service uses in-memory hot state and JSONL audit
  storage.
- Real-money trading is not safe or enabled.

Read [COMPLIANCE.md](./docs/COMPLIANCE.md) and the
[operational runbook](./docs/runbook.md) before operating a stream or broker
integration.

</details>

## 🌐 Deploy the frontend

Vercel builds and serves the React/Vite frontend as a static site. The FastAPI
backend uses WebSockets and long-running stream tasks, so host it separately
on a WebSocket-capable service.

<details>
<summary><strong>Required and optional deployment settings</strong></summary>
<br />

| Variable | Where | Purpose |
| --- | --- | --- |
| `VITE_API_BASE_URL` | Frontend build | HTTPS origin of the API, without a path |
| `VITE_WS_URL` | Frontend build, optional | Explicit `wss://` endpoint; otherwise derived from the API URL |
| `WEB_ALLOWED_ORIGINS` | API service | Exact site origins, comma-separated; wildcard origins are rejected |
| `DEEPGRAM_API_KEY` | API service only | Enables the configured streaming transcription provider |

Only public URLs belong in `VITE_*` variables. **Never** put API keys or other
secrets in frontend build variables. Configure distinct Production and Preview
values as needed.

</details>

<details>
<summary><strong>Container quickstart</strong></summary>
<br />

Copy `.env.example` to `.env`, set a local-only `POSTGRES_PASSWORD`, optionally
set `DEEPGRAM_API_KEY`, then run:

```sh
docker compose up --build
```

Open [http://localhost:8080](http://localhost:8080). Postgres and Redis are
provisioned for deployment work but are not yet used by the application.

</details>

## 📚 More to explore

- [Integration notes](./docs/integrations.md)
- [Data-source and license register](./docs/data-source-register.md)
- [Compliance notes](./docs/COMPLIANCE.md)
- [Operational runbook](./docs/runbook.md)

<div align="center">
<br />
<strong>Listen carefully. Review every detail. Keep every demo order simulated.</strong>
<br /><br />
<a href="#voice-trades">↑ Back to the top</a>
</div>
