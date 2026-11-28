import re

from .models import Entry, EntryType, OptionType, ParsedSignal, Side, SourceSpan
from .numbers import parse_spoken_number

_UNDERLYINGS = {
    "bank nifty": "BANKNIFTY", "banknifty": "BANKNIFTY",
    "nifty bank": "BANKNIFTY", "fin nifty": "FINNIFTY",
    "finnifty": "FINNIFTY", "nifty": "NIFTY",
}
_FIELD_MARKERS = (
    r"\bstop\s*loss\b|\bstoploss\b|\bsl\b|\btarget\b|\btgt\b|\bquantity\b|"
    r"\bqty\b|\blots?\b|\bentry\b|\bbuy\b|\bsell\b|\babove\b|\bbelow\b|"
    r"\bat\b|\bon\s+dip\b|\bce\b|\bpe\b|\bfutures?\b"
)
_NUM_WORD = (
    r"(?:\d[\d,]*(?:\.\d+)?|zero|oh|ek|one|do|two|teen|three|char|four|panch|"
    r"five|chhe|cheh|six|saat|seven|aath|eight|nau|nine|das|ten|gyarah|eleven|"
    r"barah|twelve|terah|thirteen|chaudah|fourteen|pandrah|fifteen|solah|sixteen|"
    r"satrah|seventeen|atharah|eighteen|unnis|nineteen|twenty|bees|thirty|tees|"
    r"forty|chalis|fifty|pachas|sixty|saath|seventy|sattar|eighty|assi|ninety|"
    r"nabbe|hundred|sau|thousand|hazaar|lakh|lac|million)(?:[\s-]+"
    r"(?:zero|oh|ek|one|do|two|teen|three|char|four|panch|five|chhe|cheh|six|"
    r"saat|seven|aath|eight|nau|nine|das|ten|gyarah|eleven|barah|twelve|terah|"
    r"thirteen|chaudah|fourteen|pandrah|fifteen|solah|sixteen|satrah|seventeen|"
    r"atharah|eighteen|unnis|nineteen|twenty|bees|thirty|tees|forty|chalis|fifty|"
    r"pachas|sixty|saath|seventy|sattar|eighty|assi|ninety|nabbe|hundred|sau|"
    r"thousand|hazaar|lakh|lac|million|\d[\d,]*(?:\.\d+)?))*(?![a-z])"
)
_NUMBER_RE = re.compile(_NUM_WORD, re.IGNORECASE)


def _number_after(text: str, pattern: str) -> float | None:
    matches = list(re.finditer(pattern, text, re.IGNORECASE))
    if not matches:
        return None
    marker = matches[-1]
    tail = text[marker.end():]
    stop = re.search(_FIELD_MARKERS, tail, re.IGNORECASE)
    segment = tail[:stop.start()] if stop else tail
    values = [parse_spoken_number(m.group()) for m in _NUMBER_RE.finditer(segment)]
    return next((value for value in reversed(values) if value is not None), None)


