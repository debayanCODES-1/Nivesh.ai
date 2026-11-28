from datetime import date
from enum import StrEnum

from pydantic import BaseModel, ConfigDict, Field


class StrictModel(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)


class OptionType(StrEnum):
    CE = "CE"
    PE = "PE"
    FUT = "FUT"
    EQ = "EQ"


class Side(StrEnum):
    BUY = "BUY"
    SELL = "SELL"


class EntryType(StrEnum):
    MARKET = "MARKET"
    LIMIT = "LIMIT"
    TRIGGER = "TRIGGER"


class Entry(StrictModel):
    type: EntryType
    price: float | None = Field(default=None, gt=0)


class SourceSpan(StrictModel):
    start_ts: float = Field(ge=0)
    end_ts: float = Field(ge=0)
    transcript_snippet: str = Field(min_length=1, max_length=1000)


class ParsedSignal(StrictModel):
    instrument_text: str = Field(min_length=1, max_length=500)
    underlying: str | None = Field(default=None, max_length=30)
    expiry: date | None = None
    strike: float | None = Field(default=None, gt=0)
    option_type: OptionType
    side: Side
    entry: Entry
    stop_loss: float | None = Field(default=None, gt=0)
    targets: list[float] = Field(default_factory=list, max_length=10)
    quantity_lots: int | None = Field(default=None, gt=0)
    confidence: float = Field(ge=0, le=1)
    source_span: SourceSpan
    parse_notes: list[str] = Field(default_factory=list)


class Instrument(StrictModel):
    underlying: str
    expiry: date | None
    strike: float | None
    option_type: OptionType
    security_id: str
    lot_size: int = Field(gt=0)
    freeze_quantity: int = Field(gt=0)
    exchange_segment: str = "NSE_FNO"


class ValidationConfig(StrictModel):
    max_entry_deviation_pct: float = Field(default=10, ge=0, le=100)
    max_loss_per_trade: float = Field(default=5000, gt=0)
    max_loss_per_day: float = Field(default=10000, gt=0)
    max_lots_per_trade: int = Field(default=10, gt=0)
    max_open_positions: int = Field(default=5, gt=0)
    min_confidence: float = Field(default=0.65, ge=0, le=1)
    allowed_underlyings: set[str] = Field(default_factory=lambda: {"NIFTY", "BANKNIFTY", "FINNIFTY"})
    require_market_open: bool = True


class ValidationResult(StrictModel):
    accepted: bool
    needs_review: bool
    reasons: list[str] = Field(default_factory=list)
    risk_reward: float | None = None
    estimated_max_loss: float | None = None
    instrument: Instrument | None = None
