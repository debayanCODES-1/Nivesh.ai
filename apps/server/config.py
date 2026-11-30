import os
from dataclasses import dataclass
from urllib.parse import urlsplit


def web_allowed_origins_from_env() -> tuple[str, ...]:
    origins = []
    for value in os.getenv("WEB_ALLOWED_ORIGINS", "").split(","):
        candidate = value.strip().rstrip("/")
        if not candidate:
            continue
        parsed = urlsplit(candidate)
        local_hosts = {"localhost", "127.0.0.1", "::1"}
        if (
            not parsed.hostname
            or parsed.username
            or parsed.password
            or parsed.path
            or parsed.query
            or parsed.fragment
            or parsed.scheme not in {"https", "http"}
            or (parsed.scheme != "https" and parsed.hostname not in local_hosts)
        ):
            raise ValueError(
                "WEB_ALLOWED_ORIGINS entries must be exact HTTPS origins "
                "or HTTP localhost origins."
            )
        origins.append(f"{parsed.scheme}://{parsed.netloc}")
    return tuple(dict.fromkeys(origins))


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
    assistant_api_base_url: str | None
    assistant_api_key: str | None
    assistant_model: str | None
    assistant_allow_unauthenticated: bool
    web_allowed_origins: tuple[str, ...]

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
        assistant_base_url = os.getenv("ASSISTANT_API_BASE_URL", "").strip() or None
        assistant_api_key = os.getenv("ASSISTANT_API_KEY", "").strip() or None
        assistant_model = os.getenv("ASSISTANT_MODEL", "").strip() or None
        allow_unauthenticated_assistant = os.getenv(
            "ASSISTANT_ALLOW_UNAUTHENTICATED", "false"
        ).lower()
        if allow_unauthenticated_assistant not in {"true", "false"}:
            raise ValueError("ASSISTANT_ALLOW_UNAUTHENTICATED must be 'true' or 'false'.")
        if bool(assistant_base_url) != bool(assistant_model) or (assistant_api_key and not assistant_base_url):
            raise ValueError(
                "AI assistant requires ASSISTANT_API_BASE_URL and ASSISTANT_MODEL; "
                "ASSISTANT_API_KEY is optional for local providers."
            )
        if assistant_base_url:
            parsed_assistant_url = urlsplit(assistant_base_url)
            local_hosts = {"localhost", "127.0.0.1", "::1"}
            if (
                not parsed_assistant_url.hostname
                or parsed_assistant_url.username
                or parsed_assistant_url.password
                or parsed_assistant_url.query
                or parsed_assistant_url.fragment
                or parsed_assistant_url.scheme not in {"https", "http"}
                or (
                    parsed_assistant_url.scheme != "https"
                    and parsed_assistant_url.hostname not in local_hosts
                )
            ):
                raise ValueError(
                    "ASSISTANT_API_BASE_URL must use HTTPS, or HTTP on localhost, "
                    "and must not contain credentials, query, or fragment."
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
            assistant_api_base_url=assistant_base_url,
            assistant_api_key=assistant_api_key,
            assistant_model=assistant_model,
            assistant_allow_unauthenticated=allow_unauthenticated_assistant == "true",
            web_allowed_origins=web_allowed_origins_from_env(),
        )
