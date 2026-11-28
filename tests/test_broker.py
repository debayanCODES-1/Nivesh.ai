import pytest

from voice_trades_broker import BrokerError, OrderRequest, PaperBroker
from voice_trades_parser import EntryType, Side


@pytest.mark.asyncio
async def test_paper_broker_requires_confirmation_and_ltp():
    broker = PaperBroker({"security-1": 125})
    request = OrderRequest(
        security_id="security-1",
        side=Side.BUY,
        quantity=25,
        entry_type=EntryType.LIMIT,
        limit_price=120,
    )
    with pytest.raises(BrokerError, match="confirmation"):
        await broker.place_order(request, idempotency_key="key", confirmation_event_id="")
    pending = await broker.place_order(
        request, idempotency_key="key", confirmation_event_id="confirmed-1"
    )
    assert pending.status.value == "PENDING"
    broker.update_ltp("security-1", 115)
    replay = await broker.place_order(
        request, idempotency_key="key", confirmation_event_id="confirmed-2"
    )
    assert pending.order_id == replay.order_id
    assert replay.status.value == "FILLED"
    assert replay.average_price == 115


@pytest.mark.asyncio
async def test_paper_broker_fails_without_ltp():
    broker = PaperBroker()
    request = OrderRequest(
        security_id="security-1",
        side=Side.BUY,
        quantity=25,
        entry_type=EntryType.MARKET,
    )
    with pytest.raises(BrokerError, match="LTP"):
        await broker.place_order(
            request, idempotency_key="key", confirmation_event_id="confirmed"
        )
