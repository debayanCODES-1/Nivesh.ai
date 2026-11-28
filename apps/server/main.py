import asyncio
import os
from contextlib import asynccontextmanager
from datetime import datetime, timezone
from urllib.parse import urlsplit
from uuid import uuid4

from fastapi import FastAPI, HTTPException, WebSocket, WebSocketDisconnect
from pydantic import BaseModel, ConfigDict, Field

from voice_trades_broker import (
    BrokerError,
    DhanMarketFeed,
    LtpCache,
    MarketTick,
    OrderRequest,
    PaperBroker,
)
from voice_trades_parser import ParsedSignal, SignalValidator

from .asr import DeepgramStreamingProvider, TranscriptSegment
from .audio import YouTubeAudioSource
from .config import Settings
from .instrument_master import load_dhan_instrument_master
from .pipeline import OrderCard, SignalPipeline


class TranscriptRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    text: str = Field(min_length=1, max_length=4000)
    is_final: bool = True
    start_ts: float = Field(default=0, ge=0)
    end_ts: float = Field(default=0, ge=0)


class ConfirmationRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    confirm: bool
    user_id: str = Field(min_length=1, max_length=100)
    edits: dict[str, str | float | int | list[float] | None] = Field(default_factory=dict)


class YouTubeStreamRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    url: str = Field(min_length=12, max_length=2048)


class KillSwitchRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    active: bool
    cancel_pending: bool = False
    user_id: str = Field(min_length=1, max_length=100)


class AuditEvent(BaseModel):
    event_id: str
    event_type: str
    at: datetime
    user_id: str | None = None
    card_id: str | None = None
    transcript: str | None = None
    parsed_fields: dict | None = None
    edits: dict | None = None
    details: dict = Field(default_factory=dict)


class AuditWriter:
    def __init__(self, path: str) -> None:
        self.path = path
        self.queue: asyncio.Queue[AuditEvent | None] = asyncio.Queue(maxsize=10_000)
        self.task: asyncio.Task | None = None

    async def start(self) -> None:
        self.task = asyncio.create_task(self._run())

    def record(self, event: AuditEvent) -> None:
        if self.task is None:
            raise RuntimeError("Audit writer is not running.")
        if self.task.done():
            self.task.result()
            raise RuntimeError("Audit writer stopped unexpectedly.")
        try:
            self.queue.put_nowait(event)
        except asyncio.QueueFull as exc:
            raise RuntimeError("Audit queue is full; refusing to discard audit data.") from exc

    async def close(self) -> None:
        if self.task is None:
            return
        if self.task.done():
            self.task.result()
            return
        await self.queue.put(None)
        await self.task

    async def _run(self) -> None:
        while True:
            event = await self.queue.get()
            try:
                if event is None:
                    return
                line = event.model_dump_json() + "\n"
                await asyncio.to_thread(self._append_line, line)
            finally:
                self.queue.task_done()

    def _append_line(self, line: str) -> None:
        os.makedirs(os.path.dirname(self.path) or ".", exist_ok=True)
        with open(self.path, "a", encoding="utf-8") as audit_file:
            audit_file.write(line)
            audit_file.flush()


@asynccontextmanager
async def lifespan(app: FastAPI):
    settings = Settings.from_env()
    instruments = (
        load_dhan_instrument_master(settings.instrument_master_path)
        if settings.instrument_master_path else []
    )
    app.state.settings = settings
    app.state.ltp_cache = LtpCache()
    app.state.pipeline = SignalPipeline(
        instruments=instruments,
        ltp_resolver=lambda instrument: app.state.ltp_cache.get(instrument.security_id),
    )
    app.state.cards = {}
    app.state.queues = {}
    app.state.paper = PaperBroker()
    app.state.confirmations = {}
    app.state.stream_task = None
    app.state.stream_id = None
    app.state.stream_status = "idle"
    app.state.kill_switch_active = False
    app.state.audit = AuditWriter(settings.audit_log_path)
    await app.state.audit.start()
    app.state.market_feed_task = None
    if settings.dhan_feed_enabled:
        feed = DhanMarketFeed(
            settings.dhan_client_id or "",
            settings.dhan_access_token or "",
            app.state.ltp_cache,
        )
        app.state.market_feed_task = asyncio.create_task(
            _run_market_feed(feed, settings.feed_instruments)
        )
    yield
    if app.state.market_feed_task is not None:
        app.state.market_feed_task.cancel()
        await asyncio.gather(app.state.market_feed_task, return_exceptions=True)
    await app.state.audit.close()


