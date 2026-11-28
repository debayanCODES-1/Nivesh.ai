import struct
import time

from voice_trades_broker import DhanMarketFeed, LtpCache


def test_dhan_ticker_packet_updates_fresh_ltp_cache():
    cache = LtpCache()
    packet = struct.pack("<BHBIfI", 2, 16, 2, 12345, 98.75, 1_800_000_000)
    tick = DhanMarketFeed._ticker_packet(packet)
    assert tick is not None
    cache.update(tick)
    assert tick.exchange_segment == "NSE_FNO"
    assert cache.get("12345") == 98.75


def test_ltp_cache_rejects_stale_tick():
    cache = LtpCache()
    packet = struct.pack("<BHBIfI", 2, 16, 2, 12345, 98.75, 1_800_000_000)
    tick = DhanMarketFeed._ticker_packet(packet)
    assert tick is not None
    cache.update(tick.__class__(
        exchange_segment=tick.exchange_segment,
        security_id=tick.security_id,
        ltp=tick.ltp,
        received_monotonic=time.monotonic() - 10,
    ))
    assert cache.get("12345", max_age_seconds=1) is None
