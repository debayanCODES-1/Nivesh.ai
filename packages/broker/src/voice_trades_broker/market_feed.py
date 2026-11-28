import asyncio
import json
import struct
import time
from collections.abc import AsyncIterator, Iterable
from dataclasses import dataclass
from urllib.parse import urlencode

from websockets.asyncio.client import connect


_SEGMENT_NAMES = {
    0: "IDX_I",
    1: "NSE_EQ",
    2: "NSE_FNO",
    3: "NSE_CURRENCY",
    4: "BSE_EQ",
    5: "MCX_COMM",
    7: "BSE_CURRENCY",
    8: "BSE_FNO",
}


@dataclass(frozen=True, slots=True)
class MarketTick:
    exchange_segment: str
    security_id: str
    ltp: float
    received_monotonic: float


class LtpCache:
    def __init__(self) -> None:
        self._prices: dict[str, MarketTick] = {}

    def update(self, tick: MarketTick) -> None:
        if tick.ltp <= 0:
            return
        self._prices[tick.security_id] = tick

    def get(self, security_id: str, *, max_age_seconds: float = 3) -> float | None:
        tick = self.get_tick(security_id, max_age_seconds=max_age_seconds)
        return tick.ltp if tick else None

    def get_tick(
        self, security_id: str, *, max_age_seconds: float = 3
    ) -> MarketTick | None:
        tick = self._prices.get(security_id)
        if tick is None or time.monotonic() - tick.received_monotonic > max_age_seconds:
            return None
        return tick


class DhanMarketFeed:
    """Dhan v2 ticker feed; packet schema follows the official DhanHQ Python client."""

    def __init__(self, client_id: str, access_token: str, ltp_cache: LtpCache) -> None:
        if not client_id or not access_token:
            raise ValueError("Dhan client ID and access token are required.")
        self._client_id = client_id
        self._access_token = access_token
        self.ltp_cache = ltp_cache

    @staticmethod
    def _ticker_packet(data: bytes) -> MarketTick | None:
        if len(data) < 16 or data[0] != 2:
            return None
        _, _, segment_code, security_id, ltp, _ = struct.unpack("<BHBIfI", data[:16])
        segment = _SEGMENT_NAMES.get(segment_code)
        if segment is None:
            return None
        return MarketTick(
            exchange_segment=segment,
            security_id=str(security_id),
            ltp=float(ltp),
            received_monotonic=time.monotonic(),
        )

    async def stream(
        self, instruments: Iterable[tuple[str, str]]
    ) -> AsyncIterator[MarketTick]:
        clean = sorted(set(instruments))
        if not clean:
            raise ValueError("At least one Dhan instrument must be subscribed.")
        params = urlencode({
            "version": "2",
            "token": self._access_token,
            "clientId": self._client_id,
            "authType": "2",
        })
        uri = f"wss://api-feed.dhan.co/?{params}"
        attempt = 0
        while True:
            try:
                async with connect(uri, ping_interval=20, ping_timeout=20, max_size=2**20) as socket:
                    for offset in range(0, len(clean), 100):
                        batch = clean[offset:offset + 100]
                        await socket.send(json.dumps({
                            "RequestCode": 15,
                            "InstrumentCount": len(batch),
                            "InstrumentList": [
                                {"ExchangeSegment": segment, "SecurityId": security_id}
                                for segment, security_id in batch
                            ],
                        }))
                    attempt = 0
                    async for packet in socket:
                        if not isinstance(packet, bytes):
                            continue
                        tick = self._ticker_packet(packet)
                        if tick is not None:
                            self.ltp_cache.update(tick)
                            yield tick
                await asyncio.sleep(min(2 ** attempt, 16))
                attempt += 1
            except asyncio.CancelledError:
                raise
            except Exception as exc:
                if attempt >= 5:
                    raise RuntimeError(
                        f"Dhan market feed disconnected ({type(exc).__name__})."
                    ) from exc
                await asyncio.sleep(min(2 ** attempt, 16))
                attempt += 1
