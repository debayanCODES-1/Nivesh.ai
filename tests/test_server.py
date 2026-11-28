import asyncio
from datetime import date
import time

from fastapi.testclient import TestClient

from apps.server.main import app, broadcast
from apps.server.pipeline import SignalPipeline
from voice_trades_broker import MarketTick
from voice_trades_parser import Instrument, OptionType, ValidationConfig


def test_transcript_endpoint_returns_signal_card_and_dedupes(tmp_path, monkeypatch):
    monkeypatch.setenv("AUDIT_LOG_PATH", str(tmp_path / "events.jsonl"))
    app.state.pipeline = None
    with TestClient(app) as client:
        response = client.post(
            "/api/transcripts",
            json={
                "text": "Nifty 23000 CE buy above 100 SL 90 target 120 quantity 1",
                "is_final": False,
            },
        )
        assert response.status_code == 200
        card = response.json()["card"]
        assert card["signal"]["underlying"] == "NIFTY"
        assert not card["validation"]["accepted"]
        duplicate = client.post(
            "/api/transcripts",
            json={
                "text": "Nifty 23000 CE buy above 100 SL 90 target 120 quantity 1",
                "is_final": True,
            },
        )
        assert duplicate.json()["card"]["card_id"] == card["card_id"]
        assert duplicate.json()["card"]["is_final"]


def test_youtube_ingest_rejects_non_youtube_and_requires_asr_key(monkeypatch):
    with TestClient(app) as client:
        bad_url = client.post("/api/streams/youtube", json={"url": "https://example.com/audio"})
        assert bad_url.status_code == 422
        monkeypatch.delenv("DEEPGRAM_API_KEY", raising=False)
        no_key = client.post(
            "/api/streams/youtube",
            json={"url": "https://www.youtube.com/watch?v=example"},
        )
        assert no_key.status_code == 503


def test_confirmation_revalidates_edited_values_in_paper_mode(tmp_path, monkeypatch):
    monkeypatch.setenv("AUDIT_LOG_PATH", str(tmp_path / "events.jsonl"))
    with TestClient(app) as client:
        app.state.pipeline = SignalPipeline(
            instruments=[
                Instrument(
                    underlying="NIFTY",
                    expiry=date(2026, 12, 31),
                    strike=23000,
                    option_type=OptionType.CE,
                    security_id="test-security",
                    lot_size=25,
                    freeze_quantity=1800,
                )
            ],
            config=ValidationConfig(require_market_open=False),
            ltp_resolver=lambda instrument: app.state.ltp_cache.get(instrument.security_id),
        )
        app.state.ltp_cache.update(MarketTick(
            exchange_segment="NSE_FNO",
            security_id="test-security",
            ltp=100,
            received_monotonic=time.monotonic(),
        ))
        card_response = client.post(
            "/api/transcripts",
            json={
                "text": "Nifty 23000 CE buy above 100 SL 90 target 120 quantity 1",
            },
        )
        card = card_response.json()["card"]
        confirmed = client.post(
            f"/api/signals/{card['card_id']}/confirm",
            json={
                "confirm": True,
                "user_id": "test-user",
                "edits": {"entry.price": 101, "stop_loss": 91},
            },
        )
        assert confirmed.status_code == 200
        assert confirmed.json()["status"] == "paper_order_placed"


def test_confirmation_requires_explicit_true_and_validation(tmp_path, monkeypatch):
    monkeypatch.setenv("AUDIT_LOG_PATH", str(tmp_path / "events.jsonl"))
    with TestClient(app) as client:
        response = client.post(
            "/api/transcripts",
            json={"text": "Nifty 23000 CE buy above 100 SL 90 target 120 quantity 1"},
        )
        card_id = response.json()["card"]["card_id"]
        not_confirmed = client.post(
            f"/api/signals/{card_id}/confirm",
            json={"confirm": False, "user_id": "test-user"},
        )
        assert not_confirmed.json() == {"status": "rejected"}
        blocked = client.post(
            f"/api/signals/{card_id}/confirm",
            json={"confirm": True, "user_id": "test-user"},
        )
        assert blocked.status_code == 409


