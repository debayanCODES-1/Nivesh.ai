import asyncio
from datetime import datetime, timezone
from enum import StrEnum
from typing import Protocol
from uuid import uuid4

from pydantic import BaseModel, ConfigDict, Field

from voice_trades_parser import EntryType, Side


class OrderStatus(StrEnum):
    PENDING = "PENDING"
    ACCEPTED = "ACCEPTED"
    FILLED = "FILLED"
    REJECTED = "REJECTED"


class OrderRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    security_id: str = Field(min_length=1)
    side: Side
    quantity: int = Field(gt=0)
    entry_type: EntryType
    limit_price: float | None = Field(default=None, gt=0)
    exchange_segment: str | None = None
    product_type: str | None = None


class OrderResult(BaseModel):
    order_id: str
    idempotency_key: str
    status: OrderStatus
    filled_quantity: int
    average_price: float | None
    created_at: datetime
    message: str


class BrokerError(RuntimeError):
    pass


class BrokerAdapter(Protocol):
    async def place_order(
        self,
        request: OrderRequest,
        *,
        idempotency_key: str,
        confirmation_event_id: str,
    ) -> OrderResult: ...


class PaperBroker:
    """Idempotent simulator; it only accepts requests linked to an explicit confirmation."""

    def __init__(self, ltp_by_security_id: dict[str, float] | None = None) -> None:
        self._ltp = ltp_by_security_id or {}
        self._orders: dict[str, OrderResult] = {}
        self._requests: dict[str, OrderRequest] = {}
        self._lock = asyncio.Lock()

    def update_ltp(self, security_id: str, price: float) -> None:
        if not security_id or price <= 0:
            raise ValueError("A security ID and positive LTP are required.")
        self._ltp[security_id] = price
        for key, request in self._requests.items():
            order = self._orders[key]
            if request.security_id == security_id and order.status == OrderStatus.PENDING:
                self._orders[key] = self._simulate(request, key, order.order_id, price, order.created_at)

    async def place_order(
        self,
        request: OrderRequest,
        *,
        idempotency_key: str,
        confirmation_event_id: str,
    ) -> OrderResult:
        if not confirmation_event_id.strip():
            raise BrokerError("An explicit confirmation event is required.")
        if not idempotency_key.strip():
            raise BrokerError("An idempotency key is required.")
        async with self._lock:
            existing = self._orders.get(idempotency_key)
            if existing is not None:
                if self._requests[idempotency_key] != request:
                    raise BrokerError("Idempotency key was already used for a different order.")
                return existing
            price = self._ltp.get(request.security_id)
            if price is None or price <= 0:
                raise BrokerError("A valid cached LTP is required for paper execution.")
            if request.entry_type in {EntryType.LIMIT, EntryType.TRIGGER} and request.limit_price is None:
                raise BrokerError("Limit and trigger orders require a price.")
            order_id = str(uuid4())
            created_at = datetime.now(timezone.utc)
            result = self._simulate(request, idempotency_key, order_id, price, created_at)
            self._requests[idempotency_key] = request
            self._orders[idempotency_key] = result
            return result

    def list_orders(self) -> list[OrderResult]:
        return list(self._orders.values())

    @staticmethod
    def _simulate(
        request: OrderRequest,
        idempotency_key: str,
        order_id: str,
        ltp: float,
        created_at: datetime,
    ) -> OrderResult:
        if request.entry_type == EntryType.MARKET:
            fills = True
        elif request.entry_type == EntryType.LIMIT:
            fills = (
                ltp <= request.limit_price if request.side == Side.BUY
                else ltp >= request.limit_price
            )
        else:
            fills = (
                ltp >= request.limit_price if request.side == Side.BUY
                else ltp <= request.limit_price
            )
        return OrderResult(
            order_id=order_id,
            idempotency_key=idempotency_key,
            status=OrderStatus.FILLED if fills else OrderStatus.PENDING,
            filled_quantity=request.quantity if fills else 0,
            average_price=ltp if fills else None,
            created_at=created_at,
            message=(
                "Simulated paper fill at cached LTP; no broker order was sent."
                if fills else "Paper order is pending until its price condition is met."
            ),
        )
