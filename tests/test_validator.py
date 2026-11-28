from datetime import date, datetime
from zoneinfo import ZoneInfo

from voice_trades_parser import (
    Instrument,
    OptionType,
    SignalParser,
    SignalValidator,
    ValidationConfig,
)


def make_validator(**config):
    instrument = Instrument(
        underlying="NIFTY",
        expiry=date(2026, 12, 31),
        strike=23000,
        option_type=OptionType.CE,
        security_id="test-security",
        lot_size=25,
        freeze_quantity=1800,
    )
    return SignalValidator([instrument], ValidationConfig(**config))


def make_signal(text="Nifty 23000 CE buy above 100 SL 90 target 120 quantity 1"):
    signal = SignalParser().parse(text)
    assert signal is not None
    signal.expiry = date(2026, 12, 31)
    return signal


def test_validator_accepts_contract_within_limits():
    result = make_validator().validate(
        make_signal(),
        ltp=101,
        now=datetime(2026, 11, 23, 10, 0, tzinfo=ZoneInfo("Asia/Kolkata")),
    )

    assert result.accepted
    assert result.risk_reward == 2
    assert result.estimated_max_loss == 250


def test_validator_blocks_missing_instrument_and_risk_gate():
    result = make_validator(max_loss_per_trade=100).validate(
        make_signal("Nifty 23000 CE buy above 100 SL 90 target 120 quantity 1"),
        ltp=100,
        now=datetime(2026, 11, 23, 10, 0, tzinfo=ZoneInfo("Asia/Kolkata")),
    )

    assert not result.accepted
    assert any("risk limit" in reason for reason in result.reasons)


def test_validator_marks_low_confidence_for_review():
    signal = make_signal("Nifty 23000 CE buy above 100")
    result = make_validator().validate(
        signal,
        ltp=100,
        now=datetime(2026, 11, 23, 10, 0, tzinfo=ZoneInfo("Asia/Kolkata")),
    )
    assert result.needs_review


def test_validator_blocks_market_closed():
    result = make_validator().validate(
        make_signal(),
        ltp=100,
        now=datetime(2026, 11, 23, 17, 0, tzinfo=ZoneInfo("Asia/Kolkata")),
    )
    assert not result.accepted
    assert any("trading hours" in reason for reason in result.reasons)


def test_validator_trips_daily_loss_limit():
    result = make_validator(max_loss_per_day=1000).validate(
        make_signal(),
        ltp=100,
        daily_loss=1000,
        now=datetime(2026, 11, 23, 10, 0, tzinfo=ZoneInfo("Asia/Kolkata")),
    )
    assert not result.accepted
    assert any("daily loss" in reason for reason in result.reasons)
