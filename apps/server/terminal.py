from copy import deepcopy
from datetime import datetime, timezone
from uuid import uuid4


_DEMO_MARKETS = [
    {"symbol": "NIFTY 50", "last": 26142.35, "change": 84.2, "change_pct": 0.32, "kind": "INDEX"},
    {"symbol": "BANKNIFTY", "last": 59408.1, "change": -126.4, "change_pct": -0.21, "kind": "INDEX"},
    {"symbol": "FINNIFTY", "last": 27482.8, "change": 53.6, "change_pct": 0.20, "kind": "INDEX"},
    {"symbol": "SENSEX", "last": 85630.4, "change": 198.7, "change_pct": 0.23, "kind": "INDEX"},
    {"symbol": "INDIA VIX", "last": 14.62, "change": -0.31, "change_pct": -2.08, "kind": "VOLATILITY"},
]

_DEMO_SECURITIES = [
    {"symbol": "RELIANCE", "name": "Reliance Industries", "last": 1452.4, "change_pct": 0.84, "sector": "Energy"},
    {"symbol": "TCS", "name": "Tata Consultancy Services", "last": 3298.5, "change_pct": -0.42, "sector": "Technology"},
    {"symbol": "INFY", "name": "Infosys", "last": 1588.2, "change_pct": 1.16, "sector": "Technology"},
    {"symbol": "HDFCBANK", "name": "HDFC Bank", "last": 1918.7, "change_pct": 0.27, "sector": "Financials"},
    {"symbol": "ICICIBANK", "name": "ICICI Bank", "last": 1382.6, "change_pct": -0.18, "sector": "Financials"},
    {"symbol": "SBIN", "name": "State Bank of India", "last": 824.3, "change_pct": 0.63, "sector": "Financials"},
    {"symbol": "ITC", "name": "ITC", "last": 418.8, "change_pct": -0.11, "sector": "Consumer"},
]

_DEMO_HOLDINGS = [
    {"symbol": "RELIANCE", "quantity": 12, "average_price": 1380.0, "last": 1452.4},
    {"symbol": "INFY", "quantity": 20, "average_price": 1612.5, "last": 1588.2},
    {"symbol": "HDFCBANK", "quantity": 15, "average_price": 1870.0, "last": 1918.7},
]