app = FastAPI(
    title="voice_trades",
    description="Transcribes and structures stream speech; it does not generate trade recommendations.",
    lifespan=lifespan,
)


async def broadcast(payload: dict) -> None:
    stale = []
    for queue, websocket in list(app.state.queues.items()):
        try:
            queue.put_nowait(payload)
        except asyncio.QueueFull:
            stale.append((queue, websocket))
    for queue, websocket in stale:
        app.state.queues.pop(queue, None)
        asyncio.create_task(websocket.close(code=1013, reason="Slow WebSocket consumer."))


async def publish_card(card: OrderCard) -> None:
    app.state.cards[card.card_id] = card
    app.state.audit.record(AuditEvent(
        event_id=str(uuid4()),
        event_type="signal_created",
        at=datetime.now(timezone.utc),
        card_id=card.card_id,
        transcript=card.signal.source_span.transcript_snippet,
        parsed_fields=card.signal.model_dump(mode="json"),
        details={"validation": card.validation.model_dump(mode="json")},
    ))
    await broadcast({"type": "signal", "card": card.model_dump(mode="json")})


def _edited_signal(card: OrderCard, edits: dict) -> ParsedSignal:
    allowed = {
        "underlying", "expiry", "strike", "option_type", "side",
        "stop_loss", "targets", "quantity_lots", "entry.price",
    }
    unknown = set(edits) - allowed
    if unknown:
        raise HTTPException(status_code=422, detail=f"Unsupported edited field(s): {', '.join(sorted(unknown))}")
    values = card.signal.model_dump(mode="python")
    for key, value in edits.items():
        if key == "entry.price":
            values["entry"]["price"] = value
        else:
            values[key] = value
    try:
        return ParsedSignal.model_validate(values)
    except Exception as exc:
        raise HTTPException(status_code=422, detail=f"Edited fields are invalid: {exc}") from exc


def _allowed_youtube_url(url: str) -> bool:
    parsed = urlsplit(url)
    return parsed.scheme == "https" and parsed.hostname in {
        "youtube.com", "www.youtube.com", "m.youtube.com",
        "youtu.be", "www.youtube-nocookie.com",
    }


@app.get("/health")
async def health() -> dict:
    return {"status": "ok", "mode": "paper"}


@app.get("/api/metrics")
async def metrics() -> dict:
    return app.state.pipeline.metrics.snapshot()


@app.get("/api/signals")
async def list_signals() -> list[dict]:
    return [card.model_dump(mode="json") for card in app.state.cards.values()]


@app.post("/api/transcripts")
async def ingest_transcript(request: TranscriptRequest) -> dict:
    segment = TranscriptSegment(
        text=request.text,
        is_final=request.is_final,
        start_ts=request.start_ts,
        end_ts=max(request.start_ts, request.end_ts),
        confidence=1.0,
    )
    card = app.state.pipeline.process_transcript(segment)
    await broadcast({
        "type": "transcript",
        "text": request.text,
        "is_final": request.is_final,
        "matched": card is not None,
    })
    app.state.audit.record(AuditEvent(
        event_id=str(uuid4()),
        event_type="transcript_received",
        at=datetime.now(timezone.utc),
        transcript=request.text,
        details={"is_final": request.is_final},
    ))
    if card is None:
        return {"signal": None}
    await publish_card(card)
    return {"type": "signal", "card": card.model_dump(mode="json")}


