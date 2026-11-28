from datetime import date

from apps.server.asr import TranscriptSegment
from apps.server.pipeline import SignalPipeline
from voice_trades_parser import Instrument, OptionType, ValidationConfig


def test_partial_draft_finalizes_without_duplicate_card():
    pipeline = SignalPipeline(
        instruments=[
            Instrument(
                underlying="NIFTY",
                expiry=date(2099, 12, 31),
                strike=23000,
                option_type=OptionType.CE,
                security_id="nifty-call",
                lot_size=25,
                freeze_quantity=1800,
            )
        ],
        config=ValidationConfig(require_market_open=False),
    )
    partial = TranscriptSegment(
        text="Nifty 23000 CE buy above 100 SL 90 target 120 quantity 1",
        is_final=False,
        start_ts=0,
        end_ts=1,
        confidence=0.7,
    )
    final = TranscriptSegment(
        text=partial.text,
        is_final=True,
        start_ts=partial.start_ts,
        end_ts=partial.end_ts,
        confidence=partial.confidence,
    )

    draft = pipeline.process_transcript(partial, ltp=100)
    assert draft is not None
    assert not draft.is_final
    duplicate_partial = pipeline.process_transcript(partial, ltp=100)
    assert duplicate_partial is None
    finalized = pipeline.process_transcript(final, ltp=100)
    assert finalized is not None
    assert finalized.card_id == draft.card_id
    assert finalized.is_final
    assert pipeline.process_transcript(final, ltp=100) is None
