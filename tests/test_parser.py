import pytest

from voice_trades_parser import OptionType, Side, SignalParser
from voice_trades_parser.numbers import parse_spoken_number


@pytest.mark.parametrize(
    ("words", "expected"),
    [
        ("fifty two thousand", 52000),
        ("ek sau pachas", 150),
        ("do hazaar", 2000),
        ("three hundred twenty", 320),
        ("1,250", 1250),
    ],
)
def test_spoken_numbers(words, expected):
    assert parse_spoken_number(words) == expected


@pytest.mark.parametrize(
    ("underlying", "kind", "strike", "entry", "stop", "target"),
    [
        (u, kind, strike, entry, stop, target)
        for u in ("Nifty", "BankNifty", "FinNifty", "Nifty Bank", "Bank Nifty")
        for kind in ("CE", "PE")
        for strike, entry, stop, target in (
            (52000, 140, 120, 160),
            (52100, 145, 125, 165),
            (52200, 150, 130, 170),
            (52300, 155, 135, 175),
            (52400, 160, 140, 180),
            (52500, 165, 145, 185),
            (52600, 170, 150, 190),
            (52700, 175, 155, 195),
            (52800, 180, 160, 200),
            (52900, 185, 165, 205),
        )
    ],
)
def test_100_signal_fixtures_parse_all_core_fields(underlying, kind, strike, entry, stop, target):
    text = (
        f"{underlying} {strike} {kind} buy above {entry} "
        f"stop loss {stop} target {target} quantity 1 lot"
    )
    signal = SignalParser().parse(text, start_ts=1.0, end_ts=2.0)

    assert signal is not None
    expected_underlying = (
        "BANKNIFTY" if "bank" in underlying.lower()
        else "FINNIFTY" if "fin" in underlying.lower()
        else "NIFTY"
    )
    assert signal.underlying == expected_underlying
    assert signal.option_type == OptionType(kind)
    assert signal.side == Side.BUY
    assert signal.strike == strike
    assert signal.entry.type.value == "TRIGGER"
    assert signal.entry.price == entry
    assert signal.stop_loss == stop
    assert signal.targets == [target]
    assert signal.quantity_lots == 1
    assert signal.source_span.start_ts == 1.0
    assert signal.source_span.end_ts == 2.0


def test_latest_correction_values_override_previous_fields():
    signal = SignalParser().parse(
        "Nifty 23000 CE buy above 100 SL 90 target 120, no wait, "
        "actually above 110 SL 95 target 130 quantity 2"
    )

    assert signal is not None
    assert signal.entry.price == 110
    assert signal.stop_loss == 95
    assert signal.targets == [130]
    assert signal.quantity_lots == 2
    assert signal.parse_notes


def test_context_updates_followup_fragments_without_new_contract():
    parser = SignalParser()
    initial = parser.parse("BankNifty 52000 CE buy above 140 SL 120 target 160 quantity 1")
    updated = parser.parse("change stop loss to 130")

    assert initial is not None and updated is not None
    assert updated.underlying == "BANKNIFTY"
    assert updated.strike == 52000
    assert updated.stop_loss == 130
    assert updated.targets == [160]
    assert updated.source_span.transcript_snippet == "change stop loss to 130"


@pytest.mark.parametrize(
    "text",
    [
        "That was a 180 point move",
        "Maybe Nifty 23000 CE could go to 180 someday",
        "We booked the 23000 CE trade at 180 earlier",
    ],
)
def test_non_signal_commentary_is_ignored(text):
    assert SignalParser().parse(text) is None
