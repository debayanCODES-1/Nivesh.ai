import pytest

from apps.server.instrument_master import load_dhan_instrument_master


def test_loads_dhan_index_option_contract(tmp_path):
    path = tmp_path / "master.csv"
    path.write_text(
        "EXCH_ID,SEGMENT,SECURITY_ID,UNDERLYING_SYMBOL,INSTRUMENT_TYPE,LOT_SIZE,"
        "SM_EXPIRY_DATE,STRIKE_PRICE,OPTION_TYPE,SM_FREEZE_QTY\n"
        "NSE,D,123,NIFTY,OPTIDX,25,2026-12-31,23000,CE,1800\n",
        encoding="utf-8",
    )
    instruments = load_dhan_instrument_master(path)
    assert len(instruments) == 1
    assert instruments[0].security_id == "123"
    assert instruments[0].exchange_segment == "NSE_FNO"
    assert instruments[0].strike == 23000


def test_rejects_unrecognized_master_schema(tmp_path):
    path = tmp_path / "master.csv"
    path.write_text("SYMBOL,SECURITY_ID\nNIFTY,123\n", encoding="utf-8")
    with pytest.raises(ValueError, match="missing columns"):
        load_dhan_instrument_master(path)
