import hashlib
import json
import time
from collections import deque
from collections.abc import Callable
from datetime import datetime, timezone
from threading import Lock
from uuid import uuid4

from pydantic import BaseModel, ConfigDict

from voice_trades_parser import (
    Instrument,
    ParsedSignal,
    SignalParser,
    SignalValidator,
    ValidationConfig,
    ValidationResult,
)

from .asr import TranscriptSegment


class OrderCard(BaseModel):
    model_config = ConfigDict(extra="forbid")
    card_id: str
    created_at: datetime
    signal: ParsedSignal
    validation: ValidationResult
    latency_ms: dict[str, float]
    signal_fingerprint: str
    market_ltp: float | None = None
    is_final: bool = True


class StageMetrics:
    """Small lock-protected ring buffer; summary work is off the frame path."""

    def __init__(self, capacity: int = 10_000) -> None:
        self._samples: dict[str, deque[float]] = {}
        self._capacity = capacity
        self._lock = Lock()

    def record(self, stage: str, duration_ms: float) -> None:
        with self._lock:
            self._samples.setdefault(stage, deque(maxlen=self._capacity)).append(duration_ms)

    def snapshot(self) -> dict[str, dict[str, float | int]]:
        with self._lock:
            captured = {key: list(values) for key, values in self._samples.items()}
        result = {}
        for stage, values in captured.items():
            values.sort()
            if not values:
                continue
            result[stage] = {
                "count": len(values),
                "p50_ms": round(values[int((len(values) - 1) * 0.50)], 3),
                "p95_ms": round(values[int((len(values) - 1) * 0.95)], 3),
                "p99_ms": round(values[int((len(values) - 1) * 0.99)], 3),
            }
        return result


class SignalPipeline:
    def __init__(
        self,
        instruments: list[Instrument] | None = None,
        config: ValidationConfig | None = None,
        *,
        dedupe_window_seconds: float = 10,
        ltp_resolver: Callable[[Instrument], float | None] | None = None,
    ) -> None:
        self.parser = SignalParser()
        self.validator = SignalValidator(instruments or [], config)
        self.metrics = StageMetrics()
        self._dedupe_window = dedupe_window_seconds
        self._seen: dict[str, tuple[float, OrderCard]] = {}
        self._ltp_resolver = ltp_resolver

    def process_transcript(
        self,
        segment: TranscriptSegment,
        *,
        ltp: float | None = None,
        open_positions: int = 0,
    ) -> OrderCard | None:
        started = time.monotonic_ns()
        parse_started = time.monotonic_ns()
        signal = self.parser.parse(
            segment.text, start_ts=segment.start_ts, end_ts=segment.end_ts
        )
        parse_ms = (time.monotonic_ns() - parse_started) / 1e6
        self.metrics.record("parse", parse_ms)
        if signal is None:
            return None
        instrument = self.validator.resolve_instrument(signal)
        if ltp is None and instrument is not None and self._ltp_resolver is not None:
            ltp = self._ltp_resolver(instrument)

        fingerprint = hashlib.sha256(
            json.dumps(
                signal.model_dump(
                    mode="json",
                    exclude={"instrument_text", "source_span", "confidence", "parse_notes"},
                ),
                sort_keys=True,
                separators=(",", ":"),
            ).encode()
        ).hexdigest()
        now = time.monotonic()
        self._seen = {
            key: value for key, value in self._seen.items()
            if now - value[0] <= self._dedupe_window
        }
        previous = self._seen.get(fingerprint)
        if previous is not None and (not segment.is_final or previous[1].is_final):
            self.metrics.record("dedupe", (time.monotonic_ns() - started) / 1e6)
            return None

        validation_started = time.monotonic_ns()
        validation = self.validator.validate(
            signal, ltp=ltp, open_positions=open_positions
        )
        self.metrics.record("validation", (time.monotonic_ns() - validation_started) / 1e6)
        total_ms = (time.monotonic_ns() - started) / 1e6
        self.metrics.record("signal_to_card", total_ms)
        card = OrderCard(
            card_id=previous[1].card_id if previous else str(uuid4()),
            created_at=previous[1].created_at if previous else datetime.now(timezone.utc),
            signal=signal,
            validation=validation,
            latency_ms={
                "asr_end_to_card": round(total_ms, 3),
                "parse": round(parse_ms, 3),
            },
            signal_fingerprint=fingerprint,
            market_ltp=ltp,
            is_final=segment.is_final,
        )
        self._seen[fingerprint] = (now, card)
        return card
