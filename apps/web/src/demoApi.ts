const demoMarkets = [
  { symbol: "NIFTY 50", last: 26142.35, change: 84.2, change_pct: 0.32, kind: "INDEX" },
  { symbol: "BANKNIFTY", last: 59408.1, change: -126.4, change_pct: -0.21, kind: "INDEX" },
  { symbol: "FINNIFTY", last: 27482.8, change: 53.6, change_pct: 0.2, kind: "INDEX" },
  { symbol: "SENSEX", last: 85630.4, change: 198.7, change_pct: 0.23, kind: "INDEX" },
  { symbol: "INDIA VIX", last: 14.62, change: -0.31, change_pct: -2.08, kind: "VOLATILITY" },
];

const demoSecurities = [
  { symbol: "RELIANCE", name: "Reliance Industries", last: 1452.4, change_pct: 0.84, sector: "Energy" },
  { symbol: "TCS", name: "Tata Consultancy Services", last: 3298.5, change_pct: -0.42, sector: "Technology" },
  { symbol: "INFY", name: "Infosys", last: 1588.2, change_pct: 1.16, sector: "Technology" },
  { symbol: "HDFCBANK", name: "HDFC Bank", last: 1918.7, change_pct: 0.27, sector: "Financials" },
  { symbol: "ICICIBANK", name: "ICICI Bank", last: 1382.6, change_pct: -0.18, sector: "Financials" },
  { symbol: "SBIN", name: "State Bank of India", last: 824.3, change_pct: 0.63, sector: "Financials" },
  { symbol: "ITC", name: "ITC", last: 418.8, change_pct: -0.11, sector: "Consumer" },
];

let demoHoldings = [
  { symbol: "RELIANCE", quantity: 12, average_price: 1380, last: 1452.4 },
  { symbol: "INFY", quantity: 20, average_price: 1612.5, last: 1588.2 },
  { symbol: "HDFCBANK", quantity: 15, average_price: 1870, last: 1918.7 },
];
let demoAvailableFunds = 125000;
let demoStockOrders: Array<{
  order_id: string;
  symbol: string;
  side: "BUY" | "SELL";
  status: string;
  quantity: number;
  average_price: number;
  message: string;
}> = [];

const settings = {
  max_loss_per_trade: 5000,
  max_loss_per_day: 10000,
  max_lots_per_trade: 10,
  max_open_positions: 5,
  allowed_underlyings: ["NIFTY", "BANKNIFTY", "FINNIFTY"],
  notifications_enabled: true,
};
let demoSettings = structuredClone(settings);
let watchlistSymbols = ["RELIANCE", "TCS", "INFY", "HDFCBANK"];
const journalEntries: Array<{
  id: string;
  title: string;
  note: string;
  tags: string[];
  created_at: string;
}> = [];

const clone = <T>(value: T): T => structuredClone(value);
const timestamp = () => new Date().toISOString();

function marketOverview() {
  return {
    source: "DEMO",
    simulated: true,
    generated_at: timestamp(),
    session: "DEMO SESSION",
    indices: clone(demoMarkets),
    breadth: { advancers: 1284, decliners: 976, unchanged: 142 },
    movers: clone(demoSecurities).sort((left, right) => right.change_pct - left.change_pct),
  };
}

function portfolio() {
  const holdings = demoHoldings.map((holding) => {
    const invested = Number((holding.quantity * holding.average_price).toFixed(2));
    const value = Number((holding.quantity * holding.last).toFixed(2));
    return { ...holding, invested, value, pnl: Number((value - invested).toFixed(2)) };
  });
  return {
    source: "DEMO",
    simulated: true,
    generated_at: timestamp(),
    currency: "INR",
    net_value: holdings.reduce((sum, item) => sum + item.value, 0),
    invested: holdings.reduce((sum, item) => sum + item.invested, 0),
    unrealized_pnl: holdings.reduce((sum, item) => sum + item.pnl, 0),
    day_pnl: 1842.5,
    available_funds: demoAvailableFunds,
    holdings,
    positions: [],
  };
}

