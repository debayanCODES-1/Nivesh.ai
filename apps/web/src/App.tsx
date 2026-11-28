import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import VoiceConsole from "./VoiceConsole";

type MarketIndex = {
  symbol: string;
  last: number;
  change: number;
  change_pct: number;
  kind: string;
};

type Security = {
  symbol: string;
  name: string;
  last: number | null;
  change_pct: number | null;
  sector: string;
};

type Holding = {
  symbol: string;
  quantity: number;
  average_price: number;
  last: number;
  invested: number;
  value: number;
  pnl: number;
};

type Candle = {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
};

type TerminalOverview = {
  market: {
    source: string;
    simulated: boolean;
    generated_at: string;
    session: string;
    indices: MarketIndex[];
    breadth: { advancers: number; decliners: number; unchanged: number };
    movers: Security[];
  };
  portfolio: {
    source: string;
    simulated: boolean;
    net_value: number;
    invested: number;
    unrealized_pnl: number;
    day_pnl: number;
    available_funds: number;
    holdings: Holding[];
    positions: unknown[];
  };
  watchlist: Security[];
  orders: Array<{
    order_id: string;
    status: string;
    quantity: number;
    average_price: number | null;
    message: string;
  }>;
  signals: Array<{ card_id: string; signal: { instrument_text: string; side: string } }>;
  notifications: Array<{
    id: string;
    category: string;
    title: string;
    body: string;
    created_at: string;
    read: boolean;
  }>;
};

type TerminalSettings = {
  max_loss_per_trade: number;
  max_loss_per_day: number;
  max_lots_per_trade: number;
  max_open_positions: number;
  allowed_underlyings: string[];
  notifications_enabled: boolean;
};

type TerminalHealth = {
  trading_mode: string;
  market_data: string;
  market_feed_enabled: boolean;
  instrument_master_loaded: boolean;
  persistence: string;
  live_orders_enabled: boolean;
};

type SearchInstrument = {
  symbol?: string;
  name?: string;
  underlying?: string;
  security_id?: string;
};

type PageKey =
  | "overview"
  | "markets"
  | "watchlist"
  | "charts"
  | "orders"
  | "portfolio"
  | "voice"
  | "alerts"
  | "settings";

type PageItem = { key: PageKey; label: string; mark: string };

const navigation: PageItem[] = [
  { key: "overview", label: "Overview", mark: "OV" },
  { key: "markets", label: "Markets", mark: "MK" },
  { key: "watchlist", label: "Watchlists", mark: "WL" },
  { key: "charts", label: "Charts", mark: "CH" },
  { key: "orders", label: "Orders", mark: "OR" },
  { key: "portfolio", label: "Portfolio", mark: "PF" },
  { key: "voice", label: "Voice console", mark: "VC" },
  { key: "alerts", label: "Alerts", mark: "AL" },
  { key: "settings", label: "Settings", mark: "ST" },
];

const inr = new Intl.NumberFormat("en-IN", {
  style: "currency",
  currency: "INR",
  maximumFractionDigits: 2,
});
const number = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 2 });

async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, {
    ...init,
    headers: { "Content-Type": "application/json", ...init?.headers },
  });
  const data = await response.json();
  if (!response.ok) {
    const detail =
      typeof data.detail === "string" ? data.detail : data.detail?.message;
    throw new Error(detail ?? `Request failed (${response.status})`);
  }
  return data as T;
}

function money(value: number | null | undefined): string {
  return value == null ? "—" : inr.format(value);
}

function PriceChange({ value }: { value: number }) {
  const positive = value >= 0;
  return (
    <span className={positive ? "change positive" : "change negative"}>
      {positive ? "+" : ""}
      {value.toFixed(2)}%
    </span>
  );
}

