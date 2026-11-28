import asyncio
import json
import os
import time
from collections.abc import AsyncIterable, AsyncIterator
from dataclasses import dataclass
from urllib.parse import urlencode

from websockets.asyncio.client import connect
from websockets.exceptions import ConnectionClosed

from .audio import AudioFrame


@dataclass(frozen=True, slots=True)
class TranscriptSegment:
    text: str
    is_final: bool
    start_ts: float
    end_ts: float
    confidence: float


class AsrProvider:
    def stream(self, audio_frames: AsyncIterable[AudioFrame]) -> AsyncIterator[TranscriptSegment]:
        raise NotImplementedError


class WisprFlowProvider(AsrProvider):
    """Reserved provider adapter; Wispr Flow has no verified public streaming API."""

    def stream(self, audio_frames: AsyncIterable[AudioFrame]) -> AsyncIterator[TranscriptSegment]:
        raise RuntimeError(
            "Wispr Flow does not document a public streaming ASR API; configure a supported provider."
        )


class DeepgramStreamingProvider(AsrProvider):
    """Deepgram Nova-3 WebSocket streaming using the documented v1 listen API."""

    def __init__(self, api_key: str | None = None, language: str = "multi") -> None:
        self.api_key = api_key or os.getenv("DEEPGRAM_API_KEY")
        self.language = language
        if not self.api_key:
            raise ValueError("DEEPGRAM_API_KEY is required for Deepgram streaming.")

    async def stream(
        self, audio_frames: AsyncIterable[AudioFrame]
    ) -> AsyncIterator[TranscriptSegment]:
        params = [
            ("model", "nova-3"),
            ("language", self.language),
            ("encoding", "linear16"),
            ("sample_rate", "16000"),
            ("channels", "1"),
            ("interim_results", "true"),
            ("endpointing", "300"),
            ("utterance_end_ms", "1000"),
        ]
        params.extend(
            ("keyterm", keyterm)
            for keyterm in (
                "NIFTY", "BANKNIFTY", "FINNIFTY", "CE", "PE", "strike",
                "stop loss", "target", "expiry", "lot", "NSE",
            )
        )
        uri = "wss://api.deepgram.com/v1/listen?" + urlencode(params)
        async with connect(
            uri,
            additional_headers={"Authorization": f"Token {self.api_key}"},
            ping_interval=20,
            ping_timeout=20,
            max_size=2**20,
        ) as socket:
            async def send_audio() -> None:
                async for frame in audio_frames:
                    await socket.send(frame.pcm_s16le)
                await socket.send(json.dumps({"type": "CloseStream"}))

            sender = asyncio.create_task(send_audio())
            try:
                async for message in socket:
                    received_ts = time.monotonic()
                    data = json.loads(message)
                    if data.get("type") == "Error":
                        raise RuntimeError(f"Deepgram streaming error: {data.get('description', 'unknown error')}")
                    if data.get("type") != "Results":
                        continue
                    alternatives = data.get("channel", {}).get("alternatives", [])
                    if not alternatives:
                        continue
                    alternative = alternatives[0]
                    text = alternative.get("transcript", "").strip()
                    if not text:
                        continue
                    start = float(data.get("start", 0))
                    end = start + float(data.get("duration", 0))
                    yield TranscriptSegment(
                        text=text,
                        is_final=bool(data.get("is_final", False)),
                        start_ts=start,
                        end_ts=end or received_ts,
                        confidence=float(alternative.get("confidence", 0)),
                    )
            except ConnectionClosed:
                if not sender.done():
                    await sender
            finally:
                if not sender.done():
                    sender.cancel()
                    await asyncio.gather(sender, return_exceptions=True)
