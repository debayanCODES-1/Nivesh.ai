import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from "react";
import DemoAuth, { type DemoUser } from "./DemoAuth";
import VoiceConsole from "./VoiceConsole";
import { apiRequest, websocketEndpoint } from "./api";
import {
  captureVoiceInput,
  parseVoiceTradeIntent,
  speakAssistantReply,
  type DemoStockTrade,
} from "./voiceAssistant";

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

type InstrumentDetail = Security & {
  source: string;
  simulated: boolean;
  generated_at: string;
};

type OptionChainRow = {
  strike: number;
  call_ltp: number;
  call_oi: number;
  call_iv: number;
  put_ltp: number;
  put_oi: number;
  put_iv: number;
};

type OptionChain = {
  underlying: string;
  source: string;
  simulated: boolean;
  generated_at: string;
  rows: OptionChainRow[];
};

type JournalEntry = {
  id: string;
  title: string;
  note: string;
  tags: string[];
  created_at: string;
};

type ReportSummary = {
  source: string;
  simulated: boolean;
  generated_at: string;
  currency: string;
  net_value: number;
  invested: number;
  unrealized_pnl: number;
  day_pnl: number;
  holdings: Holding[];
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
    symbol?: string;
    side?: string;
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
  assistant_enabled: boolean;
  assistant_status: "ready" | "auth_required" | "provider_not_configured";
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
  | "explore"
  | "instrument"
  | "derivatives"
  | "watchlist"
  | "charts"
  | "orders"
  | "portfolio"
  | "journal"
  | "reports"
  | "voice"
  | "alerts"
  | "help"
  | "settings";

type PageItem = { key: PageKey; label: string; mark: string };
type ThemePreference = "system" | "dark" | "light";
type AssistantMessage = { id: string; role: "user" | "assistant"; text: string };

const navigation: PageItem[] = [
  { key: "overview", label: "Overview", mark: "OV" },
  { key: "markets", label: "Markets", mark: "MK" },
  { key: "explore", label: "Explore", mark: "EX" },
  { key: "instrument", label: "Instrument", mark: "IN" },
  { key: "derivatives", label: "Derivatives", mark: "DV" },
  { key: "watchlist", label: "Watchlists", mark: "WL" },
  { key: "charts", label: "Charts", mark: "CH" },
  { key: "orders", label: "Orders", mark: "OR" },
  { key: "portfolio", label: "Portfolio", mark: "PF" },
  { key: "journal", label: "Journal", mark: "JN" },
  { key: "reports", label: "Reports", mark: "RP" },
  { key: "voice", label: "Voice console", mark: "VC" },
  { key: "alerts", label: "Alerts", mark: "AL" },
  { key: "help", label: "Help & legal", mark: "HL" },
  { key: "settings", label: "Settings", mark: "ST" },
];

const inr = new Intl.NumberFormat("en-IN", {
  style: "currency",
  currency: "INR",
  maximumFractionDigits: 2,
});
const number = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 2 });
const themeStorageKey = "nivesh.theme";
const demoSessionKey = "nivesh.demo-profile";

function initialDemoUser(): DemoUser | null {
  try {
    const stored = window.sessionStorage.getItem(demoSessionKey)
      ?? window.localStorage.getItem(demoSessionKey);
    if (!stored) return null;
    const parsed: unknown = JSON.parse(stored);
    if (
      typeof parsed === "object"
      && parsed !== null
      && "name" in parsed
      && "email" in parsed
      && typeof parsed.name === "string"
      && typeof parsed.email === "string"
    ) {
      return { name: parsed.name, email: parsed.email };
    }
  } catch {
    return null;
  }
  return null;
}

function initialThemePreference(): ThemePreference {
  try {
    const saved = window.localStorage.getItem(themeStorageKey);
    return saved === "dark" || saved === "light" ? saved : "system";
  } catch {
    return "system";
  }
}

