import httpx
import pytest

from voice_trades_broker import BrokerError, DhanAdapter, OrderRequest
from voice_trades_parser import EntryType, Side


@pytest.mark.asyncio
async def test_dhan_order_requires_live_opt_in_and_confirmation():
    adapter = DhanAdapter("client", "token")
    request = OrderRequest(
        security_id="123",
        side=Side.BUY,
        quantity=25,
        entry_type=EntryType.LIMIT,
        limit_price=100,
        exchange_segment="NSE_FNO",
        product_type="INTRADAY",
    )
    with pytest.raises(BrokerError, match="disabled"):
        await adapter.place_order(request, idempotency_key="key", confirmation_event_id="event")
    await adapter.close()


@pytest.mark.asyncio
async def test_dhan_uses_correlation_lookup_and_idempotency_before_submission():
    requests = []

    async def responder(request):
        requests.append(request)
        if request.method == "GET":
            return httpx.Response(404, json={"errorMessage": "not found"})
        return httpx.Response(200, json={"orderId": "order-1", "orderStatus": "TRANSIT"})

    client = httpx.AsyncClient(
        base_url="https://api.dhan.co/v2",
        transport=httpx.MockTransport(responder),
    )
    adapter = DhanAdapter("client", "token", live_enabled=True, client=client)
    request = OrderRequest(
        security_id="123",
        side=Side.BUY,
        quantity=25,
        entry_type=EntryType.LIMIT,
        limit_price=100,
        exchange_segment="NSE_FNO",
        product_type="INTRADAY",
    )
    first = await adapter.place_order(request, idempotency_key="key", confirmation_event_id="event")
    second = await adapter.place_order(request, idempotency_key="key", confirmation_event_id="event")

    assert first.order_id == "order-1"
    assert second.order_id == first.order_id
    assert [item.method for item in requests] == ["GET", "POST"]
    assert requests[1].url.path == "/v2/orders"
    assert requests[1].read()
    await client.aclose()


@pytest.mark.asyncio
async def test_dhan_trigger_order_requires_separate_trigger_value():
    adapter = DhanAdapter(
        "client",
        "token",
        live_enabled=True,
        client=httpx.AsyncClient(
            base_url="https://api.dhan.co/v2",
            transport=httpx.MockTransport(lambda request: httpx.Response(404)),
        ),
    )
    request = OrderRequest(
        security_id="123",
        side=Side.BUY,
        quantity=25,
        entry_type=EntryType.TRIGGER,
        limit_price=100,
        exchange_segment="NSE_FNO",
        product_type="INTRADAY",
    )
    with pytest.raises(BrokerError, match="trigger-price"):
        await adapter.place_order(request, idempotency_key="key", confirmation_event_id="event")
    await adapter._client.aclose()


@pytest.mark.asyncio
async def test_dhan_timeout_reconciles_then_blocks_duplicate_submission():
    requests = []

    async def responder(request):
        requests.append(request)
        if request.method == "POST":
            raise httpx.ReadTimeout("response timed out", request=request)
        return httpx.Response(404, json={"errorMessage": "not found"})

    client = httpx.AsyncClient(
        base_url="https://api.dhan.co/v2",
        transport=httpx.MockTransport(responder),
    )
    adapter = DhanAdapter("client", "token", live_enabled=True, client=client)
    order = OrderRequest(
        security_id="123",
        side=Side.BUY,
        quantity=25,
        entry_type=EntryType.LIMIT,
        limit_price=100,
        exchange_segment="NSE_FNO",
        product_type="INTRADAY",
    )

    with pytest.raises(BrokerError, match="not found"):
        await adapter.place_order(
            order, idempotency_key="uncertain", confirmation_event_id="event"
        )
    with pytest.raises(BrokerError, match="uncertain"):
        await adapter.place_order(
            order, idempotency_key="uncertain", confirmation_event_id="event"
        )

    assert [request.method for request in requests] == ["GET", "POST", "GET"]
    await client.aclose()