function App() {
  const [activePage, setActivePage] = useState<PageKey>("overview");
  const [overview, setOverview] = useState<TerminalOverview | null>(null);
  const [health, setHealth] = useState<TerminalHealth | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [socketState, setSocketState] = useState("connecting");
  const [liveQuotes, setLiveQuotes] = useState<Record<string, number>>({});
  const [search, setSearch] = useState("");
  const [searchResults, setSearchResults] = useState<SearchInstrument[]>([]);
  const [searchError, setSearchError] = useState("");
  const [watchlistInput, setWatchlistInput] = useState("");
  const [selectedSymbol, setSelectedSymbol] = useState("NIFTY 50");
  const [candles, setCandles] = useState<Candle[]>([]);
  const [chartSource, setChartSource] = useState("DEMO");
  const [settingsDraft, setSettingsDraft] = useState<TerminalSettings | null>(null);
  const [settingsDirty, setSettingsDirty] = useState(false);
  const [settingsSaved, setSettingsSaved] = useState(false);
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(async () => {
    try {
      const [nextOverview, nextSettings, nextHealth] = await Promise.all([
        api<TerminalOverview>("/api/terminal/overview"),
        api<TerminalSettings>("/api/terminal/settings"),
        api<TerminalHealth>("/api/terminal/health"),
      ]);
      setOverview(nextOverview);
      if (!settingsDirty) setSettingsDraft(nextSettings);
      setHealth(nextHealth);
      setError("");
    } catch (issue) {
      setError(issue instanceof Error ? issue.message : "Server is unavailable.");
    } finally {
      setLoading(false);
    }
  }, [settingsDirty]);

  useEffect(() => {
    void refresh();
    const timer = window.setInterval(() => void refresh(), 15_000);
    return () => window.clearInterval(timer);
  }, [refresh]);

  useEffect(() => {
    if (activePage === "voice") {
      setSocketState("voice");
      return;
    }
    let closed = false;
    let reconnectTimer = 0;
    let retries = 0;
    let socket: WebSocket | null = null;

    const connect = () => {
      if (closed) return;
      const scheme = location.protocol === "https:" ? "wss" : "ws";
      socket = new WebSocket(`${scheme}://${location.host}/ws`);
      socket.onopen = () => {
        retries = 0;
        setSocketState("connected");
        socket?.send(
          JSON.stringify({ type: "subscribe", topics: ["market", "trading", "system"] }),
        );
      };
      socket.onmessage = (event) => {
        try {
          const payload = JSON.parse(event.data);
          if (payload.type === "quote" && payload.quote?.security_id) {
            setLiveQuotes((current) => ({
              ...current,
              [payload.quote.security_id]: payload.quote.ltp,
            }));
          }
          if (payload.type === "market_feed_status" && payload.status === "error") {
            setError("Dhan market feed disconnected. Displayed dashboard fixtures remain simulated.");
          }
        } catch {
          setError("Received an invalid realtime update from the server.");
        }
      };
      socket.onclose = () => {
        if (closed) return;
        setSocketState("reconnecting");
        const delay = Math.min(1_000 * 2 ** retries, 15_000);
        retries += 1;
        reconnectTimer = window.setTimeout(connect, delay);
      };
      socket.onerror = () => socket?.close();
    };

    connect();
    return () => {
      closed = true;
      window.clearTimeout(reconnectTimer);
      socket?.close();
    };
  }, [activePage]);

  useEffect(() => {
    const query = search.trim();
    if (query.length < 1) {
      setSearchResults([]);
      setSearchError("");
      return;
    }
    let cancelled = false;
    const timer = window.setTimeout(() => {
      void api<{ instruments: SearchInstrument[] }>(
        `/api/terminal/instruments?q=${encodeURIComponent(query)}`,
      )
        .then((result) => {
          if (!cancelled) {
            setSearchResults(result.instruments.slice(0, 8));
            setSearchError("");
          }
        })
        .catch((issue: unknown) => {
          if (!cancelled) {
            setSearchResults([]);
            setSearchError(issue instanceof Error ? issue.message : "Search failed.");
          }
        });
    }, 180);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [search]);

  useEffect(() => {
    if (activePage !== "charts") return;
    void api<{ source: string; candles: Candle[] }>(
      `/api/terminal/candles?symbol=${encodeURIComponent(selectedSymbol)}&limit=72`,
    )
      .then((result) => {
        setCandles(result.candles);
        setChartSource(result.source);
      })
      .catch((issue: unknown) => {
        setCandles([]);
        setError(issue instanceof Error ? issue.message : "Could not load chart data.");
      });
  }, [activePage, selectedSymbol]);

  const heading = useMemo(
    () => navigation.find((item) => item.key === activePage)?.label ?? "Overview",
    [activePage],
  );

  const addWatchlistSymbol = async (symbol: string) => {
    const normalized = symbol.trim().toUpperCase();
    if (!normalized) return;
    setBusy(true);
    try {
      const next = await api<Security[]>("/api/terminal/watchlist", {
        method: "POST",
        body: JSON.stringify({ symbol: normalized }),
      });
      setOverview((current) => (current ? { ...current, watchlist: next } : current));
      setWatchlistInput("");
      setSearch("");
      setSearchResults([]);
      setError("");
    } catch (issue) {
      setError(issue instanceof Error ? issue.message : "Could not update watchlist.");
    } finally {
      setBusy(false);
    }
  };

  const removeWatchlistSymbol = async (symbol: string) => {
    try {
      const next = await api<Security[]>(
        `/api/terminal/watchlist/${encodeURIComponent(symbol)}`,
        { method: "DELETE" },
      );
      setOverview((current) => (current ? { ...current, watchlist: next } : current));
    } catch (issue) {
      setError(issue instanceof Error ? issue.message : "Could not remove symbol.");
    }
  };

  const saveSettings = async () => {
    if (!settingsDraft) return;
    setBusy(true);
    try {
      const next = await api<TerminalSettings>("/api/terminal/settings", {
        method: "PATCH",
        body: JSON.stringify({
          max_loss_per_trade: settingsDraft.max_loss_per_trade,
          max_loss_per_day: settingsDraft.max_loss_per_day,
          max_lots_per_trade: settingsDraft.max_lots_per_trade,
          max_open_positions: settingsDraft.max_open_positions,
          notifications_enabled: settingsDraft.notifications_enabled,
        }),
      });
      setSettingsDraft(next);
      setSettingsDirty(false);
      setSettingsSaved(true);
      window.setTimeout(() => setSettingsSaved(false), 2500);
    } catch (issue) {
      setError(issue instanceof Error ? issue.message : "Could not save settings.");
    } finally {
      setBusy(false);
    }
  };

  const updateSettingsDraft = <K extends keyof TerminalSettings>(
    key: K,
    value: TerminalSettings[K],
  ) => {
    setSettingsDraft((current) => current ? { ...current, [key]: value } : current);
    setSettingsDirty(true);
  };

  const chooseSearchResult = (result: SearchInstrument) => {
    const symbol = result.symbol ?? result.underlying ?? "";
    if (!symbol) return;
    setSelectedSymbol(symbol);
    setSearch("");
    setSearchResults([]);
    setActivePage("charts");
  };

  const renderOverview = () => {
    if (!overview) return null;
    const { market, portfolio } = overview;
    return (
      <>
        <div className="stat-grid">
          <StatCard label="Net liquidation" value={money(portfolio.net_value)} detail="Demo portfolio" />
          <StatCard label="Day P&L" value={money(portfolio.day_pnl)} detail="Simulated session" tone="positive" />
          <StatCard label="Unrealized P&L" value={money(portfolio.unrealized_pnl)} detail="Demo holdings" tone={portfolio.unrealized_pnl >= 0 ? "positive" : "negative"} />
          <StatCard label="Available funds" value={money(portfolio.available_funds)} detail="Paper account" />
        </div>

        <section className="panel market-strip-panel">
          <PanelHeading title="Market snapshot" action={<span className="data-chip">SIMULATED</span>} />
          <div className="index-grid">
            {market.indices.map((item) => (
              <button
                className="index-card"
                key={item.symbol}
                onClick={() => {
                  setSelectedSymbol(item.symbol);
                  setActivePage("charts");
                }}
              >
                <span className="index-name">{item.symbol}</span>
                <strong>{number.format(item.last)}</strong>
                <span className="index-change"><PriceChange value={item.change_pct} /> <small>{item.change > 0 ? "+" : ""}{number.format(item.change)}</small></span>
              </button>
            ))}
          </div>
        </section>

        <div className="content-grid">
          <section className="panel">
            <PanelHeading title="Your watchlist" action={<button className="text-button" onClick={() => setActivePage("watchlist")}>View all <span aria-hidden="true">→</span></button>} />
            <SecurityTable rows={overview.watchlist.slice(0, 4)} onSelect={(symbol) => { setSelectedSymbol(symbol); setActivePage("charts"); }} />
          </section>

          <section className="panel">
            <PanelHeading title="Portfolio snapshot" action={<button className="text-button" onClick={() => setActivePage("portfolio")}>Portfolio <span aria-hidden="true">→</span></button>} />
            {portfolio.holdings.slice(0, 3).map((holding) => (
              <div className="holding-row" key={holding.symbol}>
                <div className="ticker-avatar">{holding.symbol.slice(0, 2)}</div>
                <div className="holding-name"><strong>{holding.symbol}</strong><small>{holding.quantity} shares</small></div>
                <div className="holding-value"><strong>{money(holding.value)}</strong><PriceChange value={(holding.pnl / holding.invested) * 100} /></div>
              </div>
            ))}
            <div className="panel-footnote">Sample holdings are synthetic. No linked brokerage portfolio is shown.</div>
          </section>

          <section className="panel">
            <PanelHeading title="Market breadth" action={<span className="muted-caption">DEMO</span>} />
            <div className="breadth-summary">
              <strong>{overview.market.breadth.advancers.toLocaleString("en-IN")}</strong><span>Advancing</span>
              <strong>{overview.market.breadth.decliners.toLocaleString("en-IN")}</strong><span>Declining</span>
            </div>
            <div className="breadth-bar" aria-label="Synthetic market breadth">
              <span style={{ width: `${(overview.market.breadth.advancers / (overview.market.breadth.advancers + overview.market.breadth.decliners)) * 100}%` }} />
            </div>
            <div className="panel-footnote">Illustrative values only; not exchange data.</div>
          </section>

          <section className="panel">
            <PanelHeading title="Recent activity" action={<button className="text-button" onClick={() => setActivePage("alerts")}>Activity <span aria-hidden="true">→</span></button>} />
            {overview.notifications.slice(0, 2).map((item) => (
              <div className="activity-row" key={item.id}>
                <span className="activity-dot" />
                <div><strong>{item.title}</strong><small>{item.body}</small></div>
              </div>
            ))}
            {overview.signals.length > 0 && (
              <div className="activity-row">
                <span className="activity-dot signal-dot" />
                <div><strong>{overview.signals.length} voice signal{overview.signals.length === 1 ? "" : "s"}</strong><small>Open the voice console to review drafts.</small></div>
              </div>
            )}
          </section>
        </div>
      </>
    );
  };

  const renderMarkets = () => overview && (
    <>
      <section className="panel">
        <PanelHeading title="Major indices" action={<span className="data-chip">SYNTHETIC FIXTURE</span>} />
        <MarketTable rows={overview.market.indices} onSelect={(symbol) => { setSelectedSymbol(symbol); setActivePage("charts"); }} />
      </section>
      <section className="panel panel-spaced">
        <PanelHeading title="Market movers" action={<span className="muted-caption">Rule-neutral snapshot</span>} />
        <SecurityTable rows={overview.market.movers} onSelect={(symbol) => { setSelectedSymbol(symbol); setActivePage("charts"); }} />
      </section>
    </>
  );

  const renderWatchlist = () => overview && (
    <section className="panel">
      <PanelHeading title="Watchlist" action={<span className="muted-caption">{overview.watchlist.length} symbols</span>} />
      <SecurityTable
        rows={overview.watchlist}
        onSelect={(symbol) => { setSelectedSymbol(symbol); setActivePage("charts"); }}
        onRemove={(symbol) => void removeWatchlistSymbol(symbol)}
      />
      <p className="panel-footnote">This demo watchlist is held in server memory and resets when the server restarts.</p>
    </section>
  );

  const renderChart = () => {
    const closes = candles.map((candle) => candle.close);
    const minimum = Math.min(...closes);
    const maximum = Math.max(...closes);
    const span = Math.max(maximum - minimum, 0.01);
    const points = candles.map((candle, index) => {
      const x = 20 + (index / Math.max(candles.length - 1, 1)) * 860;
      const y = 230 - ((candle.close - minimum) / span) * 190;
      return `${x},${y}`;
    }).join(" ");
    const lastCandle = candles[candles.length - 1];
    return (
      <section className="panel chart-panel">
        <PanelHeading
          title={selectedSymbol}
          action={<span className="data-chip">{chartSource} · 5 MIN</span>}
        />
        <div className="chart-toolbar">
          <span className="chart-price">{lastCandle ? money(lastCandle.close) : "Loading chart…"}</span>
          <span className="muted-caption">Illustrative candles · not live data</span>
        </div>
        {candles.length > 0 ? (
          <div className="chart-canvas">
            <svg viewBox="0 0 900 280" role="img" aria-label={`Synthetic five-minute ${selectedSymbol} price line`}>
              <defs>
                <linearGradient id="chartFill" x1="0" x2="0" y1="0" y2="1">
                  <stop offset="0%" stopColor="#f0b90b" stopOpacity=".25" />
                  <stop offset="100%" stopColor="#f0b90b" stopOpacity="0" />
                </linearGradient>
              </defs>
              {[40, 90, 140, 190, 240].map((y) => <line key={y} x1="20" x2="880" y1={y} y2={y} className="chart-gridline" />)}
              <polygon points={`20,250 ${points} 880,250`} fill="url(#chartFill)" />
              <polyline points={points} fill="none" stroke="#f0b90b" strokeWidth="2.5" strokeLinejoin="round" strokeLinecap="round" />
            </svg>
          </div>
        ) : (
          <div className="empty-chart">No demo candle series exists for this instrument. Configure a licensed provider for real chart data.</div>
        )}
        <div className="chart-footnote">Chart UI is a foundation preview. Indicators, drawings, replay, and licensed live history are scheduled for the charting phase.</div>
      </section>
    );
  };

  const renderOrders = () => overview && (
    <section className="panel">
      <PanelHeading title="Order book" action={<span className="mode-chip">PAPER ONLY</span>} />
      {overview.orders.length > 0 ? (
        <div className="table-scroll"><table><thead><tr><th>Order ID</th><th>Status</th><th>Quantity</th><th>Average price</th><th>Details</th></tr></thead><tbody>
          {overview.orders.map((order) => <tr key={order.order_id}><td className="mono">{order.order_id.slice(0, 10)}</td><td>{order.status}</td><td>{order.quantity}</td><td>{money(order.average_price)}</td><td>{order.message}</td></tr>)}
        </tbody></table></div>
      ) : (
        <EmptyState title="No paper orders yet" detail="Orders created from a confirmed voice card will appear here. This account is not connected to a live broker." action={<button className="primary-button" onClick={() => setActivePage("voice")}>Open voice console</button>} />
      )}
    </section>
  );

  const renderPortfolio = () => overview && (
    <>
      <div className="stat-grid">
        <StatCard label="Portfolio value" value={money(overview.portfolio.net_value)} detail="Synthetic demo holdings" />
        <StatCard label="Invested" value={money(overview.portfolio.invested)} detail="Sample cost basis" />
        <StatCard label="Unrealized P&L" value={money(overview.portfolio.unrealized_pnl)} detail="Not a brokerage statement" tone={overview.portfolio.unrealized_pnl >= 0 ? "positive" : "negative"} />
        <StatCard label="Available funds" value={money(overview.portfolio.available_funds)} detail="Demo only" />
      </div>
      <section className="panel">
        <PanelHeading title="Holdings" action={<span className="data-chip">SYNTHETIC FIXTURE</span>} />
        <div className="table-scroll"><table><thead><tr><th>Instrument</th><th>Quantity</th><th>Average</th><th>LTP</th><th>Invested</th><th>Current value</th><th>P&L</th></tr></thead><tbody>
          {overview.portfolio.holdings.map((holding) => <tr key={holding.symbol}><td><strong>{holding.symbol}</strong></td><td>{holding.quantity}</td><td>{money(holding.average_price)}</td><td>{money(holding.last)}</td><td>{money(holding.invested)}</td><td>{money(holding.value)}</td><td className={holding.pnl >= 0 ? "positive" : "negative"}>{money(holding.pnl)}</td></tr>)}
        </tbody></table></div>
      </section>
    </>
  );

  const renderAlerts = () => overview && (
    <section className="panel">
      <PanelHeading title="Notifications" action={<span className="muted-caption">{overview.notifications.length} demo events</span>} />
      <div className="notification-list">
        {overview.notifications.map((item) => (
          <article className="notification-row" key={item.id}>
            <span className={`notification-mark ${item.category}`} />
            <div><strong>{item.title}</strong><p>{item.body}</p><small>{new Date(item.created_at).toLocaleString()}</small></div>
            <span className="data-chip">DEMO</span>
          </article>
        ))}
      </div>
      <p className="panel-footnote">Push, email, Telegram, SMS, scheduling, and delivery receipts are not configured in this phase.</p>
    </section>
  );

  const renderSettings = () => settingsDraft && (
    <section className="panel settings-panel">
      <PanelHeading title="Risk and display settings" action={<span className="mode-chip">DEMO PROFILE</span>} />
      <p className="panel-description">These limits are held in memory for this demo process. They are not yet persisted to a user account.</p>
      <div className="settings-grid">
        <NumberSetting label="Maximum loss per trade" value={settingsDraft.max_loss_per_trade} onChange={(value) => updateSettingsDraft("max_loss_per_trade", value)} />
        <NumberSetting label="Maximum loss per day" value={settingsDraft.max_loss_per_day} onChange={(value) => updateSettingsDraft("max_loss_per_day", value)} />
        <NumberSetting label="Maximum lots per trade" value={settingsDraft.max_lots_per_trade} onChange={(value) => updateSettingsDraft("max_lots_per_trade", value)} />
        <NumberSetting label="Maximum open positions" value={settingsDraft.max_open_positions} onChange={(value) => updateSettingsDraft("max_open_positions", value)} />
      </div>
      <label className="toggle-row"><input type="checkbox" checked={settingsDraft.notifications_enabled} onChange={(event) => updateSettingsDraft("notifications_enabled", event.target.checked)} /> Enable in-app notifications</label>
      <div className="settings-actions">
        <span className="panel-footnote">Allowed underlyings: {settingsDraft.allowed_underlyings.join(", ")}</span>
        <button className="primary-button" onClick={() => void saveSettings()} disabled={busy}>{settingsSaved ? "Saved" : busy ? "Saving…" : "Save settings"}</button>
      </div>
    </section>
  );

  const renderPage = () => {
    if (loading && !overview) return <div className="loading-state"><span className="spinner" /> Connecting to the local API…</div>;
    switch (activePage) {
      case "overview": return renderOverview();
      case "markets": return renderMarkets();
      case "watchlist": return renderWatchlist();
      case "charts": return renderChart();
      case "orders": return renderOrders();
      case "portfolio": return renderPortfolio();
      case "voice": return <VoiceConsole />;
      case "alerts": return renderAlerts();
      case "settings": return renderSettings();
    }
  };

  return (
    <div className="terminal-shell">
      <aside className="sidebar">
        <div className="brand-lockup">
          <div className="brand-mark">N</div>
          <div><strong>NIVESH</strong><small>TRADING TERMINAL</small></div>
        </div>
        <div className="sidebar-label">WORKSPACE</div>
        <nav className="side-nav" aria-label="Main navigation">
          {navigation.map((item) => (
            <button
              className={activePage === item.key ? "nav-item active" : "nav-item"}
              key={item.key}
              onClick={() => setActivePage(item.key)}
              aria-current={activePage === item.key ? "page" : undefined}
            >
              <span className="nav-mark">{item.mark}</span><span>{item.label}</span>
              {item.key === "voice" && overview && overview.signals.length > 0 && <span className="nav-count">{overview.signals.length}</span>}
            </button>
          ))}
        </nav>
        <div className="sidebar-bottom">
          <div className="account-card">
            <div className="account-avatar">D</div>
            <div><strong>Demo account</strong><small>Paper trading</small></div>
            <span className="online-dot" />
          </div>
          <div className="sidebar-legal">Market values are simulated.<br />No live orders are enabled.</div>
        </div>
      </aside>

      <div className="terminal-main">
        <header className="terminal-topbar">
          <div className="topbar-title"><span className="mobile-brand">N</span><strong>{heading}</strong><span className="topbar-divider" /><span className="connection-state"><span className={`connection-dot ${socketState}`} />{socketState === "connected" ? `Realtime connected${Object.keys(liveQuotes).length ? ` · ${Object.keys(liveQuotes).length} quotes` : ""}` : socketState === "voice" ? "Voice console" : socketState}</span></div>
          <div className="topbar-actions">
            <div className="global-search">
              <span aria-hidden="true">⌕</span>
              <input aria-label="Search instruments" value={search} onChange={(event) => setSearch(event.target.value)} onKeyDown={(event) => {
                if (event.key === "Enter" && searchResults[0]) chooseSearchResult(searchResults[0]);
                if (event.key === "Escape") { setSearch(""); setSearchResults([]); }
              }} placeholder="Search markets or instruments" />
              {search && <div className="search-results">
                {searchResults.map((item) => {
                  const symbol = item.symbol ?? item.underlying ?? "";
                  return <button key={`${symbol}-${item.security_id ?? ""}`} onClick={() => chooseSearchResult(item)}><strong>{symbol}</strong><span>{item.name ?? item.security_id ?? "Instrument master"}</span></button>;
                })}
                {searchError && <p>{searchError}</p>}
                {!searchError && searchResults.length === 0 && <p>No matching instruments in this data set.</p>}
              </div>}
            </div>
            <button className="icon-button refresh-button" aria-label="Refresh dashboard data" onClick={() => void refresh()}>↻</button>
            <span className="mode-chip">PAPER</span>
          </div>
        </header>

        {overview && <div className="ticker-bar" aria-label="Simulated market index values">
          {overview.market.indices.slice(0, 4).map((index) => <div className="ticker-item" key={index.symbol}><span>{index.symbol}</span><strong>{number.format(index.last)}</strong><PriceChange value={index.change_pct} /></div>)}
          <span className="ticker-source">DEMO FEED</span>
        </div>}

        <main className="page-content">
          <div className="page-heading">
            <div><div className="eyebrow">INDIA MARKETS <span className="eyebrow-separator">/</span> {heading.toUpperCase()}</div><h1>{activePage === "overview" ? "Your market, at a glance." : heading}</h1></div>
            <div className="page-heading-meta"><span className="data-chip">SIMULATED DATA</span><span className="last-updated">{overview ? `Updated ${new Date(overview.market.generated_at).toLocaleTimeString()}` : "Connecting…"}</span></div>
          </div>

          {error && <div className="api-notice" role="status"><span>!</span><div><strong>API notice</strong><p>{error}</p></div><button aria-label="Dismiss notice" onClick={() => setError("")}>×</button></div>}
          {health?.market_feed_enabled && <div className="feed-notice"><strong>Dhan feed: {health.market_data}</strong><span>Dashboard index cards remain simulated; Dhan quotes are available only for configured security IDs.</span></div>}

          {activePage === "watchlist" && (
            <div className="page-inline-form">
              <input aria-label="Watchlist symbol" value={watchlistInput} onChange={(event) => setWatchlistInput(event.target.value.toUpperCase())} placeholder="Symbol e.g. SBIN" />
              <button className="primary-button" onClick={() => void addWatchlistSymbol(watchlistInput)} disabled={busy || !watchlistInput.trim()}>Add to watchlist</button>
            </div>
          )}

          {renderPage()}
        </main>
      </div>
    </div>
  );
}

function PanelHeading({ title, action }: { title: string; action?: ReactNode }) {
  return <div className="panel-heading"><h2>{title}</h2>{action}</div>;
}

function StatCard({ label, value, detail, tone }: { label: string; value: string; detail: string; tone?: "positive" | "negative" }) {
  return <article className="stat-card"><span>{label}</span><strong className={tone ?? ""}>{value}</strong><small>{detail}</small></article>;
}

function SecurityTable({ rows, onSelect, onRemove }: { rows: Security[]; onSelect: (symbol: string) => void; onRemove?: (symbol: string) => void }) {
  if (rows.length === 0) return <EmptyState title="Nothing here yet" detail="Add a symbol to start building this list." />;
  return <div className="table-scroll"><table><thead><tr><th>Instrument</th><th>Last price</th><th>Change</th><th>Sector</th>{onRemove && <th />}</tr></thead><tbody>
    {rows.map((row) => <tr key={row.symbol}><td><button className="symbol-button" onClick={() => onSelect(row.symbol)}><strong>{row.symbol}</strong><small>{row.name}</small></button></td><td>{money(row.last)}</td><td>{row.change_pct == null ? "—" : <PriceChange value={row.change_pct} />}</td><td className="muted-cell">{row.sector}</td>{onRemove && <td><button className="remove-button" aria-label={`Remove ${row.symbol}`} onClick={() => onRemove(row.symbol)}>×</button></td>}</tr>)}
  </tbody></table></div>;
}

function MarketTable({ rows, onSelect }: { rows: MarketIndex[]; onSelect: (symbol: string) => void }) {
  return <div className="table-scroll"><table><thead><tr><th>Index</th><th>Last</th><th>Change</th><th>Change %</th><th>Type</th></tr></thead><tbody>
    {rows.map((row) => <tr key={row.symbol}><td><button className="symbol-button" onClick={() => onSelect(row.symbol)}><strong>{row.symbol}</strong></button></td><td>{number.format(row.last)}</td><td className={row.change >= 0 ? "positive" : "negative"}>{row.change > 0 ? "+" : ""}{number.format(row.change)}</td><td><PriceChange value={row.change_pct} /></td><td className="muted-cell">{row.kind}</td></tr>)}
  </tbody></table></div>;
}

function NumberSetting({ label, value, onChange }: { label: string; value: number; onChange: (value: number) => void }) {
  return <label className="setting-field">{label}<input type="number" min="1" value={value} onChange={(event) => onChange(Number(event.target.value))} /></label>;
}

function EmptyState({ title, detail, action }: { title: string; detail: string; action?: ReactNode }) {
  return <div className="empty-state"><div className="empty-state-mark">—</div><strong>{title}</strong><p>{detail}</p>{action}</div>;
}

export default App;