def parse_transcript(
    text: str,
    *,
    start_ts: float = 0,
    end_ts: float = 0,
) -> ParsedSignal | None:
    """Return a structured trade only when the transcript contains core signal intent."""
    lowered = text.lower()
    side_matches = list(re.finditer(r"\b(buy|purchase|long|sell|short)\b", lowered))
    if not side_matches:
        return None
    side = Side.BUY if side_matches[-1].group() in {"buy", "purchase", "long"} else Side.SELL

    underlying = None
    for phrase, canonical in sorted(_UNDERLYINGS.items(), key=lambda item: -len(item[0])):
        if re.search(rf"\b{re.escape(phrase)}\b", lowered):
            underlying = canonical
            break
    option_match = re.search(r"\b(ce|call|pe|put|futures?|future|equity|shares?)\b", lowered)
    if option_match is None:
        return None
    kind_word = option_match.group(1)
    if kind_word in {"ce", "call"}:
        option_type = OptionType.CE
    elif kind_word in {"pe", "put"}:
        option_type = OptionType.PE
    elif kind_word in {"future", "futures"}:
        option_type = OptionType.FUT
    else:
        option_type = OptionType.EQ

    strike = None
    if option_type in {OptionType.CE, OptionType.PE, OptionType.FUT}:
        strike_candidates = [
            parse_spoken_number(match.group())
            for match in _NUMBER_RE.finditer(lowered[:option_match.start()])
        ]
        if strike_candidates:
            strike = next((value for value in reversed(strike_candidates) if value is not None), None)

    entry_price = _number_after(lowered, r"\b(?:above|below|at|entry)\b")
    if entry_price is None:
        entry_price = _number_after(lowered, r"\b(?:buy|sell|purchase|long|short)\b")
    entry_kind = EntryType.MARKET
    if re.search(r"\b(?:above|below)\b", lowered):
        entry_kind = EntryType.TRIGGER
    elif entry_price is not None:
        entry_kind = EntryType.LIMIT

    stop_loss = _number_after(lowered, r"\b(?:stop\s*loss|stoploss|sl)\b")
    quantity = _number_after(lowered, r"\b(?:quantity|qty)\b")
    if quantity is None:
        lot_match = re.search(rf"({_NUM_WORD})\s+lots?\b", lowered, re.IGNORECASE)
        if lot_match:
            quantity = parse_spoken_number(lot_match.group(1))

    correction = re.search(r"\b(?:no\s+wait|sorry|actually|nahi)\b", lowered)
    target_text = lowered[correction.end():] if correction else lowered
    target_matches = list(re.finditer(r"\b(?:target|tgt)\b", target_text))
    targets = []
    for match in target_matches:
        tail = target_text[match.end():]
        stop = re.search(_FIELD_MARKERS, tail, re.IGNORECASE)
        segment = tail[:stop.start()] if stop else tail
        targets.extend(
            value for value in (parse_spoken_number(n.group()) for n in _NUMBER_RE.finditer(segment))
            if value is not None
        )
    # A hypothetical or retrospective phrase alone must not make a card.
    if not underlying or not (entry_price or stop_loss or targets):
        return None

    return ParsedSignal(
        instrument_text=" ".join(text.split())[:500],
        underlying=underlying,
        strike=strike,
        option_type=option_type,
        side=side,
        entry=Entry(type=entry_kind, price=entry_price),
        stop_loss=stop_loss,
        targets=targets,
        quantity_lots=int(quantity) if quantity and quantity.is_integer() else None,
        confidence=0.88 if strike and entry_price and stop_loss and targets else 0.62,
        source_span=SourceSpan(
            start_ts=start_ts,
            end_ts=max(start_ts, end_ts),
            transcript_snippet=" ".join(text.split())[:1000],
        ),
        parse_notes=["Latest matching values take precedence during corrections."]
        if re.search(r"\b(?:no wait|sorry|actually|nahi)\b", lowered)
        else [],
    )


class SignalParser:
    def __init__(self) -> None:
        self._current_signal: ParsedSignal | None = None

    def parse(self, text: str, *, start_ts: float = 0, end_ts: float = 0) -> ParsedSignal | None:
        signal = parse_transcript(text, start_ts=start_ts, end_ts=end_ts)
        if signal is not None:
            self._current_signal = signal
            return signal
        if self._current_signal is None or not re.match(
            r"^\s*(?:(?:change|update|set|modify)\s+)?"
            r"(?:stop\s*loss|stoploss|\bsl\b|target|\btgt\b|quantity|\bqty\b|entry)\b",
            text,
            re.IGNORECASE,
        ):
            return None

        correction = " actually " if re.search(r"\b(?:target|tgt)\b", text, re.IGNORECASE) else " "
        updated = parse_transcript(
            f"{self._current_signal.instrument_text}{correction}{text}",
            start_ts=start_ts,
            end_ts=end_ts,
        )
        if updated is None:
            return None
        updated.source_span.transcript_snippet = " ".join(text.split())[:1000]
        self._current_signal = updated
        return updated
