import asyncio
import io
import shutil
import time
import wave
from collections.abc import AsyncIterator
from dataclasses import dataclass
from pathlib import Path


SAMPLE_RATE = 16_000
FRAME_DURATION_MS = 20
FRAME_BYTES = SAMPLE_RATE * 2 * FRAME_DURATION_MS // 1000


@dataclass(frozen=True, slots=True)
class AudioFrame:
    pcm_s16le: memoryview
    capture_ts: float


class AudioSource:
    def frames(self) -> AsyncIterator[AudioFrame]:
        raise NotImplementedError


class PcmFileSource(AudioSource):
    """Replay a mono 16 kHz PCM WAV file in real-time, 20 ms frames."""

    def __init__(self, path: str | Path, *, realtime: bool = True) -> None:
        self.path = Path(path)
        self.realtime = realtime

    async def frames(self) -> AsyncIterator[AudioFrame]:
        raw = await asyncio.to_thread(self.path.read_bytes)
        with wave.open(io.BytesIO(raw), "rb") as wav:
            if wav.getframerate() != SAMPLE_RATE or wav.getnchannels() != 1 or wav.getsampwidth() != 2:
                raise ValueError("Audio WAV must be mono, 16 kHz, signed 16-bit PCM.")
            if wav.getcomptype() != "NONE":
                raise ValueError("Compressed WAV input is not supported.")
            pcm = wav.readframes(wav.getnframes())
        timestamp = time.monotonic()
        for offset in range(0, len(pcm) - FRAME_BYTES + 1, FRAME_BYTES):
            if self.realtime:
                await asyncio.sleep(FRAME_DURATION_MS / 1000)
            yield AudioFrame(memoryview(pcm)[offset:offset + FRAME_BYTES], time.monotonic())


class YouTubeAudioSource(AudioSource):
    """Resolve and decode a live YouTube audio stream with yt-dlp and ffmpeg."""

    def __init__(
        self,
        url: str,
        *,
        reconnect: bool = True,
        max_reconnects: int = 5,
    ) -> None:
        self.url = url
        self.reconnect = reconnect
        self.max_reconnects = max_reconnects

    async def _resolve(self) -> str:
        if shutil.which("yt-dlp") is None:
            raise RuntimeError("yt-dlp is required for YouTube ingest.")
        proc = await asyncio.create_subprocess_exec(
            "yt-dlp", "--no-warnings", "--no-playlist", "--get-url",
            "-f", "bestaudio[protocol^=http]/bestaudio/best", self.url,
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.PIPE,
        )
        stdout, stderr = await proc.communicate()
        if proc.returncode != 0:
            raise RuntimeError(f"yt-dlp could not resolve the live stream: {stderr.decode(errors='replace')[-500:]}")
        urls = stdout.decode().splitlines()
        if not urls:
            raise RuntimeError("yt-dlp returned no playable audio URL.")
        return urls[0]

    async def frames(self) -> AsyncIterator[AudioFrame]:
        if shutil.which("ffmpeg") is None:
            raise RuntimeError("ffmpeg is required for YouTube ingest.")
        attempt = 0
        while True:
            proc = None
            try:
                stream_url = await self._resolve()
                proc = await asyncio.create_subprocess_exec(
                    "ffmpeg", "-nostdin", "-hide_banner", "-loglevel", "error",
                    "-fflags", "nobuffer", "-flags", "low_delay",
                    "-probesize", "32", "-analyzeduration", "0",
                    "-i", stream_url, "-vn", "-f", "s16le", "-ac", "1",
                    "-ar", str(SAMPLE_RATE), "pipe:1",
                    stdout=asyncio.subprocess.PIPE,
                    stderr=asyncio.subprocess.DEVNULL,
                )
                if proc.stdout is None:
                    raise RuntimeError("ffmpeg did not expose a PCM output stream.")
                buffer = bytearray()
                while True:
                    try:
                        chunk = await asyncio.wait_for(
                            proc.stdout.read(FRAME_BYTES), timeout=15
                        )
                    except TimeoutError:
                        break
                    if not chunk:
                        break
                    buffer.extend(chunk)
                    while len(buffer) >= FRAME_BYTES:
                        frame = memoryview(bytes(buffer[:FRAME_BYTES]))
                        del buffer[:FRAME_BYTES]
                        yield AudioFrame(frame, time.monotonic())
                await proc.wait()
                if proc.returncode == 0:
                    raise RuntimeError("YouTube audio stream ended.")
                raise RuntimeError("ffmpeg audio decoder exited unexpectedly.")
            except asyncio.CancelledError:
                raise
            except Exception as exc:
                if not self.reconnect or attempt >= self.max_reconnects:
                    raise RuntimeError(
                        f"YouTube audio ingest failed ({type(exc).__name__})."
                    ) from exc
            finally:
                if proc is not None and proc.returncode is None:
                    proc.terminate()
                    await proc.wait()
            await asyncio.sleep(min(2 ** attempt, 16))
            attempt += 1


class WebRtcVad:
    """WebRTC VAD adapter; requires the optional webrtcvad-wheels package."""

    def __init__(self, aggressiveness: int = 2) -> None:
        try:
            import webrtcvad
        except ImportError as exc:
            raise RuntimeError("Install the 'webrtcvad-wheels' package to use WebRtcVad.") from exc
        self._vad = webrtcvad.Vad(aggressiveness)

    def is_speech(self, frame: AudioFrame) -> bool:
        return self._vad.is_speech(frame.pcm_s16le, SAMPLE_RATE)
