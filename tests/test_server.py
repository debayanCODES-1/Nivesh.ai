import asyncio
from datetime import date
import time

import pytest
from fastapi.testclient import TestClient

from apps.server.config import web_allowed_origins_from_env
from apps.server.main import app, broadcast
from apps.server.pipeline import SignalPipeline
from voice_trades_broker import MarketTick
from voice_trades_parser import Instrument, OptionType, ValidationConfig


def test_web_cors_origins_require_explicit_secure_origins(monkeypatch):
    monkeypatch.setenv(
        "WEB_ALLOWED_ORIGINS",
        "https://nivesh.example, http://localhost:5173/",
    )
    assert web_allowed_origins_from_env() == (
        "https://nivesh.example",
        "http://localhost:5173",
    )

    monkeypatch.setenv("WEB_ALLOWED_ORIGINS", "*")
    with pytest.raises(ValueError, match="exact HTTPS origins"):
        web_allowed_origins_from_env()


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


def test_demo_stock_orders_require_valid_quantity_and_update_simulated_portfolio():
    with TestClient(app) as client:
        initial_funds = client.get("/api/terminal/portfolio").json()["available_funds"]
        invalid_symbol = client.post(
            "/api/terminal/demo-orders",
            json={"symbol": "UNKNOWN", "side": "BUY", "quantity": 1, "confirm": True},
        )
        assert invalid_symbol.status_code == 422

        unconfirmed = client.post(
            "/api/terminal/demo-orders",
            json={"symbol": "TCS", "side": "BUY", "quantity": 1, "confirm": False},
        )
        assert unconfirmed.status_code == 422

        bought = client.post(
            "/api/terminal/demo-orders",
            json={"symbol": "TCS", "side": "BUY", "quantity": 2, "confirm": True},
        )
        assert bought.status_code == 201
        assert bought.json()["status"] == "FILLED"
        assert "no broker order was sent" in bought.json()["message"]
        portfolio = client.get("/api/terminal/portfolio").json()
        tcs = next(item for item in portfolio["holdings"] if item["symbol"] == "TCS")
        assert tcs["quantity"] == 2
        assert portfolio["available_funds"] == initial_funds - 2 * tcs["last"]
        assert client.get("/api/terminal/overview").json()["orders"][0]["symbol"] == "TCS"

        sold = client.post(
            "/api/terminal/demo-orders",
            json={"symbol": "TCS", "side": "SELL", "quantity": 1, "confirm": True},
        )
        assert sold.status_code == 201
        assert next(
            item for item in client.get("/api/terminal/portfolio").json()["holdings"]
            if item["symbol"] == "TCS"
        )["quantity"] == 1
        oversold = client.post(
            "/api/terminal/demo-orders",
            json={"symbol": "TCS", "side": "SELL", "quantity": 2, "confirm": True},
        )
        assert oversold.status_code == 422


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


def test_instrument_detail_is_labeled_synthetic_and_unknown_symbols_fail():
    with TestClient(app) as client:
        detail = client.get("/api/terminal/instruments/RELIANCE")
        missing = client.get("/api/terminal/instruments/NOTREAL")
    assert detail.status_code == 200
    assert detail.json()["symbol"] == "RELIANCE"
    assert detail.json()["source"] == "DEMO"
    assert detail.json()["simulated"] is True
    assert missing.status_code == 404


def test_option_chain_fixture_is_marked_synthetic_and_rejects_unknown_underlyings():
    with TestClient(app) as client:
        chain = client.get("/api/terminal/derivatives", params={"underlying": "NIFTY"})
        missing = client.get("/api/terminal/derivatives", params={"underlying": "UNKNOWN"})
    assert chain.status_code == 200
    assert chain.json()["source"] == "DEMO"
    assert chain.json()["simulated"] is True
    assert len(chain.json()["rows"]) == 5
    assert missing.status_code == 404


