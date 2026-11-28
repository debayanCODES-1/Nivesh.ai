import os
from dataclasses import dataclass


@dataclass(frozen=True, slots=True)
class Settings:
    trading_mode: str
    live_trading_ack: bool
    audit_log_path: str
    instrument_master_path: str | None
    deepgram_api_key: str | None
    dhan_client_id: str | None
    dhan_access_token: str | None
    dhan_feed_enabled: bool
    feed_instruments: tuple[tuple[str, str], ...]

    @classmethod
    def from_env(cls) -> "Settings":
        mode = os.getenv("TRADING_MODE", "paper").lower()
        if mode not in {"paper", "live"}:
            raise ValueError("TRADING_MODE must be 'paper' or 'live'.")
        acknowledged = os.getenv("LIVE_TRADING_ACK") == "I_ACKNOWLEDGE_REAL_ORDERS"
        if mode == "live" and not acknowledged:
            raise ValueError("Live mode requires LIVE_TRADING_ACK=I_ACKNOWLEDGE_REAL_ORDERS.")
        if mode == "live":
            raise ValueError("Live mode is not connected to the web execution path in this release.")
        feed_instruments = []
        for pair in filter(None, os.getenv("DHAN_FEED_INSTRUMENTS", "").split(",")):
            try:
                segment, security_id = pair.strip().split(":", 1)
            except ValueError as exc:
                raise ValueError("DHAN_FEED_INSTRUMENTS entries must be SEGMENT:SECURITY_ID.") from exc
            if not segment or not security_id:
                raise ValueError("DHAN_FEED_INSTRUMENTS entries must not be empty.")
            feed_instruments.append((segment.upper(), security_id))
        feed_enabled = os.getenv("DHAN_ENABLE_MARKET_FEED", "false").lower() == "true"
        client_id = os.getenv("DHAN_CLIENT_ID")
        access_token = os.getenv("DHAN_ACCESS_TOKEN")
        if feed_enabled and (not client_id or not access_token or not feed_instruments):
            raise ValueError(
                "Dhan market feed requires DHAN_CLIENT_ID, DHAN_ACCESS_TOKEN, "
                "and DHAN_FEED_INSTRUMENTS."
            )
        return cls(
            trading_mode=mode,
            live_trading_ack=acknowledged,
            audit_log_path=os.getenv("AUDIT_LOG_PATH", "data/audit.jsonl"),
            instrument_master_path=os.getenv("DHAN_INSTRUMENT_MASTER_PATH"),
            deepgram_api_key=os.getenv("DEEPGRAM_API_KEY"),
            dhan_client_id=client_id,
            dhan_access_token=access_token,
            dhan_feed_enabled=feed_enabled,
            feed_instruments=tuple(feed_instruments),
        )