function watchlist() {
  return watchlistSymbols.map((symbol) => {
    const security = demoSecurities.find((item) => item.symbol === symbol);
    return security ? clone(security) : {
      symbol,
      name: symbol,
      last: null,
      change_pct: null,
      sector: "Instrument master",
    };
  });
}

function instrumentDetail(symbol: string) {
  const normalized = symbol.trim().toUpperCase();
  const row = [...demoSecurities, ...demoMarkets].find(
    (item) => item.symbol.toUpperCase() === normalized,
  );
  if (!row) throw new Error("Instrument is not available in the demo data set.");
  return {
    symbol: row.symbol,
    name: "name" in row ? row.name : row.symbol,
    last: row.last,
    change_pct: row.change_pct,
    sector: "sector" in row ? row.sector : row.kind,
    source: "DEMO",
    simulated: true,
    generated_at: timestamp(),
  };
}

function optionChain(underlying: string) {
  const fixtures: Record<string, [number, number]> = {
    NIFTY: [26100, 25],
    BANKNIFTY: [59400, 100],
    FINNIFTY: [27500, 50],
  };
  const normalized = underlying.toUpperCase();
  const fixture = fixtures[normalized];
  if (!fixture) throw new Error("No synthetic option-chain fixture exists for this underlying.");
  const [center, step] = fixture;
  const prices = [
    [410, 90],
    [295, 160],
    [198, 245],
    [125, 355],
    [72, 485],
  ];
  return {
    underlying: normalized,
    source: "DEMO",
    simulated: true,
    generated_at: timestamp(),
    rows: prices.map(([call, put], index) => {
      const offset = index - 2;
      return {
        strike: center + offset * step,
        call_ltp: call,
        call_oi: 124000 + (offset + 2) * 17500,
        call_iv: Number((14.2 + Math.abs(offset) * 0.7).toFixed(1)),
        put_ltp: put,
        put_oi: 108000 + (2 - offset) * 14000,
        put_iv: Number((15.1 + Math.abs(offset) * 0.8).toFixed(1)),
      };
    }),
  };
}

function candles(symbol: string, limit: number) {
  const normalized = symbol.trim().toUpperCase();
  const row = [...demoMarkets, ...demoSecurities].find(
    (item) => item.symbol.toUpperCase() === normalized,
  );
  if (!row) throw new Error("Symbol is not available in the demo instrument set.");
  let price = row.last;
  const pattern = [0.0012, 0.0004, -0.0007, 0.0009, -0.0011, 0.0003, 0.0015, -0.0002];
  const now = Math.floor(Date.now() / 60000) * 60;
  const result = Array.from({ length: limit }, (_, index) => {
    const open = price;
    const close = open * (1 + pattern[index % pattern.length]);
    const candle = {
      time: now - (limit - index) * 300,
      open: Number(open.toFixed(2)),
      high: Number((Math.max(open, close) * 1.001).toFixed(2)),
      low: Number((Math.min(open, close) * 0.999).toFixed(2)),
      close: Number(close.toFixed(2)),
      volume: 1200 + (index * 317) % 8400,
    };
    price = close;
    return candle;
  });
  return result;
}

function requestBody(init?: RequestInit): Record<string, unknown> {
  if (typeof init?.body !== "string") throw new Error("Invalid demo request body.");
  const body: unknown = JSON.parse(init.body);
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    throw new Error("Invalid demo request body.");
  }
  return body as Record<string, unknown>;
}