def test_journal_api_saves_nonpersistent_notes_and_validates_content():
    with TestClient(app) as client:
        created = client.post(
            "/api/terminal/journal",
            json={"title": "Session review", "note": "Review my process.", "tags": ["review"]},
        )
        entries = client.get("/api/terminal/journal")
        blank = client.post(
            "/api/terminal/journal",
            json={"title": "  ", "note": "  "},
        )
    assert created.status_code == 201
    assert created.json()["persistent"] is False
    assert entries.json()["entries"][0]["id"] == created.json()["entry"]["id"]
    assert blank.status_code == 422


def test_report_summary_is_explicitly_synthetic():
    with TestClient(app) as client:
        response = client.get("/api/terminal/reports/summary")
    assert response.status_code == 200
    assert response.json()["source"] == "DEMO"
    assert response.json()["simulated"] is True
    assert response.json()["holdings"]


def test_assistant_endpoint_is_unavailable_without_provider(monkeypatch):
    for name in (
        "ASSISTANT_API_BASE_URL",
        "ASSISTANT_API_KEY",
        "ASSISTANT_MODEL",
        "ASSISTANT_ALLOW_UNAUTHENTICATED",
    ):
        monkeypatch.delenv(name, raising=False)
    with TestClient(app) as client:
        health = client.get("/api/terminal/health")
        response = client.post("/api/assistant/chat", json={"message": "How do I use charts?"})
        assert health.json()["assistant_enabled"] is False
        assert response.status_code == 503
        assert response.json()["detail"] == "AI assistant is unavailable until a provider is configured."


def test_assistant_provider_stays_disabled_without_auth_opt_in(monkeypatch):
    monkeypatch.setenv("ASSISTANT_API_BASE_URL", "https://assistant.example/v1")
    monkeypatch.setenv("ASSISTANT_MODEL", "help-model")
    monkeypatch.delenv("ASSISTANT_ALLOW_UNAUTHENTICATED", raising=False)
    with TestClient(app) as client:
        health = client.get("/api/terminal/health")
        response = client.post("/api/assistant/chat", json={"message": "Help me use charts."})
    assert health.json()["assistant_enabled"] is False
    assert health.json()["assistant_status"] == "auth_required"
    assert response.status_code == 503
    assert response.json()["detail"] == "AI assistant is disabled until authenticated sessions are available."


def test_assistant_sends_only_user_message_to_configured_provider(monkeypatch):
    monkeypatch.setenv("ASSISTANT_API_BASE_URL", "https://assistant.example/v1")
    monkeypatch.setenv("ASSISTANT_API_KEY", "test-provider-key")
    monkeypatch.setenv("ASSISTANT_MODEL", "help-model")
    monkeypatch.setenv("ASSISTANT_ALLOW_UNAUTHENTICATED", "true")
    calls = []

    class FakeResponse:
        def raise_for_status(self):
            return None

        @staticmethod
        def json():
            return {"choices": [{"message": {"content": "Open the Voice Console page."}}]}

    class FakeClient:
        def __init__(self, *, timeout):
            assert timeout == 12.0

        async def __aenter__(self):
            return self

        async def __aexit__(self, *_):
            return None

        async def post(self, url, *, headers, json):
            calls.append((url, headers, json))
            return FakeResponse()

    monkeypatch.setattr("apps.server.main.httpx.AsyncClient", FakeClient)
    with TestClient(app) as client:
        health = client.get("/api/terminal/health")
        response = client.post(
            "/api/assistant/chat",
            json={"message": "How do I use voice trading?"},
        )
    assert health.json()["assistant_enabled"] is True
    assert response.status_code == 200
    assert response.json() == {
        "answer": "Open the Voice Console page.",
        "scope": "product_help",
    }
    assert calls[0][0] == "https://assistant.example/v1/chat/completions"
    assert calls[0][1]["Authorization"] == "Bearer test-provider-key"
    assert calls[0][2]["messages"][-1] == {
        "role": "user",
        "content": "How do I use voice trading?",
    }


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
