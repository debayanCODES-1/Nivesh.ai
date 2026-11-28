import json
from pathlib import Path


ROOT = Path(__file__).parent
UNDERLYINGS = (
    ("Nifty", "NIFTY"), ("BankNifty", "BANKNIFTY"), ("FinNifty", "FINNIFTY"),
    ("Nifty Bank", "BANKNIFTY"), ("Bank Nifty", "BANKNIFTY"),
)
VALUES = (
    (52000, 140, 120, 160), (52100, 145, 125, 165),
    (52200, 150, 130, 170), (52300, 155, 135, 175),
    (52400, 160, 140, 180), (52500, 165, 145, 185),
    (52600, 170, 150, 190), (52700, 175, 155, 195),
    (52800, 180, 160, 200), (52900, 185, 165, 205),
)


def main() -> None:
    fixtures = []
    for underlying, canonical in UNDERLYINGS:
        for option_type in ("CE", "PE"):
            for strike, entry, stop, target in VALUES:
                text = (
                    f"{underlying} {strike} {option_type} buy above {entry} "
                    f"stop loss {stop} target {target} quantity 1 lot"
                )
                fixtures.append({
                    "language_mix": "English",
                    "transcript": text,
                    "expected": expected(text, canonical, strike, option_type, entry, stop, target, 1),
                })
    mixed = (
        ("BankNifty fifty two thousand CE buy above ek sau chalis SL ek sau bees target ek sau saath quantity ek", "BANKNIFTY", 52000, "CE", 140, 120, 160, 1),
        ("Nifty fifty two thousand one hundred PE buy above ek sau pachas SL ek sau tees target ek sau sattar quantity do", "NIFTY", 52100, "PE", 150, 130, 170, 2),
        ("FinNifty fifty two thousand two hundred CE buy above ek sau saath SL ek sau chalis target ek sau assi quantity ek", "FINNIFTY", 52200, "CE", 160, 140, 180, 1),
        ("Nifty Bank fifty two thousand three hundred PE buy above ek sau sattar SL ek sau pachas target ek sau nabbe quantity do", "BANKNIFTY", 52300, "PE", 170, 150, 190, 2),
        ("Bank Nifty fifty two thousand four hundred CE buy above ek sau assi SL ek sau saath target do sau quantity ek", "BANKNIFTY", 52400, "CE", 180, 160, 200, 1),
    )
    for text, underlying, strike, option_type, entry, stop, target, lots in mixed:
        fixtures.append({
            "language_mix": "Hinglish",
            "transcript": text,
            "expected": expected(text, underlying, strike, option_type, entry, stop, target, lots),
        })
    output = ROOT / "fixtures" / "signals.jsonl"
    output.parent.mkdir(parents=True, exist_ok=True)
    output.write_text(
        "".join(json.dumps(item, separators=(",", ":")) + "\n" for item in fixtures),
        encoding="utf-8",
    )
    print(f"Wrote {len(fixtures)} expected-output fixtures to {output}")


def expected(text, underlying, strike, option_type, entry, stop, target, lots):
    return {
        "instrument_text": text,
        "underlying": underlying,
        "expiry": None,
        "strike": float(strike),
        "option_type": option_type,
        "side": "BUY",
        "entry": {"type": "TRIGGER", "price": float(entry)},
        "stop_loss": float(stop),
        "targets": [float(target)],
        "quantity_lots": lots,
        "confidence": 0.88,
        "source_span": {
            "start_ts": 0.0, "end_ts": 0.0,
            "transcript_snippet": text,
        },
        "parse_notes": [],
    }


if __name__ == "__main__":
    main()