def test_websocket_fanout_reaches_50_concurrent_subscriber_queues():
    queues = [asyncio.Queue(maxsize=100) for _ in range(50)]
    previous = getattr(app.state, "queues", None)
    app.state.queues = {queue: object() for queue in queues}
    payload = {"type": "transcript", "text": "test", "matched": False}
    try:
        asyncio.run(broadcast(payload))
        assert [queue.get_nowait() for queue in queues] == [payload] * 50
    finally:
        app.state.queues = previous or {}


def test_terminal_api_uses_explicit_demo_fallback_and_updates_watchlist():
    with TestClient(app) as client:
        overview = client.get("/api/terminal/overview")
        assert overview.status_code == 200
        assert overview.json()["market"]["source"] == "DEMO"
        assert overview.json()["market"]["simulated"] is True
        assert overview.json()["portfolio"]["source"] == "DEMO"

        added = client.post("/api/terminal/watchlist", json={"symbol": "SBIN"})
        assert added.status_code == 201
        assert "SBIN" in {item["symbol"] for item in added.json()}

        rejected = client.post("/api/terminal/watchlist", json={"symbol": "NOTREAL"})
        assert rejected.status_code == 422

        removed = client.delete("/api/terminal/watchlist/SBIN")
        assert "SBIN" not in {item["symbol"] for item in removed.json()}


def test_terminal_settings_enforce_consistent_risk_limits():
    with TestClient(app) as client:
        null_update = client.patch(
            "/api/terminal/settings",
            json={"max_loss_per_trade": None},
        )
        assert null_update.status_code == 422

        invalid = client.patch(
            "/api/terminal/settings",
            json={"max_loss_per_trade": 20_000},
        )
        assert invalid.status_code == 422

        updated = client.patch(
            "/api/terminal/settings",
            json={"max_loss_per_trade": 2_500, "max_loss_per_day": 5_000},
        )
        assert updated.status_code == 200
        assert updated.json()["max_loss_per_trade"] == 2_500
        assert updated.json()["max_loss_per_day"] == 5_000


def test_terminal_search_and_quote_endpoints_fail_closed_without_feed():
    with TestClient(app) as client:
        search = client.get("/api/terminal/instruments", params={"q": "INF"})
        assert search.status_code == 200
        assert search.json()["source"] == "DEMO"
        assert search.json()["instruments"][0]["symbol"] == "INFY"

        quote = client.get("/api/terminal/quotes/unknown-security")
        assert quote.status_code == 503


def test_terminal_exposes_synthetic_candles_and_fresh_configured_quotes():
    with TestClient(app) as client:
        candles = client.get(
            "/api/terminal/candles",
            params={"symbol": "NIFTY 50", "limit": 12},
        )
        assert candles.status_code == 200
        assert candles.json()["source"] == "DEMO"
        assert candles.json()["simulated"] is True
        assert len(candles.json()["candles"]) == 12

        app.state.ltp_cache.update(MarketTick(
            exchange_segment="NSE_FNO",
            security_id="security-1",
            ltp=101.5,
            received_monotonic=time.monotonic(),
        ))
        quote = client.get("/api/terminal/quotes/security-1")
        assert quote.status_code == 200
        assert quote.json()["source"] == "DHAN_MARKET_FEED"
        assert quote.json()["ltp"] == 101.5


def test_terminal_refuses_invalid_combined_risk_limit_update():
    with TestClient(app) as client:
        response = client.patch(
            "/api/terminal/settings",
            json={"max_loss_per_trade": 20_000, "max_loss_per_day": 10_000},
        )
        assert response.status_code == 422


def test_websocket_accepts_topic_subscriptions():
    with TestClient(app) as client:
        with client.websocket_connect("/ws") as websocket:
            websocket.send_json({"type": "subscribe", "topics": ["market"]})
            assert websocket.receive_json() == {"type": "subscribed", "topics": ["market"]}