@app.post("/api/signals/{card_id}/confirm")
async def confirm_signal(card_id: str, request: ConfirmationRequest) -> dict:
    card: OrderCard | None = app.state.cards.get(card_id)
    if card is None:
        raise HTTPException(status_code=404, detail="Signal card not found.")
    if not request.confirm:
        app.state.audit.record(AuditEvent(
            event_id=str(uuid4()), event_type="signal_rejected",
            at=datetime.now(timezone.utc), user_id=request.user_id,
            card_id=card_id, transcript=card.signal.source_span.transcript_snippet,
            parsed_fields=card.signal.model_dump(mode="json"), edits=request.edits,
        ))
        return {"status": "rejected"}
    if app.state.kill_switch_active:
        raise HTTPException(status_code=423, detail="Kill switch is active; new orders are halted.")
    if not card.validation.accepted or card.validation.instrument is None:
        raise HTTPException(
            status_code=409,
            detail={"message": "Signal failed hard validation; cannot execute.", "reasons": card.validation.reasons},
        )
    age_seconds = (datetime.now(timezone.utc) - card.created_at).total_seconds()
    if age_seconds > 10:
        raise HTTPException(status_code=409, detail="Signal is stale and must be captured again.")
    signal = _edited_signal(card, request.edits)
    instrument = card.validation.instrument
    ltp = app.state.ltp_cache.get(instrument.security_id, max_age_seconds=3)
    if ltp is None:
        raise HTTPException(status_code=409, detail="No fresh market-feed LTP is available.")
    validation = SignalValidator(
        [instrument], app.state.pipeline.validator.config
    ).validate(signal, ltp=ltp)
    if not validation.accepted:
        raise HTTPException(
            status_code=409,
            detail={"message": "Edited order failed hard validation.", "reasons": validation.reasons},
        )
    if signal.quantity_lots is None or (
        signal.entry.type.value != "MARKET" and signal.entry.price is None
    ):
        raise HTTPException(status_code=409, detail="Signal lacks a validated quantity or entry price.")
    event_id = str(uuid4())
    app.state.audit.record(AuditEvent(
        event_id=event_id, event_type="user_confirmation",
        at=datetime.now(timezone.utc), user_id=request.user_id,
        card_id=card_id, transcript=signal.source_span.transcript_snippet,
        parsed_fields=signal.model_dump(mode="json"), edits=request.edits,
    ))
    order_request = OrderRequest(
        security_id=instrument.security_id,
        side=signal.side,
        quantity=signal.quantity_lots * instrument.lot_size,
        entry_type=signal.entry.type,
        limit_price=signal.entry.price,
    )
    existing_confirmation = app.state.confirmations.get(card_id)
    if existing_confirmation is not None:
        previous_request, previous_result = existing_confirmation
        if previous_request != order_request:
            raise HTTPException(status_code=409, detail="This card was already confirmed with different fields.")
        return {"status": "paper_order_placed", "order": previous_result.model_dump(mode="json")}
    app.state.paper.update_ltp(instrument.security_id, ltp)
    try:
        result = await app.state.paper.place_order(
            order_request,
            idempotency_key=card_id,
            confirmation_event_id=event_id,
        )
    except BrokerError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    app.state.confirmations[card_id] = (order_request, result)
    app.state.audit.record(AuditEvent(
        event_id=str(uuid4()), event_type="paper_order_placed",
        at=datetime.now(timezone.utc), user_id=request.user_id,
        card_id=card_id, details=result.model_dump(mode="json"),
    ))
    return {"status": "paper_order_placed", "order": result.model_dump(mode="json")}