class DemoTerminal:
    """Clearly synthetic dashboard fixtures for local development and demos."""

    def __init__(self) -> None:
        self._watchlist = ["RELIANCE", "TCS", "INFY", "HDFCBANK"]
        self._holdings = deepcopy(_DEMO_HOLDINGS)
        self._available_funds = 125000.0
        self._stock_orders: list[dict] = []
        self._settings = {
            "max_loss_per_trade": 5000,
            "max_loss_per_day": 10000,
            "max_lots_per_trade": 10,
            "max_open_positions": 5,
            "allowed_underlyings": ["NIFTY", "BANKNIFTY", "FINNIFTY"],
            "notifications_enabled": True,
        }
        self._journal_entries: list[dict] = []

    @staticmethod
    def _market_rows() -> list[dict]:
        return deepcopy(_DEMO_MARKETS)

    @staticmethod
    def _security_rows() -> list[dict]:
        return deepcopy(_DEMO_SECURITIES)

    def market_overview(self) -> dict:
        return {
            "source": "DEMO",
            "simulated": True,
            "generated_at": datetime.now(timezone.utc).isoformat(),
            "session": "DEMO SESSION",
            "indices": self._market_rows(),
            "breadth": {"advancers": 1284, "decliners": 976, "unchanged": 142},
            "movers": sorted(
                self._security_rows(),
                key=lambda row: row["change_pct"],
                reverse=True,
            ),
        }

    def watchlist(self) -> list[dict]:
        securities = {row["symbol"]: row for row in self._security_rows()}
        return [
            deepcopy(securities[symbol])
            if symbol in securities else {
                "symbol": symbol,
                "name": symbol,
                "last": None,
                "change_pct": None,
                "sector": "Instrument master",
            }
            for symbol in self._watchlist
        ]

    def add_watchlist_symbol(
        self, symbol: str, *, additional_symbols: set[str] | None = None
    ) -> list[dict]:
        normalized = symbol.strip().upper()
        supported_symbols = {row["symbol"] for row in self._security_rows()}
        supported_symbols.update(additional_symbols or set())
        if normalized not in supported_symbols:
            raise ValueError("Symbol is not available in the loaded instrument set.")
        if normalized not in self._watchlist:
            self._watchlist.append(normalized)
        return self.watchlist()

    def remove_watchlist_symbol(self, symbol: str) -> list[dict]:
        self._watchlist = [item for item in self._watchlist if item != symbol.upper()]
        return self.watchlist()

    def settings(self) -> dict:
        return deepcopy(self._settings)

    def update_settings(self, updates: dict) -> dict:
        self._settings.update(updates)
        return self.settings()

    def instruments(self, query: str = "") -> list[dict]:
        normalized = query.strip().upper()
        return [
            row for row in self._security_rows()
            if not normalized or normalized in row["symbol"] or normalized in row["name"].upper()
        ]

    def instrument_detail(self, symbol: str) -> dict | None:
        normalized = symbol.strip().upper()
        row = next(
            (
                item for item in self._security_rows() + self._market_rows()
                if item["symbol"].upper() == normalized
            ),
            None,
        )
        if row is None:
            return None
        return {
            "symbol": row["symbol"],
            "name": row.get("name", row["symbol"]),
            "last": row["last"],
            "change_pct": row["change_pct"],
            "sector": row.get("sector", row.get("kind", "Index")),
            "source": "DEMO",
            "simulated": True,
            "generated_at": datetime.now(timezone.utc).isoformat(),
        }

    def option_chain(self, underlying: str) -> dict:
        normalized = underlying.strip().upper()
        fixtures = {
            "NIFTY": (26100, 25),
            "BANKNIFTY": (59400, 100),
            "FINNIFTY": (27500, 50),
        }
        if normalized not in fixtures:
            raise ValueError("No synthetic option-chain fixture exists for this underlying.")
        center, step = fixtures[normalized]
        rows = []
        for offset, call_price, put_price in (
            (-2, 410.0, 90.0),
            (-1, 295.0, 160.0),
            (0, 198.0, 245.0),
            (1, 125.0, 355.0),
            (2, 72.0, 485.0),
        ):
            rows.append({
                "strike": center + offset * step,
                "call_ltp": call_price,
                "call_oi": 124_000 + (offset + 2) * 17_500,
                "call_iv": round(14.2 + abs(offset) * 0.7, 1),
                "put_ltp": put_price,
                "put_oi": 108_000 + (2 - offset) * 14_000,
                "put_iv": round(15.1 + abs(offset) * 0.8, 1),
            })
        return {
            "underlying": normalized,
            "source": "DEMO",
            "simulated": True,
            "generated_at": datetime.now(timezone.utc).isoformat(),
            "rows": rows,
        }

    def candles(self, symbol: str, limit: int = 72) -> list[dict]:
        normalized = symbol.strip().upper()
        row = next(
            (
                item for item in self._market_rows() + self._security_rows()
                if item["symbol"].upper() == normalized
            ),
            None,
        )
        if row is None:
            raise ValueError("Symbol is not available in the demo instrument set.")
        price = float(row["last"])
        pattern = (0.0012, 0.0004, -0.0007, 0.0009, -0.0011, 0.0003, 0.0015, -0.0002)
        now = datetime.now(timezone.utc).replace(second=0, microsecond=0)
        result = []
        for index in range(limit):
            change = pattern[index % len(pattern)]
            open_price = price
            close_price = open_price * (1 + change)
            high_price = max(open_price, close_price) * 1.001
            low_price = min(open_price, close_price) * 0.999
            result.append({
                "time": (now.timestamp() - (limit - index) * 300),
                "open": round(open_price, 2),
                "high": round(high_price, 2),
                "low": round(low_price, 2),
                "close": round(close_price, 2),
                "volume": 1200 + (index * 317) % 8400,
            })
            price = close_price
        return result

    def portfolio(self) -> dict:
        holdings = deepcopy(self._holdings)
        for holding in holdings:
            holding["invested"] = round(holding["quantity"] * holding["average_price"], 2)
            holding["value"] = round(holding["quantity"] * holding["last"], 2)
            holding["pnl"] = round(holding["value"] - holding["invested"], 2)
        return {
            "source": "DEMO",
            "simulated": True,
            "generated_at": datetime.now(timezone.utc).isoformat(),
            "currency": "INR",
            "net_value": round(sum(item["value"] for item in holdings), 2),
            "invested": round(sum(item["invested"] for item in holdings), 2),
            "unrealized_pnl": round(sum(item["pnl"] for item in holdings), 2),
            "day_pnl": 1842.5,
            "available_funds": round(self._available_funds, 2),
            "holdings": holdings,
            "positions": [],
        }

    def place_demo_stock_order(self, symbol: str, side: str, quantity: int) -> dict:
        normalized = symbol.strip().upper()
        security = next(
            (row for row in self._security_rows() if row["symbol"] == normalized),
            None,
        )
        if security is None:
            raise ValueError("Symbol is not available in the synthetic demo market.")
        if side not in {"BUY", "SELL"}:
            raise ValueError("Demo stock orders support BUY or SELL only.")
        if not 1 <= quantity <= 1000:
            raise ValueError("Demo order quantity must be between 1 and 1,000 shares.")

        holding = next(
            (row for row in self._holdings if row["symbol"] == normalized),
            None,
        )
        price = security["last"]
        notional = round(price * quantity, 2)
        if side == "BUY":
            if notional > self._available_funds:
                raise ValueError("Not enough synthetic demo funds for this order.")
            if holding is None:
                self._holdings.append({
                    "symbol": normalized,
                    "quantity": quantity,
                    "average_price": price,
                    "last": price,
                })
            else:
                total_quantity = holding["quantity"] + quantity
                holding["average_price"] = round(
                    (holding["quantity"] * holding["average_price"] + notional)
                    / total_quantity,
                    2,
                )
                holding["quantity"] = total_quantity
            self._available_funds -= notional
        else:
            if holding is None or quantity > holding["quantity"]:
                raise ValueError("Sell quantity exceeds shares held in the demo portfolio.")
            holding["quantity"] -= quantity
            self._available_funds += notional
            if holding["quantity"] == 0:
                self._holdings.remove(holding)

        order = {
            "order_id": str(uuid4()),
            "symbol": normalized,
            "side": side,
            "status": "FILLED",
            "quantity": quantity,
            "average_price": price,
            "message": "Simulated paper fill at synthetic demo price; no broker order was sent.",
        }
        self._stock_orders.insert(0, order)
        return deepcopy(order)

    def stock_orders(self) -> list[dict]:
        return deepcopy(self._stock_orders)

    def notifications(self) -> list[dict]:
        return [
            {
                "id": "demo-market-feed",
                "category": "system",
                "title": "Demo data is active",
                "body": "Market values and portfolio figures are synthetic sample data.",
                "created_at": datetime.now(timezone.utc).isoformat(),
                "read": False,
            },
            {
                "id": "paper-mode",
                "category": "trading",
                "title": "Paper trading only",
                "body": "No real brokerage orders can be placed from this application.",
                "created_at": datetime.now(timezone.utc).isoformat(),
                "read": False,
            },
        ]

    def journal_entries(self) -> list[dict]:
        return deepcopy(self._journal_entries)

    def add_journal_entry(self, title: str, note: str, tags: list[str]) -> dict:
        entry = {
            "id": str(uuid4()),
            "title": title.strip(),
            "note": note.strip(),
            "tags": [tag.strip() for tag in tags if tag.strip()],
            "created_at": datetime.now(timezone.utc).isoformat(),
        }
        self._journal_entries.insert(0, entry)
        return deepcopy(entry)
