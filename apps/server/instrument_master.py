import csv
from datetime import date
from pathlib import Path

from voice_trades_parser import Instrument, OptionType


def load_dhan_instrument_master(path: str | Path) -> list[Instrument]:
    """Load Dhan's detailed scrip master CSV into an in-memory instrument index."""
    instruments: list[Instrument] = []
    with Path(path).open(newline="", encoding="utf-8-sig") as source:
        reader = csv.DictReader(source)
        required = {
            "EXCH_ID", "SEGMENT", "SECURITY_ID", "UNDERLYING_SYMBOL",
            "INSTRUMENT_TYPE", "LOT_SIZE", "SM_EXPIRY_DATE", "STRIKE_PRICE",
            "OPTION_TYPE", "SM_FREEZE_QTY",
        }
        missing = required - set(reader.fieldnames or [])
        if missing:
            raise ValueError(f"Dhan instrument master is missing columns: {', '.join(sorted(missing))}")
        for line_number, row in enumerate(reader, start=2):
            exchange = row["EXCH_ID"].strip().upper()
            segment = row["SEGMENT"].strip().upper()
            if exchange != "NSE":
                continue
            instrument_segment = "NSE_FNO" if segment in {"D", "FNO"} else (
                "NSE_EQ" if segment in {"E", "EQ"} else None
            )
            if instrument_segment is None:
                continue
            option_code = row["OPTION_TYPE"].strip().upper()
            instrument_code = row["INSTRUMENT_TYPE"].strip().upper()
            if option_code == "CE":
                option_type = OptionType.CE
            elif option_code == "PE":
                option_type = OptionType.PE
            elif instrument_code.startswith("FUT"):
                option_type = OptionType.FUT
            else:
                option_type = OptionType.EQ
            try:
                expiry_value = row["SM_EXPIRY_DATE"].strip()
                expiry = date.fromisoformat(expiry_value[:10]) if expiry_value not in {"", "NA"} else None
                strike_value = float(row["STRIKE_PRICE"])
                strike = strike_value if strike_value > 0 else None
                instruments.append(Instrument(
                    underlying=row["UNDERLYING_SYMBOL"].strip().upper(),
                    expiry=expiry,
                    strike=strike,
                    option_type=option_type,
                    security_id=row["SECURITY_ID"].strip(),
                    lot_size=int(float(row["LOT_SIZE"])),
                    freeze_quantity=int(float(row["SM_FREEZE_QTY"])),
                    exchange_segment=instrument_segment,
                ))
            except (TypeError, ValueError) as exc:
                raise ValueError(f"Invalid Dhan instrument master row {line_number}.") from exc
    if not instruments:
        raise ValueError("Dhan instrument master contains no supported NSE instruments.")
    return instruments
