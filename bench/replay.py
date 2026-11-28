import argparse
import asyncio
import json
import os
import time
from datetime import date
from pathlib import Path

from apps.server.audio import PcmFileSource
from apps.server.asr import TranscriptSegment
from apps.server.pipeline import SignalPipeline, StageMetrics
from bench.create_audio import create_sample
from voice_trades_broker import OrderRequest, PaperBroker
from voice_trades_parser import Instrument, OptionType, ValidationConfig
from voice_trades_parser import parse_transcript


ROOT = Path(__file__).parent
TRANSCRIPT = "Nifty 23000 CE buy above 100 SL 90 target 120 quantity 1"
INSTRUMENTS = [
    Instrument(
        underlying="NIFTY",
        expiry=date(2099, 12, 31),
        strike=23000,
        option_type=OptionType.CE,
        security_id="paper-nifty-ce",
        lot_size=25,
        freeze_quantity=1800,
    )
]


async def replay_audio(path: Path) -> int:
    frame_count = 0
    async for _ in PcmFileSource(path, realtime=True).frames():
        frame_count += 1
    return frame_count


async def run(repetitions: int) -> dict:
    audio_path = ROOT / "generated" / "sample-tone.wav"
    if not audio_path.exists():
        create_sample(audio_path)
    audio_started = time.monotonic_ns()
    frame_count = await replay_audio(audio_path)
    audio_ms = (time.monotonic_ns() - audio_started) / 1e6

    metrics = StageMetrics()
    first_card = None
    for index in range(repetitions):
        pipeline = SignalPipeline(
            instruments=INSTRUMENTS,
            config=ValidationConfig(require_market_open=False),
            dedupe_window_seconds=0,
        )
        asr_started = time.monotonic_ns()
        segment = TranscriptSegment(
            text=TRANSCRIPT,
            is_final=True,
            start_ts=0,
            end_ts=0.2,
            confidence=1,
        )
        asr_fixture_ms = (time.monotonic_ns() - asr_started) / 1e6
        card = pipeline.process_transcript(segment, ltp=100)
        if card is None or not card.validation.accepted:
            raise RuntimeError("The fixed demo signal did not pass paper-mode validation.")
        if first_card is None:
            first_card = card
        snapshot = pipeline.metrics.snapshot()
        for stage, values in snapshot.items():
            metrics.record(stage, float(values["p50_ms"]))
        metrics.record("fixture_asr", asr_fixture_ms)
        metrics.record("audio_replay", audio_ms)

    assert first_card is not None
    paper = PaperBroker({INSTRUMENTS[0].security_id: 100})
    order = await paper.place_order(
        OrderRequest(
            security_id=INSTRUMENTS[0].security_id,
            side=first_card.signal.side,
            quantity=first_card.signal.quantity_lots * INSTRUMENTS[0].lot_size,
            entry_type=first_card.signal.entry.type,
            limit_price=first_card.signal.entry.price,
        ),
        idempotency_key=first_card.card_id,
        confirmation_event_id="explicit-demo-confirmation",
    )
    return {
        "audio_frames": frame_count,
        "fixture_transcript": TRANSCRIPT,
        "card_accepted": first_card.validation.accepted,
        "paper_order_status": order.status.value,
        "metrics": metrics.snapshot(),
    }


def check_regression(results: dict, baseline_path: Path) -> None:
    baseline = json.loads(baseline_path.read_text(encoding="utf-8"))
    for stage, expected in baseline.items():
        actual = results["metrics"].get(stage, {}).get("p95_ms")
        if actual is not None and actual > expected * 1.15:
            raise SystemExit(
                f"{stage} p95 regressed by >15%: baseline={expected:.3f}ms actual={actual:.3f}ms"
            )


def measure_fixture_accuracy() -> dict[str, dict[str, float | int]]:
    fixtures = [
        json.loads(line)
        for line in (ROOT / "fixtures" / "signals.jsonl").read_text(encoding="utf-8").splitlines()
    ]
    totals: dict[str, list[int]] = {}
    for fixture in fixtures:
        language = fixture["language_mix"]
        totals.setdefault(language, [0, 0])
        parsed = parse_transcript(fixture["transcript"])
        totals[language][1] += 1
        if parsed is not None and parsed.model_dump(mode="json") == fixture["expected"]:
            totals[language][0] += 1
    return {
        language: {
            "all_fields_correct": correct / count,
            "correct": correct,
            "total": count,
        }
        for language, (correct, count) in totals.items()
    }


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--repetitions", type=int, default=100)
    parser.add_argument("--baseline", type=Path)
    args = parser.parse_args()
    if args.repetitions < 1:
        raise SystemExit("--repetitions must be positive.")
    result = asyncio.run(run(args.repetitions))
    result["fixture_accuracy_by_language_mix"] = measure_fixture_accuracy()
    print("Audio fixture: synthetic tone, not speech; ASR output is a known transcript fixture.")
    print(json.dumps(result, indent=2))
    threshold = float(os.getenv("MIN_REPLAY_ACCURACY", "0.99"))
    for language, report in result["fixture_accuracy_by_language_mix"].items():
        if report["all_fields_correct"] < threshold:
            raise SystemExit(
                f"{language} all-fields accuracy {report['all_fields_correct']:.3f} "
                f"is below the configured threshold {threshold:.3f}."
            )
    if args.baseline:
        check_regression(result, args.baseline)


if __name__ == "__main__":
    main()