function localAssistantReply(message: string, assistantStatus: TerminalHealth["assistant_status"] | undefined): string {
  const query = message.toLowerCase();
  if (query.includes("voice") || query.includes("speak") || query.includes("trade")) {
    return "Use the voice button in this chat to ask a question or request a paper stock order. Stock orders use synthetic prices and need separate confirmation; nothing is sent to a broker.";
  }
  if (query.includes("paper") || query.includes("live")) {
    return "This workspace is paper-only. No live brokerage orders can be placed here, and displayed portfolio and market fixtures are labeled as simulated.";
  }
  if (query.includes("chart") || query.includes("market")) {
    return "Charts and market snapshots in this demo use synthetic fixtures unless a source is explicitly identified. Check the source and freshness labels before relying on a value.";
  }
  if (query.includes("risk") || query.includes("setting")) {
    return "Risk limits are available on the Settings page. Demo changes are temporary and reset when this browser session or the demo server restarts.";
  }
  if (assistantStatus === "auth_required") {
    return "AI chat is disabled until authenticated sessions are implemented. No message was sent to an AI provider.";
  }
  return "The AI assistant provider is not configured in this environment, so I can only answer basic product-help questions here. I can't provide buy/sell recommendations.";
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
  const [demoUser, setDemoUser] = useState<DemoUser | null>(initialDemoUser);
  const [authError, setAuthError] = useState("");
  const [themePreference, setThemePreference] = useState<ThemePreference>(initialThemePreference);
  const [systemTheme, setSystemTheme] = useState<"dark" | "light">(
    () => window.matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark",
  );
  const [assistantOpen, setAssistantOpen] = useState(false);
  const [assistantDraft, setAssistantDraft] = useState("");
  const [assistantSending, setAssistantSending] = useState(false);
  const assistantInputRef = useRef<HTMLInputElement>(null);
  const [assistantMessages, setAssistantMessages] = useState<AssistantMessage[]>([
    {
      id: "welcome",
      role: "assistant",
      text: "Hi! Ask about the demo workspace, or request a paper stock trade such as “buy 2 shares of TCS.” Every order needs your explicit confirmation.",
    },
  ]);
  const [pendingVoiceTrade, setPendingVoiceTrade] = useState<DemoStockTrade | null>(null);
  const [awaitingTradeQuantity, setAwaitingTradeQuantity] = useState<Omit<DemoStockTrade, "quantity"> | null>(null);
  const [voiceListening, setVoiceListening] = useState(false);
  const [voiceStatus, setVoiceStatus] = useState("");
  const [assistantVoiceLanguage, setAssistantVoiceLanguage] = useState("en-IN");
  const [overview, setOverview] = useState<TerminalOverview | null>(null);
  const [instrumentDetail, setInstrumentDetail] = useState<InstrumentDetail | null>(null);
  const [instrumentLoading, setInstrumentLoading] = useState(false);
  const [optionChain, setOptionChain] = useState<OptionChain | null>(null);
  const [optionChainLoading, setOptionChainLoading] = useState(false);
  const [optionUnderlying, setOptionUnderlying] = useState("NIFTY");
  const [payoffType, setPayoffType] = useState<"call" | "put">("call");
  const [payoffStrike, setPayoffStrike] = useState("26100");
  const [payoffPremium, setPayoffPremium] = useState("198");
  const [payoffUnits, setPayoffUnits] = useState("1");
  const [payoffScenario, setPayoffScenario] = useState("26300");
  const [journalEntries, setJournalEntries] = useState<JournalEntry[]>([]);
  const [journalTitle, setJournalTitle] = useState("");
  const [journalNote, setJournalNote] = useState("");
  const [journalTags, setJournalTags] = useState("");
  const [journalSaving, setJournalSaving] = useState(false);
  const [reportSummary, setReportSummary] = useState<ReportSummary | null>(null);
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
  const [exploreSector, setExploreSector] = useState("all");
  const [exploreDirection, setExploreDirection] = useState("all");
  const [minimumChange, setMinimumChange] = useState("0");
  const [candles, setCandles] = useState<Candle[]>([]);
  const [chartSource, setChartSource] = useState("DEMO");
  const [showMovingAverage, setShowMovingAverage] = useState(true);
  const [settingsDraft, setSettingsDraft] = useState<TerminalSettings | null>(null);
  const [settingsDirty, setSettingsDirty] = useState(false);
  const [settingsSaved, setSettingsSaved] = useState(false);
  const [busy, setBusy] = useState(false);
  const resolvedTheme = themePreference === "system" ? systemTheme : themePreference;
  const exploredSecurities = useMemo(() => {
    const parsedMinimum = Number(minimumChange);
    const minimum = Number.isFinite(parsedMinimum) ? Math.max(parsedMinimum, 0) : 0;
    return (overview?.market.movers ?? []).filter((security) => {
      const directionMatches = exploreDirection === "all"
        || (exploreDirection === "up" && (security.change_pct ?? 0) > 0)
        || (exploreDirection === "down" && (security.change_pct ?? 0) < 0);
      return directionMatches
        && (exploreSector === "all" || security.sector === exploreSector)
        && Math.abs(security.change_pct ?? 0) >= (Number.isFinite(minimum) ? minimum : 0);
    });
  }, [exploreDirection, exploreSector, minimumChange, overview]);
  const pendingTradeSecurity = pendingVoiceTrade
    ? overview?.market.movers.find((security) => security.symbol === pendingVoiceTrade.symbol)
    : undefined;
  const pendingTradeHolding = pendingVoiceTrade
    ? overview?.portfolio.holdings.find((holding) => holding.symbol === pendingVoiceTrade.symbol)
    : undefined;
  const pendingTradeFitsDemo = Boolean(
    pendingVoiceTrade
    && pendingTradeSecurity
    && (pendingVoiceTrade.side === "BUY"
      ? pendingTradeSecurity.last !== null
        && pendingTradeSecurity.last * pendingVoiceTrade.quantity <= (overview?.portfolio.available_funds ?? 0)
      : (pendingTradeHolding?.quantity ?? 0) >= pendingVoiceTrade.quantity),
  );

  useEffect(() => {
    try {
      window.localStorage.setItem(themeStorageKey, themePreference);
    } catch {
      setError("Theme preference could not be saved in this browser.");
    }
    if (themePreference !== "system") return;
    const preference = window.matchMedia("(prefers-color-scheme: light)");
    const updateTheme = () => setSystemTheme(preference.matches ? "light" : "dark");
    updateTheme();
    preference.addEventListener("change", updateTheme);
    return () => preference.removeEventListener("change", updateTheme);
  }, [themePreference]);

  useEffect(() => {
    const themeColor = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
    themeColor?.setAttribute("content", resolvedTheme === "light" ? "#f4f6f3" : "#111817");
  }, [resolvedTheme]);

  useEffect(() => {
    if (!assistantOpen) return;
    assistantInputRef.current?.focus();
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setAssistantOpen(false);
    };
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [assistantOpen]);

  const refresh = useCallback(async () => {
    try {
      const [nextOverview, nextSettings, nextHealth] = await Promise.all([
        apiRequest<TerminalOverview>("/api/terminal/overview"),
        apiRequest<TerminalSettings>("/api/terminal/settings"),
        apiRequest<TerminalHealth>("/api/terminal/health"),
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
      const endpoint = websocketEndpoint();
      if (!endpoint) {
        setSocketState("demo mode");
        return;
      }
      socket = new WebSocket(endpoint);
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
      void apiRequest<{ instruments: SearchInstrument[] }>(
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
    void apiRequest<{ source: string; candles: Candle[] }>(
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

  useEffect(() => {
    if (activePage !== "instrument") return;
    let cancelled = false;
    setInstrumentDetail(null);
    setInstrumentLoading(true);
    void apiRequest<InstrumentDetail>(`/api/terminal/instruments/${encodeURIComponent(selectedSymbol)}`)
      .then((result) => {
        if (!cancelled) setInstrumentDetail(result);
      })
      .catch((issue: unknown) => {
        if (!cancelled) {
          setInstrumentDetail(null);
          setError(issue instanceof Error ? issue.message : "Could not load instrument details.");
        }
      })
      .finally(() => {
        if (!cancelled) setInstrumentLoading(false);
      });
    return () => { cancelled = true; };
  }, [activePage, selectedSymbol]);

  useEffect(() => {
    if (activePage !== "derivatives") return;
    let cancelled = false;
    setOptionChain(null);
    setOptionChainLoading(true);
    void apiRequest<OptionChain>(`/api/terminal/derivatives?underlying=${encodeURIComponent(optionUnderlying)}`)
      .then((result) => {
        if (!cancelled) setOptionChain(result);
      })
      .catch((issue: unknown) => {
        if (!cancelled) {
          setOptionChain(null);
          setError(issue instanceof Error ? issue.message : "Could not load the option-chain fixture.");
        }
      })
      .finally(() => {
        if (!cancelled) setOptionChainLoading(false);
      });
    return () => { cancelled = true; };
  }, [activePage, optionUnderlying]);

  useEffect(() => {
    if (activePage !== "journal") return;
    void apiRequest<{ entries: JournalEntry[] }>("/api/terminal/journal")
      .then((result) => setJournalEntries(result.entries))
      .catch((issue: unknown) => setError(issue instanceof Error ? issue.message : "Could not load journal entries."));
  }, [activePage]);

  useEffect(() => {
    if (activePage !== "reports") return;
    void apiRequest<ReportSummary>("/api/terminal/reports/summary")
      .then(setReportSummary)
      .catch((issue: unknown) => setError(issue instanceof Error ? issue.message : "Could not load report summary."));
  }, [activePage]);

  const heading = useMemo(
    () => navigation.find((item) => item.key === activePage)?.label ?? "Overview",
    [activePage],
  );

  const addWatchlistSymbol = async (symbol: string) => {
    const normalized = symbol.trim().toUpperCase();
    if (!normalized) return;
    setBusy(true);
    try {
      const next = await apiRequest<Security[]>("/api/terminal/watchlist", {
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
      const next = await apiRequest<Security[]>(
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
      const next = await apiRequest<TerminalSettings>("/api/terminal/settings", {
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

  const saveJournalEntry = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setJournalSaving(true);
    setError("");
    try {
      const result = await apiRequest<{ entry: JournalEntry }>("/api/terminal/journal", {
        method: "POST",
        body: JSON.stringify({
          title: journalTitle,
          note: journalNote,
          tags: journalTags.split(",").map((tag) => tag.trim()).filter(Boolean),
        }),
      });
      setJournalEntries((current) => [result.entry, ...current]);
      setJournalTitle("");
      setJournalNote("");
      setJournalTags("");
    } catch (issue) {
      setError(issue instanceof Error ? issue.message : "Could not save journal entry.");
    } finally {
      setJournalSaving(false);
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
    setActivePage("instrument");
  };

  const appendAssistantMessage = (text: string, speak = false) => {
    setAssistantMessages((current) => [
      ...current,
      { id: `${Date.now()}-${current.length}-assistant`, role: "assistant", text },
    ]);
    if (speak) speakAssistantReply(text, assistantVoiceLanguage);
  };

  const confirmVoiceTrade = async (speak = false) => {
    if (!pendingVoiceTrade || assistantSending) return;
    const trade = pendingVoiceTrade;
    setAssistantSending(true);
    setVoiceStatus("Confirming demo paper order…");
    try {
      const order = await apiRequest<TerminalOverview["orders"][number]>(
        "/api/terminal/demo-orders",
        {
          method: "POST",
          body: JSON.stringify({ ...trade, confirm: true }),
        },
      );
      setPendingVoiceTrade(null);
      setAwaitingTradeQuantity(null);
      const response = `${trade.side} ${order.quantity} shares of ${trade.symbol} simulated at ${money(order.average_price)}. No broker order was sent.`;
      appendAssistantMessage(response, speak);
      setVoiceStatus("Paper order simulated.");
      await refresh();
    } catch (issue) {
      const message = issue instanceof Error ? issue.message : "Could not simulate this paper order.";
      appendAssistantMessage(`Order not placed: ${message}`);
      setVoiceStatus("Order was not placed.");
    } finally {
      setAssistantSending(false);
    }
  };

  const sendAssistantMessage = async (message: string, fromVoice = false) => {
    const normalized = message.trim();
    if (!normalized || assistantSending) return;
    const now = Date.now();
    setAssistantMessages((current) => [...current, { id: `${now}-user`, role: "user", text: normalized }]);
    setAssistantDraft("");
    setVoiceStatus(fromVoice ? "Thinking…" : "");

    if (pendingVoiceTrade) {
      const controlPhrase = normalized.toLowerCase().replace(/[.!?]+$/, "").trim();
      if (/^(confirm|confirm demo order|confirm paper order)$/.test(controlPhrase)) {
        void confirmVoiceTrade(fromVoice);
        return;
      }
      if (/^(cancel|cancel order|cancel demo order|reject|reject order)$/.test(controlPhrase)) {
        setPendingVoiceTrade(null);
        appendAssistantMessage("Demo order cancelled. Nothing was placed.", fromVoice);
        setVoiceStatus("");
        return;
      }
      appendAssistantMessage("There is a demo order waiting for your confirmation. Say “confirm demo order,” tap Confirm, or cancel it first.", fromVoice);
      return;
    }

    if (awaitingTradeQuantity) {
      const quantityMatch = /^(\d+)(?:\s+shares?)?$/i.exec(normalized);
      if (quantityMatch) {
        const quantity = Number(quantityMatch[1]);
        if (quantity < 1 || quantity > 1000) {
          appendAssistantMessage("Demo orders require a whole-share quantity from 1 to 1,000.");
          return;
        }
        setPendingVoiceTrade({ ...awaitingTradeQuantity, quantity });
        setAwaitingTradeQuantity(null);
        const summary = `Review: ${awaitingTradeQuantity.side} ${quantity} shares of ${awaitingTradeQuantity.symbol}. This is a synthetic paper-trade preview only. Tap Confirm demo order or say “confirm demo order” to simulate it; no broker order will be sent.`;
        appendAssistantMessage(summary, fromVoice);
        setVoiceStatus("Demo order ready for your explicit confirmation.");
        return;
      }
    }

    const parsedTrade = parseVoiceTradeIntent(normalized);
    if (parsedTrade?.kind === "incomplete") {
      setAwaitingTradeQuantity(parsedTrade.trade);
      appendAssistantMessage(parsedTrade.message, fromVoice);
      setVoiceStatus("");
      return;
    }
    if (parsedTrade?.kind === "unrecognized") {
      appendAssistantMessage(parsedTrade.message, fromVoice);
      setVoiceStatus("");
      return;
    }
    if (parsedTrade?.kind === "trade") {
      setPendingVoiceTrade(parsedTrade.trade);
      const summary = `Review: ${parsedTrade.trade.side} ${parsedTrade.trade.quantity} shares of ${parsedTrade.trade.symbol}. This is a synthetic paper-trade preview only. Tap Confirm demo order or say “confirm demo order” to simulate it; no broker order will be sent.`;
      appendAssistantMessage(summary, fromVoice);
      setVoiceStatus("Demo order ready for your explicit confirmation.");
      return;
    }

    if (!health?.assistant_enabled) {
      const response = localAssistantReply(normalized, health?.assistant_status);
      appendAssistantMessage(response, fromVoice);
      setVoiceStatus("");
      return;
    }
    setAssistantSending(true);
    try {
      const result = await apiRequest<{ answer: string }>("/api/assistant/chat", {
        method: "POST",
        body: JSON.stringify({ message: normalized }),
      });
      appendAssistantMessage(result.answer, fromVoice);
      setVoiceStatus("");
    } catch (issue) {
      appendAssistantMessage(issue instanceof Error
        ? `Assistant request failed: ${issue.message}`
        : "Assistant request failed.", fromVoice);
      setVoiceStatus("");
    } finally {
      setAssistantSending(false);
    }
  };

  const submitAssistantMessage = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    void sendAssistantMessage(assistantDraft);
  };

  const startAssistantVoiceInput = async () => {
    if (voiceListening || assistantSending) return;
    setVoiceListening(true);
    setVoiceStatus("Listening…");
    try {
      const transcript = await captureVoiceInput(assistantVoiceLanguage);
      setVoiceStatus(`Heard: “${transcript}”`);
      await sendAssistantMessage(transcript, true);
    } catch (issue) {
      setVoiceStatus(issue instanceof Error ? issue.message : "Voice input failed.");
    } finally {
      setVoiceListening(false);
    }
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

  const renderExplore = () => (
    <section className="panel">
      <PanelHeading title="Rule-based market screener" action={<span className="data-chip">SIMULATED DATA</span>} />
      <p className="panel-description">Filter the available demo movers using transparent rules. This is not a forecast or investment recommendation.</p>
      <div className="screener-controls">
        <label>Sector
          <select value={exploreSector} onChange={(event) => setExploreSector(event.target.value)}>
            <option value="all">All sectors</option>
            {[...new Set((overview?.market.movers ?? []).map((security) => security.sector))].sort().map((sector) => (
              <option value={sector} key={sector}>{sector}</option>
            ))}
          </select>
        </label>
        <label>Move
          <select value={exploreDirection} onChange={(event) => setExploreDirection(event.target.value)}>
            <option value="all">Any direction</option>
            <option value="up">Positive</option>
            <option value="down">Negative</option>
          </select>
        </label>
        <label>Minimum absolute change %
          <input type="number" min="0" step="0.1" value={minimumChange} onChange={(event) => setMinimumChange(event.target.value)} />
        </label>
      </div>
      <SecurityTable
        rows={exploredSecurities}
        onSelect={(symbol) => { setSelectedSymbol(symbol); setActivePage("instrument"); }}
      />
      <p className="panel-footnote">Source: synthetic demo snapshot. Results are descriptive only and do not imply a trade signal.</p>
    </section>
  );

  const renderInstrument = () => (
    <section className="panel instrument-detail">
      {instrumentDetail ? (
        <>
          <PanelHeading
            title={instrumentDetail.name}
            action={<span className="data-chip">{instrumentDetail.source} · SIMULATED</span>}
          />
          <div className="instrument-quote">
            <strong>{money(instrumentDetail.last)}</strong>
            {instrumentDetail.change_pct == null
              ? <span className="muted-caption">Change unavailable</span>
              : <PriceChange value={instrumentDetail.change_pct} />}
          </div>
          <dl className="instrument-facts">
            <div><dt>Symbol</dt><dd>{instrumentDetail.symbol}</dd></div>
            <div><dt>Sector / type</dt><dd>{instrumentDetail.sector}</dd></div>
            <div><dt>Data source</dt><dd>{instrumentDetail.source} · synthetic</dd></div>
            <div><dt>Snapshot time</dt><dd>{new Date(instrumentDetail.generated_at).toLocaleString()}</dd></div>
          </dl>
          <div className="instrument-actions">
            <button className="primary-button" onClick={() => setActivePage("charts")}>Open chart</button>
            <button
              className="secondary-button"
              onClick={() => void addWatchlistSymbol(instrumentDetail.symbol)}
              disabled={busy || instrumentDetail.sector === "INDEX" || instrumentDetail.sector === "VOLATILITY"}
            >
              {instrumentDetail.sector === "INDEX" || instrumentDetail.sector === "VOLATILITY" ? "Index view only" : "Add to watchlist"}
            </button>
          </div>
          <p className="panel-footnote">Licensed fundamentals, news, corporate actions, and live quotes are not connected in this demo.</p>
        </>
      ) : instrumentLoading ? (
        <div className="loading-state"><span className="spinner" /> Loading instrument details…</div>
      ) : (
        <EmptyState title="Instrument details unavailable" detail="This instrument is not in the demo data set. No substitute or live value is shown." />
      )}
    </section>
  );

  const renderDerivatives = () => {
    const strike = Number(payoffStrike);
    const premium = Number(payoffPremium);
    const units = Number(payoffUnits);
    const scenario = Number(payoffScenario);
    const validScenario = [strike, premium, units, scenario].every(Number.isFinite)
      && strike > 0 && premium >= 0 && units > 0 && scenario >= 0;
    const payoff = validScenario
      ? ((payoffType === "call" ? Math.max(scenario - strike, 0) : Math.max(strike - scenario, 0)) - premium) * units
      : null;
    return (
      <>
        <section className="panel">
          <PanelHeading
            title={`${optionUnderlying} option chain`}
            action={<span className="data-chip">SYNTHETIC FIXTURE</span>}
          />
          <p className="panel-description">Illustrative values only. This is not an exchange feed, trading signal, or recommendation.</p>
          <label className="underlying-select">Underlying
            <select value={optionUnderlying} onChange={(event) => setOptionUnderlying(event.target.value)}>
              <option value="NIFTY">NIFTY</option>
              <option value="BANKNIFTY">BANKNIFTY</option>
              <option value="FINNIFTY">FINNIFTY</option>
            </select>
          </label>
          {optionChainLoading ? <div className="loading-state"><span className="spinner" /> Loading demo chain…</div>
            : optionChain ? (
              <>
                <div className="table-scroll"><table className="option-chain-table">
                  <thead><tr><th colSpan={3}>CALL · DEMO</th><th>Strike</th><th colSpan={3}>PUT · DEMO</th></tr>
                    <tr><th>LTP</th><th>OI</th><th>IV</th><th>Price</th><th>IV</th><th>OI</th><th>LTP</th></tr></thead>
                  <tbody>{optionChain.rows.map((row) => (
                    <tr key={row.strike}>
                      <td>{money(row.call_ltp)}</td><td>{number.format(row.call_oi)}</td><td>{row.call_iv.toFixed(1)}%</td>
                      <th>{number.format(row.strike)}</th>
                      <td>{row.put_iv.toFixed(1)}%</td><td>{number.format(row.put_oi)}</td><td>{money(row.put_ltp)}</td>
                    </tr>
                  ))}</tbody>
                </table></div>
                <p className="panel-footnote">Source: {optionChain.source}; generated {new Date(optionChain.generated_at).toLocaleTimeString()}. Live option-chain data is unavailable.</p>
              </>
            ) : <EmptyState title="Demo option chain unavailable" detail="No synthetic chain is available for this underlying." />}
        </section>
        <section className="panel panel-spaced payoff-panel">
          <PanelHeading title="User-defined hypothetical expiry payoff" action={<span className="muted-caption">Illustration only</span>} />
          <p className="panel-description">Explore a payoff from values you enter. This calculator does not select or recommend a strategy and excludes fees, taxes, and lot multipliers.</p>
          <div className="payoff-controls">
            <label>Option type<select value={payoffType} onChange={(event) => setPayoffType(event.target.value === "put" ? "put" : "call")}><option value="call">Call</option><option value="put">Put</option></select></label>
            <label>Strike<input type="number" min="0" value={payoffStrike} onChange={(event) => setPayoffStrike(event.target.value)} /></label>
            <label>Premium per unit<input type="number" min="0" value={payoffPremium} onChange={(event) => setPayoffPremium(event.target.value)} /></label>
            <label>Units<input type="number" min="1" value={payoffUnits} onChange={(event) => setPayoffUnits(event.target.value)} /></label>
            <label>Expiry scenario<input type="number" min="0" value={payoffScenario} onChange={(event) => setPayoffScenario(event.target.value)} /></label>
          </div>
          <div className={`payoff-result ${payoff == null ? "" : payoff >= 0 ? "positive" : "negative"}`}>
            <span>Hypothetical gross payoff</span><strong>{payoff == null ? "Enter valid values" : money(payoff)}</strong>
          </div>
        </section>
      </>
    );
  };

  const renderJournal = () => (
    <>
      <section className="panel journal-panel">
        <PanelHeading title="Trade journal" action={<span className="data-chip">LOCAL DEMO</span>} />
        <p className="panel-description">Add private reflections or notes. Demo entries are temporary and reset when this browser session or the demo server restarts.</p>
        <form className="journal-form" onSubmit={(event) => void saveJournalEntry(event)}>
          <label>Entry title<input required maxLength={120} value={journalTitle} onChange={(event) => setJournalTitle(event.target.value)} placeholder="What would you like to remember?" /></label>
          <label>Notes<textarea required maxLength={2000} rows={4} value={journalNote} onChange={(event) => setJournalNote(event.target.value)} placeholder="Record your own context or process notes." /></label>
          <label>Tags<input value={journalTags} onChange={(event) => setJournalTags(event.target.value)} placeholder="e.g. review, paper-trade" /></label>
          <button className="primary-button" disabled={journalSaving || !journalTitle.trim() || !journalNote.trim()}>
            {journalSaving ? "Saving…" : "Save note"}
          </button>
        </form>
      </section>
      <section className="panel panel-spaced">
        <PanelHeading title="Recent notes" action={<span className="muted-caption">{journalEntries.length} entries</span>} />
        {journalEntries.length ? <div className="journal-list">
          {journalEntries.map((entry) => (
            <article className="journal-entry" key={entry.id}>
              <div className="journal-entry-heading"><strong>{entry.title}</strong><time>{new Date(entry.created_at).toLocaleString()}</time></div>
              <p>{entry.note}</p>
              {entry.tags.length > 0 && <div className="journal-tags">{entry.tags.map((tag) => <span key={tag}>{tag}</span>)}</div>}
            </article>
          ))}
        </div> : <EmptyState title="No journal notes yet" detail="Your notes will appear here after you save them." />}
      </section>
    </>
  );

  const renderReports = () => reportSummary && (
    <>
      <div className="stat-grid">
        <StatCard label="Demo portfolio value" value={money(reportSummary.net_value)} detail="Synthetic portfolio fixture" />
        <StatCard label="Unrealized P&L" value={money(reportSummary.unrealized_pnl)} detail="Illustrative holdings only" tone={reportSummary.unrealized_pnl >= 0 ? "positive" : "negative"} />
        <StatCard label="Day P&L" value={money(reportSummary.day_pnl)} detail="Synthetic session figure" tone={reportSummary.day_pnl >= 0 ? "positive" : "negative"} />
        <StatCard label="Invested" value={money(reportSummary.invested)} detail="Synthetic cost basis" />
      </div>
      <section className="panel">
        <PanelHeading title="Holding contribution" action={<span className="data-chip">{reportSummary.source} · SIMULATED</span>} />
        <p className="panel-description">Bars show each sample holding's unrealized P&L relative to the largest absolute holding P&L. They are not a performance forecast.</p>
        <div className="report-holdings">
          {reportSummary.holdings.map((holding) => {
            const maximum = Math.max(...reportSummary.holdings.map((item) => Math.abs(item.pnl)), 1);
            return <div className="report-row" key={holding.symbol}>
              <div><strong>{holding.symbol}</strong><span>{money(holding.pnl)}</span></div>
              <div className="report-track" aria-label={`${holding.symbol} synthetic P&L`}>
                <span className={holding.pnl >= 0 ? "positive-bar" : "negative-bar"} style={{ width: `${Math.max(Math.abs(holding.pnl) / maximum * 100, 4)}%` }} />
              </div>
            </div>;
          })}
        </div>
        <p className="panel-footnote">Generated {new Date(reportSummary.generated_at).toLocaleString()}. This report is based only on synthetic demo holdings; there is no linked brokerage statement or realized-performance history.</p>
      </section>
    </>
  );

  const renderHelp = () => (
    <div className="help-grid">
      <section className="panel">
        <PanelHeading title="Voice-first trading" />
        <p>Use Voice Console to capture your own explicit order request. The app parses a draft, reads its details aloud, and waits for a separate spoken confirmation. Invalid, stale, or ambiguous requests are not submitted.</p>
        <button className="primary-button" onClick={() => setActivePage("voice")}>Open Voice Console</button>
      </section>
      <section className="panel">
        <PanelHeading title="Paper mode and data" />
        <p>Orders are simulated. Market, portfolio, option-chain, and report figures labeled DEMO or SIMULATED are synthetic fixtures, not exchange or brokerage data.</p>
        <p>Live trading is disabled. A configured market feed does not turn synthetic dashboard values into live data.</p>
      </section>
      <section className="panel">
        <PanelHeading title="Risk and limitations" />
        <p>Voice recognition can mishear instrument names or quantities. Review every field and the spoken readback before confirming. The kill switch blocks new paper orders.</p>
        <p>This product does not generate trade recommendations. Market-data rights, broker integration, account security, and legal approvals are required before production use.</p>
      </section>
      <section className="panel">
        <PanelHeading title="Privacy and providers" />
        <p>Browser speech recognition may process microphone audio under the browser provider's terms. Wispr Flow can dictate into the chat text field using its normal keyboard-input workflow; a direct Wispr Flow API is not configured.</p>
        <p>Voice-chat questions are sent to the configured assistant only when enabled. Order commands are parsed locally and only sent to the synthetic demo-order endpoint after confirmation.</p>
        <p>When configured, the assistant sends only the message you type to its configured provider. Do not enter secrets or sensitive personal information.</p>
      </section>
    </div>
  );

  const renderWatchlist = () => overview && (
    <section className="panel">
      <PanelHeading title="Watchlist" action={<span className="muted-caption">{overview.watchlist.length} symbols</span>} />
      <SecurityTable
        rows={overview.watchlist}
        onSelect={(symbol) => { setSelectedSymbol(symbol); setActivePage("charts"); }}
        onRemove={(symbol) => void removeWatchlistSymbol(symbol)}
      />
      <p className="panel-footnote">Demo watchlist changes are temporary and reset when this browser session or the demo server restarts.</p>
    </section>
  );

  const renderChart = () => {
    const minimum = Math.min(...candles.map((candle) => candle.low));
    const maximum = Math.max(...candles.map((candle) => candle.high));
    const span = Math.max(maximum - minimum, 0.01);
    const chartY = (price: number) => 215 - ((price - minimum) / span) * 185;
    const candleStep = 860 / Math.max(candles.length, 1);
    const volumeMaximum = Math.max(...candles.map((candle) => candle.volume), 1);
    const averagePoints = candles.flatMap((candle, index) => {
      if (index < 19) return [];
      const average = candles
        .slice(index - 19, index + 1)
        .reduce((sum, item) => sum + item.close, 0) / 20;
      return [`${20 + (index + 0.5) * candleStep},${chartY(average)}`];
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
          <div className="chart-controls">
            <button
              type="button"
              className="chart-toggle"
              aria-pressed={showMovingAverage}
              onClick={() => setShowMovingAverage((visible) => !visible)}
            >
              SMA 20 {showMovingAverage ? "ON" : "OFF"}
            </button>
            <span className="muted-caption">Synthetic OHLCV · not live data</span>
          </div>
        </div>
        {candles.length > 0 ? (
          <>
            <div className="chart-canvas">
              <svg viewBox="0 0 900 300" role="img" aria-label={`Synthetic five-minute ${selectedSymbol} candlestick chart with volume`}>
              {[30, 76, 122, 168, 215].map((y) => <line key={y} x1="20" x2="880" y1={y} y2={y} className="chart-gridline" />)}
              {candles.map((candle, index) => {
                const x = 20 + (index + 0.5) * candleStep;
                const rising = candle.close >= candle.open;
                const bodyTop = Math.min(chartY(candle.open), chartY(candle.close));
                const bodyHeight = Math.max(Math.abs(chartY(candle.open) - chartY(candle.close)), 1.5);
                return (
                  <g key={`${candle.time}-${index}`}>
                    <line
                      x1={x}
                      x2={x}
                      y1={chartY(candle.high)}
                      y2={chartY(candle.low)}
                      stroke={rising ? "#34d399" : "#fb7185"}
                      strokeWidth="1.25"
                    />
                    <rect
                      x={x - Math.max(candleStep * 0.32, 1)}
                      y={bodyTop}
                      width={Math.max(candleStep * 0.64, 1.5)}
                      height={bodyHeight}
                      rx="1"
                      fill={rising ? "none" : "#fb7185"}
                      stroke={rising ? "#34d399" : "none"}
                      strokeWidth="1.25"
                    />
                    <rect
                      x={x - Math.max(candleStep * 0.32, 1)}
                      y={240 - (candle.volume / volumeMaximum) * 24}
                      width={Math.max(candleStep * 0.64, 1.5)}
                      height={(candle.volume / volumeMaximum) * 24}
                      fill={rising ? "#34d399" : "#fb7185"}
                      opacity=".48"
                    />
                  </g>
                );
              })}
              {showMovingAverage && averagePoints && (
                <polyline
                  points={averagePoints}
                  fill="none"
                  stroke="#38bdf8"
                  strokeWidth="2"
                  strokeLinejoin="round"
                  strokeLinecap="round"
                  className="chart-average"
                />
              )}
              <line x1="20" x2="880" y1="242" y2="242" className="chart-gridline" />
              <text x="20" y="286" className="chart-axis-label">VOLUME</text>
              </svg>
            </div>
            <div className="chart-legend" aria-label="Chart legend">
              <span><i className="legend-up" />Up candle</span>
              <span><i className="legend-down" />Down candle</span>
              {showMovingAverage && <span><i className="legend-average" />SMA 20</span>}
              <span><i className="legend-volume" />Volume</span>
            </div>
          </>
        ) : (
          <div className="empty-chart">No demo candle series exists for this instrument. Configure a licensed provider for real chart data.</div>
        )}
        <div className="chart-footnote">SMA 20 is calculated from the displayed synthetic closes. Candles and volume are illustrative only; drawings, replay, and licensed live history are unavailable.</div>
      </section>
    );
  };

  const renderOrders = () => overview && (
    <section className="panel">
      <PanelHeading title="Order book" action={<span className="mode-chip">PAPER ONLY</span>} />
      {overview.orders.length > 0 ? (
        <div className="table-scroll"><table><thead><tr><th>Order ID</th><th>Instrument</th><th>Side</th><th>Status</th><th>Quantity</th><th>Average price</th><th>Details</th></tr></thead><tbody>
          {overview.orders.map((order) => <tr key={order.order_id}><td className="mono">{order.order_id.slice(0, 10)}</td><td>{order.symbol ?? "Option signal"}</td><td>{order.side ?? "—"}</td><td>{order.status}</td><td>{order.quantity}</td><td>{money(order.average_price)}</td><td>{order.message}</td></tr>)}
        </tbody></table></div>
      ) : (
        <EmptyState title="No paper orders yet" detail="Confirmed voice-chat stock orders and Voice Console option orders appear here. No order is sent to a live broker." action={<button className="primary-button" onClick={() => setAssistantOpen(true)}>Open voice chat</button>} />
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
      <p className="panel-description">Demo changes are held temporarily in memory. They are not persisted to a user account and reset when this browser session or the demo server restarts.</p>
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
      case "explore": return renderExplore();
      case "instrument": return renderInstrument();
      case "derivatives": return renderDerivatives();
      case "watchlist": return renderWatchlist();
      case "charts": return renderChart();
      case "orders": return renderOrders();
      case "portfolio": return renderPortfolio();
      case "journal": return renderJournal();
      case "reports": return renderReports() ?? <div className="loading-state"><span className="spinner" /> Loading report…</div>;
      case "voice": return <VoiceConsole />;
      case "alerts": return renderAlerts();
      case "help": return renderHelp();
      case "settings": return renderSettings();
    }
  };

  const authenticateDemoUser = (user: DemoUser, remember: boolean) => {
    try {
      const storage = remember ? window.localStorage : window.sessionStorage;
      storage.setItem(demoSessionKey, JSON.stringify(user));
      (remember ? window.sessionStorage : window.localStorage).removeItem(demoSessionKey);
      setAuthError("");
      setDemoUser(user);
    } catch {
      setAuthError("This browser could not save the demo profile. Check browser storage permissions and try again.");
    }
  };

  const signOutDemoUser = () => {
    try {
      window.localStorage.removeItem(demoSessionKey);
      window.sessionStorage.removeItem(demoSessionKey);
      setAuthError("");
    } catch {
      setAuthError("The demo profile could not be fully cleared from browser storage.");
    }
    setDemoUser(null);
  };

  if (!demoUser) {
    return (
      <DemoAuth
        theme={resolvedTheme}
        error={authError}
        onThemeChange={(theme) => setThemePreference(theme)}
        onAuthenticated={authenticateDemoUser}
      />
    );
  }

  return (
    <div className="terminal-shell" data-theme={resolvedTheme}>
      <aside className="sidebar">
        <div className="brand-lockup">
          <img className="brand-mark-image" src="/voice-trades-mark.svg" alt="" />
          <div><strong>VOICE TRADES</strong><small>MARKET WORKSPACE</small></div>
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
            <div className="account-avatar">{demoUser.name.slice(0, 1).toUpperCase()}</div>
            <div><strong>{demoUser.name}</strong><small>Demo profile · paper trading</small></div>
            <button className="account-signout" onClick={signOutDemoUser}>Sign out</button>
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
            <label className="theme-control">
              <span className="sr-only">Color theme</span>
              <span className="theme-glyph" aria-hidden="true">{resolvedTheme === "dark" ? "☾" : "☼"}</span>
              <select
                aria-label="Color theme"
                value={themePreference}
                onChange={(event) => {
                  const value = event.currentTarget.value;
                  if (value === "system" || value === "dark" || value === "light") {
                    setThemePreference(value);
                  }
                }}
              >
                <option value="system">System theme</option>
                <option value="dark">Dark theme</option>
                <option value="light">Light theme</option>
              </select>
            </label>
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

          {activePage === "overview" && <section className="dashboard-welcome" aria-label="Voice-first trading workspace">
            <div className="welcome-copy">
              <span className="welcome-kicker"><span className="welcome-kicker-dot" /> A MORE THOUGHTFUL WAY TO TRADE</span>
              <h2>Listen first.<br /><span>Decide with clarity.</span></h2>
              <p>Explore the market, talk through an idea, and review every paper-trade detail before anything happens.</p>
              <div className="welcome-actions">
                <button className="welcome-primary" onClick={() => setActivePage("voice")}>Open voice console <span aria-hidden="true">→</span></button>
                <button className="welcome-secondary" onClick={() => setActivePage("markets")}>Explore markets</button>
              </div>
            </div>
            <div className="welcome-aside" aria-label="How the workspace works">
              <div className="welcome-orb" aria-hidden="true"><span>VT</span></div>
              <div className="welcome-steps">
                <div><span>01</span><p><strong>Find your signal</strong><small>Start with market context</small></p></div>
                <div><span>02</span><p><strong>Speak naturally</strong><small>Review a paper-only idea</small></p></div>
                <div><span>03</span><p><strong>Stay in control</strong><small>Confirm every simulation</small></p></div>
              </div>
              <div className="welcome-safety"><span aria-hidden="true">◇</span> Synthetic data · No live orders</div>
            </div>
          </section>}

          {error && <div className="api-notice" role="status"><span aria-hidden="true">!</span><div><strong>Market data unavailable</strong><p>Check the service connection, then refresh to try again.</p><details className="api-notice-details"><summary>Technical details</summary><code>{error}</code></details></div><button aria-label="Dismiss notice" onClick={() => setError("")}>×</button></div>}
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
      <button
        className="assistant-launcher"
        aria-label={assistantOpen ? "Close assistant" : "Open assistant"}
        aria-expanded={assistantOpen}
        onClick={() => {
          if (assistantOpen) window.speechSynthesis?.cancel();
          setAssistantOpen((open) => !open);
        }}
      >
        {assistantOpen ? "×" : (
          <svg className="assistant-launcher-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <rect x="9" y="2.75" width="6" height="12" rx="3" />
            <path d="M5.5 11.5a6.5 6.5 0 0 0 13 0M12 18v3m-4 0h8" />
          </svg>
        )}
      </button>
      {assistantOpen && (
        <aside className="assistant-panel voice-assistant" role="dialog" aria-label="Voice Trades assistant">
          <header className="assistant-header">
            <div className="assistant-avatar">✦</div>
            <div>
              <strong>Voice Trades</strong>
              <small>{health?.assistant_enabled ? "Voice chat · product help" : "Voice chat · demo mode"}</small>
            </div>
            <button className="assistant-close" aria-label="Close assistant" onClick={() => { window.speechSynthesis?.cancel(); setAssistantOpen(false); }}>×</button>
          </header>
          <div className="assistant-safety">DEMO PAPER MODE · Synthetic prices only · No broker orders</div>
          <div className={`assistant-voice-stage${voiceListening ? " listening" : ""}`}>
            <button
              className={`assistant-orb${voiceListening ? " listening" : ""}`}
              onClick={() => void startAssistantVoiceInput()}
              disabled={voiceListening || assistantSending}
              aria-label={voiceListening ? "Listening for voice input" : "Start voice input"}
            >
              <span className="assistant-orb-core">✦</span>
            </button>
            <p aria-live="polite">{voiceStatus || "Tap the orb to talk, or type below."}</p>
            <label>
              <span>Voice language</span>
              <select value={assistantVoiceLanguage} onChange={(event) => setAssistantVoiceLanguage(event.target.value)}>
                <option value="en-IN">English (India)</option>
                <option value="hi-IN">Hindi (India)</option>
                <option value="en-US">English (US)</option>
              </select>
            </label>
            <small className="assistant-voice-provider">Browser speech input · Wispr Flow dictation also works in the text field</small>
          </div>
          <div className="assistant-messages" aria-live="polite">
            {assistantMessages.map((message) => (
              <p className={`assistant-message ${message.role}`} key={message.id}>{message.text}</p>
            ))}
          </div>
          {pendingVoiceTrade && (
            <div className="assistant-trade-review">
              <div><span className={pendingVoiceTrade.side === "BUY" ? "buy" : "sell"}>{pendingVoiceTrade.side}</span><strong>{pendingVoiceTrade.quantity} shares · {pendingVoiceTrade.symbol}</strong></div>
              <small>
                {pendingTradeSecurity?.last != null
                  ? `${money(pendingTradeSecurity.last)} synthetic/share · estimated ${money(pendingTradeSecurity.last * pendingVoiceTrade.quantity)}`
                  : "This symbol is not in the demo market."}
                {" · paper simulation only"}
              </small>
              {!pendingTradeFitsDemo && pendingTradeSecurity && (
                <small className="assistant-trade-warning">
                  {pendingVoiceTrade.side === "SELL"
                    ? `Demo holdings: ${pendingTradeHolding?.quantity ?? 0} shares.`
                    : "Order exceeds available demo funds."}
                </small>
              )}
              <div className="assistant-trade-actions">
                <button onClick={() => {
                  setPendingVoiceTrade(null);
                  appendAssistantMessage("Demo order cancelled. Nothing was placed.");
                  setVoiceStatus("");
                }} disabled={assistantSending}>Cancel</button>
                <button onClick={() => void confirmVoiceTrade()} disabled={assistantSending || !pendingTradeFitsDemo}>
                  {assistantSending ? "Simulating…" : "Confirm demo order"}
                </button>
              </div>
            </div>
          )}
          <div className="assistant-shortcuts">
            <button onClick={() => { setActivePage("voice"); setAssistantOpen(false); }}>Open Voice Console</button>
            <button onClick={() => { setAssistantDraft("buy 2 shares of TCS"); }}>Try “buy 2 TCS”</button>
            <button onClick={() => { setActivePage("settings"); setAssistantOpen(false); }}>View risk settings</button>
          </div>
          <form className="assistant-compose" onSubmit={submitAssistantMessage}>
            <input
              ref={assistantInputRef}
              aria-label="Message Voice Trades assistant"
              placeholder={assistantSending ? "Assistant is responding…" : "Ask, or request a demo trade…"}
              value={assistantDraft}
              onChange={(event) => setAssistantDraft(event.target.value)}
              disabled={assistantSending}
            />
            <button
              className="assistant-mic-button"
              type="button"
              onClick={() => void startAssistantVoiceInput()}
              disabled={voiceListening || assistantSending}
              aria-label="Speak a message"
            >
              {voiceListening ? "…" : "●"}
            </button>
            <button aria-label="Send message" disabled={!assistantDraft.trim() || assistantSending}>↑</button>
          </form>
        </aside>
      )}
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
