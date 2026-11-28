from datetime import datetime, time
from zoneinfo import ZoneInfo

from .models import (
    EntryType,
    Instrument,
    OptionType,
    ParsedSignal,
    Side,
    ValidationConfig,
    ValidationResult,
)

_INDIA = ZoneInfo("Asia/Kolkata")


class SignalValidator:
    def __init__(
        self,
        instruments: list[Instrument],
        config: ValidationConfig | None = None,
    ) -> None:
        self._instruments = {
            (i.underlying, i.expiry, i.strike, i.option_type): i for i in instruments
        }
        self.config = config or ValidationConfig()

    def resolve_instrument(
        self, signal: ParsedSignal, *, now: datetime | None = None
    ) -> Instrument | None:
        current = (now or datetime.now(_INDIA)).astimezone(_INDIA)
        if signal.expiry is None and signal.option_type != OptionType.EQ:
            candidates = [
                candidate for candidate in self._instruments.values()
                if candidate.underlying == signal.underlying
                and candidate.strike == signal.strike
                and candidate.option_type == signal.option_type
                and candidate.expiry is not None
                and candidate.expiry >= current.date()
            ]
            if candidates:
                instrument = min(candidates, key=lambda candidate: candidate.expiry)
                signal.expiry = instrument.expiry
                return instrument
            return None
        return self._instruments.get(
            (signal.underlying, signal.expiry, signal.strike, signal.option_type)
        )

    def validate(
        self,
        signal: ParsedSignal,
        *,
        ltp: float | None,
        open_positions: int = 0,
        daily_loss: float = 0,
        now: datetime | None = None,
    ) -> ValidationResult:
        reasons: list[str] = []
        instrument = None
        if signal.underlying not in self.config.allowed_underlyings:
            reasons.append("Underlying is not in the allowed instrument list.")
        if signal.strike is None and signal.option_type != OptionType.EQ:
            reasons.append("A strike is required for this contract.")
        current = (now or datetime.now(_INDIA)).astimezone(_INDIA)
        instrument = self.resolve_instrument(signal, now=current)
        if instrument is None:
            reasons.append("Contract is missing from the instrument master.")
        if signal.quantity_lots is None:
            reasons.append("Quantity in lots is required.")
        elif signal.quantity_lots > self.config.max_lots_per_trade:
            reasons.append("Quantity exceeds the configured maximum lots.")
        if open_positions >= self.config.max_open_positions:
            reasons.append("Maximum open positions reached.")
        if daily_loss < 0:
            raise ValueError("Daily realized loss must be a non-negative amount.")
        if daily_loss >= self.config.max_loss_per_day:
            reasons.append("Maximum daily loss reached.")
        if ltp is None or ltp <= 0:
            reasons.append("Live LTP is unavailable.")
        elif signal.entry.price is not None:
            deviation = abs(signal.entry.price - ltp) / ltp * 100
            if deviation > self.config.max_entry_deviation_pct:
                reasons.append("Entry price is too far from live LTP.")

        if signal.entry.price is None and signal.entry.type != EntryType.MARKET:
            reasons.append("Entry price is required for limit and trigger orders.")
        if signal.stop_loss is None:
            reasons.append("Stop loss is required.")
        if not signal.targets:
            reasons.append("At least one target is required.")

        if self.config.require_market_open:
            if current.weekday() >= 5 or not (time(9, 15) <= current.time() <= time(15, 30)):
                reasons.append("NSE trading hours are closed.")

        effective_entry = signal.entry.price if signal.entry.price is not None else ltp
        if effective_entry is not None and signal.stop_loss is not None:
            risk = (
                effective_entry - signal.stop_loss
                if signal.side == Side.BUY
                else signal.stop_loss - effective_entry
            )
            if risk <= 0:
                reasons.append("Stop loss is on the wrong side of entry.")
                risk_reward = None
            else:
                units = (instrument.lot_size * signal.quantity_lots) if instrument and signal.quantity_lots else 0
                estimated_loss = risk * units
                if estimated_loss > self.config.max_loss_per_trade:
                    reasons.append("Estimated loss exceeds the per-trade risk limit.")
                favorable_targets = [
                    t for t in signal.targets
                    if (t > effective_entry if signal.side == Side.BUY else t < effective_entry)
                ]
                if signal.targets and len(favorable_targets) != len(signal.targets):
                    reasons.append("Target is on the wrong side of entry.")
                reward = abs(favorable_targets[0] - effective_entry) if favorable_targets else None
                risk_reward = reward / risk if reward is not None else None
            if risk > 0:
                estimated_loss = risk * (
                    instrument.lot_size * signal.quantity_lots
                    if instrument and signal.quantity_lots
                    else 0
                )
        else:
            risk_reward = None
            estimated_loss = None

        if instrument and signal.quantity_lots is not None:
            quantity = signal.quantity_lots * instrument.lot_size
            if quantity > instrument.freeze_quantity:
                reasons.append("Order quantity exceeds the exchange freeze quantity.")
        needs_review = signal.confidence < self.config.min_confidence
        return ValidationResult(
            accepted=not reasons,
            needs_review=needs_review,
            reasons=reasons,
            risk_reward=risk_reward,
            estimated_max_loss=estimated_loss,
            instrument=instrument,
        )
