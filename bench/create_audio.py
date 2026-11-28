import math
import struct
import wave
from pathlib import Path


def create_sample(path: Path) -> None:
    """Create a short synthetic PCM tone used only to test frame transport."""
    sample_rate = 16_000
    duration_seconds = 0.2
    amplitude = 2400
    samples = int(sample_rate * duration_seconds)
    path.parent.mkdir(parents=True, exist_ok=True)
    with wave.open(str(path), "wb") as wav:
        wav.setnchannels(1)
        wav.setsampwidth(2)
        wav.setframerate(sample_rate)
        wav.writeframes(b"".join(
            struct.pack("<h", int(amplitude * math.sin(2 * math.pi * 440 * i / sample_rate)))
            for i in range(samples)
        ))


if __name__ == "__main__":
    destination = Path(__file__).parent / "generated" / "sample-tone.wav"
    destination.parent.mkdir(parents=True, exist_ok=True)
    create_sample(destination)
    print(f"Generated synthetic PCM tone at {destination} (not speech).")
