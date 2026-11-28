import wave

import pytest

from apps.server.audio import FRAME_BYTES, FRAME_DURATION_MS, PcmFileSource, SAMPLE_RATE


@pytest.mark.asyncio
async def test_pcm_wav_source_yields_exact_20ms_frames(tmp_path):
    path = tmp_path / "sample.wav"
    with wave.open(str(path), "wb") as wav:
        wav.setnchannels(1)
        wav.setsampwidth(2)
        wav.setframerate(SAMPLE_RATE)
        wav.writeframes(b"\0" * (FRAME_BYTES * 3))

    frames = [frame async for frame in PcmFileSource(path, realtime=False).frames()]
    assert len(frames) == 3
    assert all(len(frame.pcm_s16le) == FRAME_BYTES for frame in frames)
    assert FRAME_DURATION_MS == 20


@pytest.mark.asyncio
async def test_pcm_source_rejects_wrong_sample_rate(tmp_path):
    path = tmp_path / "wrong.wav"
    with wave.open(str(path), "wb") as wav:
        wav.setnchannels(1)
        wav.setsampwidth(2)
        wav.setframerate(8000)
        wav.writeframes(b"\0" * 640)
    with pytest.raises(ValueError, match="mono, 16 kHz"):
        _ = [frame async for frame in PcmFileSource(path, realtime=False).frames()]