@app.post("/api/streams/youtube", status_code=202)
async def start_youtube_stream(payload: YouTubeStreamRequest) -> dict:
    url = payload.url
    if not _allowed_youtube_url(url):
        raise HTTPException(status_code=422, detail="Provide an HTTPS YouTube livestream URL.")
    if app.state.stream_task is not None and not app.state.stream_task.done():
        raise HTTPException(status_code=409, detail="Only one ingest stream is supported by this process.")
    try:
        provider = DeepgramStreamingProvider()
    except ValueError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    stream_id = str(uuid4())
    app.state.stream_id = stream_id
    app.state.stream_status = "starting"
    app.state.stream_task = asyncio.create_task(_run_youtube_stream(stream_id, url, provider))
    return {"stream_id": stream_id, "status": "starting", "mode": "paper"}


async def _run_youtube_stream(stream_id: str, url: str, provider: DeepgramStreamingProvider) -> None:
    app.state.stream_status = "running"
    await broadcast({"type": "stream_status", "stream_id": stream_id, "status": "running"})
    try:
        async for segment in provider.stream(YouTubeAudioSource(url).frames()):
            card = app.state.pipeline.process_transcript(segment)
            await broadcast({
                "type": "transcript",
                "text": segment.text,
                "is_final": segment.is_final,
                "matched": card is not None,
            })
            if card is not None:
                await publish_card(card)
    except asyncio.CancelledError:
        raise
    except Exception as exc:
        app.state.stream_status = "error"
        # Provider exception text is omitted because it may contain request metadata.
        await broadcast({"type": "stream_status", "stream_id": stream_id, "status": "error"})
        app.state.audit.record(AuditEvent(
            event_id=str(uuid4()),
            event_type="stream_error",
            at=datetime.now(timezone.utc),
            details={"stream_id": stream_id, "error_type": type(exc).__name__},
        ))
        return
    app.state.stream_status = "stopped"
    await broadcast({"type": "stream_status", "stream_id": stream_id, "status": "stopped"})


async def _run_market_feed(
    feed: DhanMarketFeed, instruments: tuple[tuple[str, str], ...]
) -> None:
    try:
        async for tick in feed.stream(instruments):
            app.state.paper.update_ltp(tick.security_id, tick.ltp)
            for card in app.state.cards.values():
                instrument = card.validation.instrument
                if instrument and instrument.security_id == tick.security_id:
                    card.market_ltp = tick.ltp
                    card.validation = app.state.pipeline.validator.validate(
                        card.signal, ltp=tick.ltp
                    )
                    await broadcast({
                        "type": "market_tick",
                        "card_id": card.card_id,
                        "ltp": tick.ltp,
                        "validation": card.validation.model_dump(mode="json"),
                    })
    except asyncio.CancelledError:
        raise
    except Exception as exc:
        app.state.audit.record(AuditEvent(
            event_id=str(uuid4()),
            event_type="market_feed_error",
            at=datetime.now(timezone.utc),
            details={"error_type": type(exc).__name__},
        ))
        await broadcast({"type": "market_feed_status", "status": "error"})


@app.get("/api/streams/status")
async def stream_status() -> dict:
    return {"stream_id": app.state.stream_id, "status": app.state.stream_status}


@app.post("/api/kill-switch")
async def set_kill_switch(request: KillSwitchRequest) -> dict:
    if request.cancel_pending:
        raise HTTPException(
            status_code=501,
            detail="Pending-order cancellation is unavailable until a broker adapter is configured.",
        )
    app.state.kill_switch_active = request.active
    app.state.audit.record(AuditEvent(
        event_id=str(uuid4()),
        event_type="kill_switch_activated" if request.active else "kill_switch_deactivated",
        at=datetime.now(timezone.utc),
        user_id=request.user_id,
        details={"cancel_pending": request.cancel_pending},
    ))
    await broadcast({"type": "kill_switch", "active": request.active})
    return {"active": app.state.kill_switch_active}


@app.websocket("/ws")
async def signal_websocket(websocket: WebSocket) -> None:
    await websocket.accept()
    queue: asyncio.Queue[dict] = asyncio.Queue(maxsize=100)
    app.state.queues[queue] = websocket
    try:
        while True:
            await websocket.send_json(await queue.get())
    except WebSocketDisconnect:
        pass
    finally:
        app.state.queues.pop(queue, None)