export async function demoApiRequest<T>(path: string, init?: RequestInit): Promise<T> {
  const url = new URL(path, "https://demo.invalid");
  const method = (init?.method ?? "GET").toUpperCase();
  const pathname = url.pathname;
  let result: unknown;

  if (method === "GET" && pathname === "/api/terminal/overview") {
    result = {
      market: marketOverview(),
      portfolio: portfolio(),
      watchlist: watchlist(),
      orders: clone(demoStockOrders),
      signals: [],
      notifications: [
        {
          id: "demo-market-feed",
          category: "system",
          title: "Demo data is active",
          body: "Market values and portfolio figures are synthetic sample data.",
          created_at: timestamp(),
          read: false,
        },
        {
          id: "paper-mode",
          category: "trading",
          title: "Paper trading only",
          body: "No real brokerage orders can be placed from this application.",
          created_at: timestamp(),
          read: false,
        },
      ],
    };
  } else if (method === "GET" && pathname === "/api/terminal/health") {
    result = {
      trading_mode: "paper",
      market_data: "demo",
      market_feed_enabled: false,
      instrument_master_loaded: false,
      persistence: "in_memory_demo",
      live_orders_enabled: false,
      assistant_enabled: false,
      assistant_status: "provider_not_configured",
    };
  } else if (method === "GET" && pathname === "/api/terminal/settings") {
    result = clone(demoSettings);
  } else if (method === "PATCH" && pathname === "/api/terminal/settings") {
    const updates = requestBody(init);
    const next = { ...demoSettings, ...updates };
    if (Number(next.max_loss_per_trade) > Number(next.max_loss_per_day)) {
      throw new Error("Per-trade loss limit cannot exceed the daily loss limit.");
    }
    demoSettings = next as typeof demoSettings;
    result = clone(demoSettings);
  } else if (method === "GET" && pathname === "/api/terminal/watchlist") {
    result = watchlist();
  } else if (method === "POST" && pathname === "/api/terminal/watchlist") {
    const symbol = requestBody(init).symbol;
    if (typeof symbol !== "string" || !demoSecurities.some((item) => item.symbol === symbol.toUpperCase())) {
      throw new Error("Symbol is not available in the loaded demo instrument set.");
    }
    const normalized = symbol.toUpperCase();
    if (!watchlistSymbols.includes(normalized)) watchlistSymbols = [...watchlistSymbols, normalized];
    result = watchlist();
  } else if (method === "DELETE" && pathname.startsWith("/api/terminal/watchlist/")) {
    const symbol = decodeURIComponent(pathname.split("/").at(-1) ?? "").toUpperCase();
    watchlistSymbols = watchlistSymbols.filter((item) => item !== symbol);
    result = watchlist();
  } else if (method === "GET" && pathname === "/api/terminal/markets") {
    result = marketOverview();
  } else if (method === "GET" && pathname === "/api/terminal/portfolio") {
    result = portfolio();
  } else if (method === "GET" && pathname === "/api/terminal/orders") {
    result = clone(demoStockOrders);
  } else if (method === "POST" && pathname === "/api/terminal/demo-orders") {
    const body = requestBody(init);
    if (
      typeof body.symbol !== "string"
      || (body.side !== "BUY" && body.side !== "SELL")
      || body.confirm !== true
      || typeof body.quantity !== "number"
      || !Number.isInteger(body.quantity)
      || body.quantity < 1
      || body.quantity > 1000
    ) {
      throw new Error("Confirm the demo order and provide a demo-market symbol, BUY or SELL, and a whole-share quantity from 1 to 1,000.");
    }
    const symbol = body.symbol.trim().toUpperCase();
    const side: "BUY" | "SELL" = body.side;
    const quantity = body.quantity;
    const security = demoSecurities.find((item) => item.symbol === symbol);
    if (!security) throw new Error("Symbol is not available in the synthetic demo market.");
    const holding = demoHoldings.find((item) => item.symbol === symbol);
    const notional = Number((security.last * quantity).toFixed(2));
    if (side === "BUY") {
      if (notional > demoAvailableFunds) throw new Error("Not enough synthetic demo funds for this order.");
      if (holding) {
        const totalQuantity = holding.quantity + quantity;
        const averagePrice = Number(
          ((holding.quantity * holding.average_price + notional) / totalQuantity).toFixed(2),
        );
        demoHoldings = demoHoldings.map((item) => item.symbol === symbol
          ? { ...item, quantity: totalQuantity, average_price: averagePrice }
          : item);
      } else {
        demoHoldings = [...demoHoldings, {
          symbol,
          quantity,
          average_price: security.last,
          last: security.last,
        }];
      }
      demoAvailableFunds -= notional;
    } else {
      if (!holding || quantity > holding.quantity) {
        throw new Error("Sell quantity exceeds shares held in the demo portfolio.");
      }
      demoHoldings = demoHoldings.flatMap((item) => {
        if (item.symbol !== symbol) return [item];
        const remaining = item.quantity - quantity;
        return remaining > 0 ? [{ ...item, quantity: remaining }] : [];
      });
      demoAvailableFunds += notional;
    }
    const order = {
      order_id: `demo-${Date.now()}-${demoStockOrders.length + 1}`,
      symbol,
      side,
      status: "FILLED",
      quantity,
      average_price: security.last,
      message: "Simulated paper fill at synthetic demo price; no broker order was sent.",
    };
    demoStockOrders = [order, ...demoStockOrders];
    result = order;
  } else if (method === "GET" && pathname === "/api/terminal/notifications") {
    result = [
      {
        id: "demo-market-feed",
        category: "system",
        title: "Demo data is active",
        body: "Market values and portfolio figures are synthetic sample data.",
        created_at: timestamp(),
        read: false,
      },
      {
        id: "paper-mode",
        category: "trading",
        title: "Paper trading only",
        body: "No real brokerage orders can be placed from this application.",
        created_at: timestamp(),
        read: false,
      },
    ];
  } else if (method === "GET" && pathname === "/api/terminal/reports/summary") {
    const report = portfolio();
    const { available_funds: _, positions: __, ...summary } = report;
    result = summary;
  } else if (method === "GET" && pathname === "/api/terminal/journal") {
    result = { source: "DEMO", simulated: true, persistent: false, entries: clone(journalEntries) };
  } else if (method === "POST" && pathname === "/api/terminal/journal") {
    const body = requestBody(init);
    if (typeof body.title !== "string" || typeof body.note !== "string") {
      throw new Error("Journal title and note are required.");
    }
    const entry = {
      id: `demo-${Date.now()}`,
      title: body.title.trim(),
      note: body.note.trim(),
      tags: Array.isArray(body.tags) ? body.tags.filter((tag): tag is string => typeof tag === "string") : [],
      created_at: timestamp(),
    };
    journalEntries.unshift(entry);
    result = { source: "DEMO", simulated: true, persistent: false, entry: clone(entry) };
  } else if (method === "GET" && pathname === "/api/terminal/candles") {
    const symbol = url.searchParams.get("symbol") ?? "NIFTY 50";
    const limit = Math.max(10, Math.min(500, Number(url.searchParams.get("limit") ?? 72)));
    result = {
      symbol: symbol.toUpperCase(),
      interval: "5m",
      source: "DEMO",
      simulated: true,
      candles: candles(symbol, limit),
    };
  } else if (method === "GET" && pathname === "/api/terminal/derivatives") {
    result = optionChain(url.searchParams.get("underlying") ?? "NIFTY");
  } else if (method === "GET" && pathname === "/api/terminal/instruments") {
    const query = (url.searchParams.get("q") ?? "").trim().toUpperCase();
    result = {
      source: "DEMO",
      instruments: demoSecurities.filter(
        (item) => !query || item.symbol.includes(query) || item.name.toUpperCase().includes(query),
      ),
    };
  } else if (method === "GET" && pathname.startsWith("/api/terminal/instruments/")) {
    result = instrumentDetail(decodeURIComponent(pathname.split("/").at(-1) ?? ""));
  } else if (method === "GET" && pathname === "/api/signals") {
    result = [];
  } else {
    throw new Error("This action requires a configured API. Demo data is available read-only, except for local watchlist, settings, and journal changes.");
  }

  return clone(result) as T;
}
