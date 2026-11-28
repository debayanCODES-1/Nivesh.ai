import hashlib
import asyncio
from datetime import datetime, timezone
from typing import Any

import httpx

from voice_trades_parser import EntryType

from .base import BrokerError, OrderRequest, OrderResult, OrderStatus


class DhanAdapter:
    """Async DhanHQ v2 adapter; live trading is disabled unless explicitly opted in."""

    BASE_URL = "https://api.dhan.co/v2"

    def __init__(
        self,
        client_id: str,
        access_token: str,
        *,
        live_enabled: bool = False,
        client: httpx.AsyncClient | None = None,
    ) -> None:
        if not client_id or not access_token:
            raise ValueError("Dhan client ID and access token are required.")
        self.client_id = client_id
        self.live_enabled = live_enabled
        self._orders: dict[str, OrderResult] = {}
        self._uncertain_orders: set[str] = set()
        self._super_orders: dict[str, Any] = {}
        self._uncertain_super_orders: set[str] = set()
        self._order_lock = asyncio.Lock()
        self._owns_client = client is None
        self._client = client or httpx.AsyncClient(
            base_url=self.BASE_URL,
            http2=True,
            timeout=httpx.Timeout(2.0, connect=1.0),
            headers={
                "access-token": access_token,
                "client-id": client_id,
                "Content-Type": "application/json",
                "Accept": "application/json",
            },
        )

    async def close(self) -> None:
        if self._owns_client:
            await self._client.aclose()

    def _require_live(self) -> None:
        if not self.live_enabled:
            raise BrokerError("Live Dhan trading is disabled. Enable it only after the acknowledgement flow.")

    @staticmethod
    def _correlation_id(idempotency_key: str) -> str:
        return hashlib.sha256(idempotency_key.encode()).hexdigest()[:30]

    async def _request(self, method: str, path: str, *, json: dict | None = None) -> Any:
        try:
            response = await self._client.request(method, path, json=json)
        except httpx.TimeoutException as exc:
            raise BrokerError("Dhan request timed out; order status must be reconciled before retry.") from exc
        except httpx.HTTPError as exc:
            raise BrokerError(f"Dhan request failed ({type(exc).__name__}).") from exc
        if not response.is_success:
            if response.status_code == 404:
                raise _DhanNotFound("Dhan resource was not found.")
            raise BrokerError(f"Dhan returned HTTP {response.status_code}.")
        try:
            return response.json()
        except ValueError as exc:
            raise BrokerError("Dhan returned an invalid JSON response.") from exc

    async def place_order(
        self,
        request: OrderRequest,
        *,
        idempotency_key: str,
        confirmation_event_id: str,
    ) -> OrderResult:
        self._require_live()
        if not confirmation_event_id.strip():
            raise BrokerError("An explicit confirmation event is required.")
        if not idempotency_key.strip():
            raise BrokerError("An idempotency key is required.")
        if not request.exchange_segment or not request.product_type:
            raise BrokerError("Exchange segment and product type must be explicitly resolved.")
        if request.entry_type == EntryType.TRIGGER:
            raise BrokerError("Trigger orders require a distinct trigger-price field; live mapping is disabled.")
        if request.entry_type == EntryType.LIMIT and request.limit_price is None:
            raise BrokerError("Limit orders require a price.")

        correlation_id = self._correlation_id(idempotency_key)
        async with self._order_lock:
            if idempotency_key in self._uncertain_orders:
                raise BrokerError("Order outcome is uncertain; reconcile with Dhan before retrying.")
            if idempotency_key in self._orders:
                return self._orders[idempotency_key]
            try:
                response = await self._request("GET", f"/orders/external/{correlation_id}")
            except _DhanNotFound:
                response = None
            if response is None:
                payload = {
                    "dhanClientId": self.client_id,
                    "transactionType": request.side.value,
                    "exchangeSegment": request.exchange_segment,
                    "productType": request.product_type,
                    "orderType": request.entry_type.value,
                    "validity": "DAY",
                    "securityId": request.security_id,
                    "quantity": request.quantity,
                    "disclosedQuantity": 0,
                    "price": request.limit_price or 0,
                    "afterMarketOrder": False,
                    "triggerPrice": 0,
                    "correlationId": correlation_id,
                }
                try:
                    response = await self._request("POST", "/orders", json=payload)
                except BrokerError as exc:
                    if "timed out" not in str(exc):
                        raise
                    # A timed-out POST is reconciled, never submitted a second time.
                    self._uncertain_orders.add(idempotency_key)
                    response = await self._request("GET", f"/orders/external/{correlation_id}")
            result = self._order_result(response, idempotency_key)
            self._orders[idempotency_key] = result
            self._uncertain_orders.discard(idempotency_key)
            return result

    @staticmethod
    def _order_result(response: Any, idempotency_key: str) -> OrderResult:
        data = response.get("data", response) if isinstance(response, dict) else None
        if not isinstance(data, dict):
            raise BrokerError("Dhan order response did not contain order details.")
        order_id = data.get("orderId")
        if not order_id:
            raise BrokerError("Dhan response did not include an order ID; reconcile before retry.")
        status_text = str(data.get("orderStatus", "TRANSIT")).upper()
        status = OrderStatus.REJECTED if status_text == "REJECTED" else OrderStatus.ACCEPTED
        return OrderResult(
            order_id=str(order_id),
            idempotency_key=idempotency_key,
            status=status,
            filled_quantity=0,
            average_price=None,
            created_at=datetime.now(timezone.utc),
            message=f"Dhan order acknowledged with status {status_text}.",
        )

    async def get_order_book(self) -> Any:
        return await self._request("GET", "/orders")

    async def get_order(self, order_id: str) -> Any:
        return await self._request("GET", f"/orders/{order_id}")

    async def modify_order(
        self,
        order_id: str,
        *,
        order_type: str,
        quantity: int,
        price: float,
        trigger_price: float,
        confirmation_event_id: str,
    ) -> Any:
        self._require_live()
        if not confirmation_event_id.strip():
            raise BrokerError("An explicit confirmation event is required.")
        payload = {
            "dhanClientId": self.client_id,
            "orderId": order_id,
            "orderType": order_type,
            "legName": "ENTRY_LEG",
            "quantity": quantity,
            "price": price,
            "triggerPrice": trigger_price,
            "disclosedQuantity": 0,
            "validity": "DAY",
        }
        return await self._request("PUT", f"/orders/{order_id}", json=payload)

    async def cancel_order(self, order_id: str, *, confirmation_event_id: str) -> Any:
        self._require_live()
        if not confirmation_event_id.strip():
            raise BrokerError("An explicit confirmation event is required.")
        return await self._request("DELETE", f"/orders/{order_id}")

    async def get_funds(self) -> Any:
        return await self._request("GET", "/fundlimit")

    async def get_positions(self) -> Any:
        return await self._request("GET", "/positions")

    async def get_ltp(self, securities: dict[str, list[str]]) -> Any:
        return await self._request("POST", "/marketfeed/ltp", json=securities)

    async def place_super_order(
        self,
        request: OrderRequest,
        *,
        target_price: float,
        stop_loss_price: float,
        confirmation_event_id: str,
        idempotency_key: str,
    ) -> Any:
        self._require_live()
        if not confirmation_event_id.strip() or not idempotency_key.strip():
            raise BrokerError("A confirmation event and idempotency key are required.")
        if not request.exchange_segment or not request.product_type or not request.limit_price:
            raise BrokerError("A complete entry order is required for a Super Order.")
        if request.entry_type == EntryType.TRIGGER:
            raise BrokerError("Trigger orders are not enabled for live Super Orders.")
        if request.side.value == "BUY" and not (stop_loss_price < request.limit_price < target_price):
            raise BrokerError("Super Order stop/target are on the wrong side of a BUY entry.")
        if request.side.value == "SELL" and not (target_price < request.limit_price < stop_loss_price):
            raise BrokerError("Super Order stop/target are on the wrong side of a SELL entry.")
        async with self._order_lock:
            if idempotency_key in self._uncertain_super_orders:
                raise BrokerError("Super Order outcome is uncertain; reconcile with Dhan before retrying.")
            if idempotency_key in self._super_orders:
                return self._super_orders[idempotency_key]
            payload = {
                "dhanClientId": self.client_id,
                "transactionType": request.side.value,
                "exchangeSegment": request.exchange_segment,
                "productType": request.product_type,
                "orderType": request.entry_type.value,
                "securityId": request.security_id,
                "quantity": request.quantity,
                "price": request.limit_price,
                "targetPrice": target_price,
                "stopLossPrice": stop_loss_price,
                "trailingJump": 0,
                "correlationId": self._correlation_id(idempotency_key),
            }
            try:
                result = await self._request("POST", "/super/orders", json=payload)
            except BrokerError as exc:
                if "timed out" in str(exc):
                    self._uncertain_super_orders.add(idempotency_key)
                raise
            self._super_orders[idempotency_key] = result
            return result

    async def get_super_order_book(self) -> Any:
        return await self._request("GET", "/super/orders")

    async def modify_super_order(
        self,
        order_id: str,
        *,
        leg_name: str,
        order_type: str | None = None,
        quantity: int | None = None,
        price: float | None = None,
        target_price: float | None = None,
        stop_loss_price: float | None = None,
        trailing_jump: float = 0,
        confirmation_event_id: str,
    ) -> Any:
        self._require_live()
        if not confirmation_event_id.strip():
            raise BrokerError("An explicit confirmation event is required.")
        if leg_name not in {"ENTRY_LEG", "TARGET_LEG", "STOP_LOSS_LEG"}:
            raise BrokerError("Invalid Super Order leg name.")
        payload: dict[str, Any] = {
            "dhanClientId": self.client_id,
            "orderId": order_id,
            "legName": leg_name,
        }
        if leg_name == "ENTRY_LEG":
            if (
                order_type is None or quantity is None or quantity <= 0
                or price is None or price <= 0 or target_price is None
                or target_price <= 0 or stop_loss_price is None
                or stop_loss_price <= 0 or trailing_jump < 0
            ):
                raise BrokerError(
                    "Entry leg changes require positive order, target, and stop values."
                )
            payload.update({
                "orderType": order_type,
                "quantity": quantity,
                "price": price,
                "targetPrice": target_price,
                "stopLossPrice": stop_loss_price,
                "trailingJump": trailing_jump,
            })
        elif leg_name == "TARGET_LEG":
            if target_price is None or target_price <= 0:
                raise BrokerError("Target leg changes require a positive target price.")
            payload["targetPrice"] = target_price
        else:
            if stop_loss_price is None or stop_loss_price <= 0 or trailing_jump < 0:
                raise BrokerError("Stop-loss leg changes require a positive stop price.")
            payload.update({
                "stopLossPrice": stop_loss_price,
                "trailingJump": trailing_jump,
            })
        return await self._request("PUT", f"/super/orders/{order_id}", json=payload)

    async def cancel_super_order(
        self, order_id: str, *, leg_name: str, confirmation_event_id: str
    ) -> Any:
        self._require_live()
        if not confirmation_event_id.strip():
            raise BrokerError("An explicit confirmation event is required.")
        if leg_name not in {"ENTRY_LEG", "TARGET_LEG", "STOP_LOSS_LEG"}:
            raise BrokerError("Invalid Super Order leg name.")
        return await self._request(
            "DELETE", f"/super/orders/{order_id}/{leg_name}"
        )


class _DhanNotFound(BrokerError):
    pass
