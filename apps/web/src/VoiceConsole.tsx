import { useCallback, useEffect, useMemo, useState } from "react";

type Signal = {
  instrument_text: string;
  underlying: string | null;
  expiry: string | null;
  strike: number | null;
  option_type: string;
  side: string;
  entry: { type: string; price: number | null };
  stop_loss: number | null;
  targets: number[];
  quantity_lots: number | null;
  confidence: number;
  source_span: { transcript_snippet: string };
};

type Card = {
  card_id: string;
  created_at: string;
  signal: Signal;
  validation: {
    accepted: boolean;
    needs_review: boolean;
    reasons: string[];
    risk_reward: number | null;
    estimated_max_loss: number | null;
  };
  latency_ms: Record<string, number>;
  market_ltp: number | null;
};

type TranscriptLine = { text: string; matched: boolean; is_final: boolean };
type EditState = {
  entry: string;
  stopLoss: string;
  target: string;
  quantity: string;
};

const api = async (path: string, init?: RequestInit) => {
  const response = await fetch(path, {
    ...init,
    headers: { "Content-Type": "application/json", ...init?.headers }
  });
  const data = await response.json();
  if (!response.ok) {
    const detail = typeof data.detail === "string" ? data.detail : data.detail?.message;
    throw new Error(detail ?? `Request failed (${response.status})`);
  }
  return data;
};

function cue(success: boolean) {
  if ("vibrate" in navigator) navigator.vibrate(success ? [40, 30, 40] : 100);
  try {
    const context = new AudioContext();
    const oscillator = context.createOscillator();
    oscillator.frequency.value = success ? 880 : 220;
    oscillator.connect(context.destination);
    oscillator.start();
    oscillator.stop(context.currentTime + 0.12);
  } catch {
    // Audio feedback is best-effort on browsers without Web Audio support.
  }
}

export default function VoiceConsole() {
  const [cards, setCards] = useState<Card[]>([]);
  const [transcripts, setTranscripts] = useState<TranscriptLine[]>([]);
  const [streamUrl, setStreamUrl] = useState("");
  const [streamStatus, setStreamStatus] = useState("idle");
  const [killActive, setKillActive] = useState(false);
  const [error, setError] = useState("");
  const [now, setNow] = useState(Date.now());
  const [edits, setEdits] = useState<Record<string, EditState>>({});

  const refreshSignals = useCallback(async () => {
    try {
      const current = await api("/api/signals");
      setCards(current);
    } catch (issue) {
      setError(issue instanceof Error ? issue.message : "Could not load signal cards.");
    }
  }, []);

  useEffect(() => {
    void refreshSignals();
    const socketUrl = `${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/ws`;
    const socket = new WebSocket(socketUrl);
    socket.onmessage = (event) => {
      const payload = JSON.parse(event.data);
      if (payload.type === "signal") {
        setCards((current) => [payload.card, ...current.filter((card) => card.card_id !== payload.card.card_id)]);
        cue(true);
      } else if (payload.type === "transcript") {
        setTranscripts((current) => [...current.slice(-49), payload]);
      } else if (payload.type === "stream_status") {
        setStreamStatus(payload.status);
      } else if (payload.type === "kill_switch") {
        setKillActive(payload.active);
      } else if (payload.type === "market_tick") {
        setCards((current) => current.map((card) => card.card_id === payload.card_id
          ? { ...card, market_ltp: payload.ltp, validation: payload.validation }
          : card));
      }
    };
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => {
      socket.close();
      window.clearInterval(timer);
    };
  }, [refreshSignals]);

  const startStream = async () => {
    setError("");
    try {
      const response = await api("/api/streams/youtube", {
        method: "POST",
        body: JSON.stringify({ url: streamUrl })
      });
      setStreamStatus(response.status);
    } catch (issue) {
      setError(issue instanceof Error ? issue.message : "Could not start stream.");
    }
  };

  const setKillSwitch = async () => {
    setError("");
    try {
      const response = await api("/api/kill-switch", {
        method: "POST",
        body: JSON.stringify({ active: !killActive, user_id: "local-user" })
      });
      setKillActive(response.active);
    } catch (issue) {
      setError(issue instanceof Error ? issue.message : "Could not update kill switch.");
    }
  };

  const confirm = async (card: Card) => {
    const edit = edits[card.card_id];
    const changes: Record<string, string | number | number[]> = {};
    if (edit?.entry && Number(edit.entry) !== card.signal.entry.price) changes["entry.price"] = Number(edit.entry);
    if (edit?.stopLoss && Number(edit.stopLoss) !== card.signal.stop_loss) changes.stop_loss = Number(edit.stopLoss);
    if (edit?.target && Number(edit.target) !== card.signal.targets[0]) changes.targets = [Number(edit.target)];
    if (edit?.quantity && Number(edit.quantity) !== card.signal.quantity_lots) changes.quantity_lots = Number(edit.quantity);
    setError("");
    try {
      const result = await api(`/api/signals/${card.card_id}/confirm`, {
        method: "POST",
        body: JSON.stringify({ confirm: true, user_id: "local-user", edits: changes })
      });
      cue(true);
      setError(result.status === "paper_order_placed" ? "Paper order simulated." : "");
    } catch (issue) {
      cue(false);
      setError(issue instanceof Error ? issue.message : "Order confirmation failed.");
    }
  };

  const reject = async (card: Card) => {
    try {
      await api(`/api/signals/${card.card_id}/confirm`, {
        method: "POST",
        body: JSON.stringify({ confirm: false, user_id: "local-user" })
      });
      setCards((current) => current.filter((item) => item.card_id !== card.card_id));
    } catch (issue) {
      setError(issue instanceof Error ? issue.message : "Could not reject signal.");
    }
  };

  const firstCard = useMemo(() => cards[0], [cards]);
  const updateEdit = (card: Card, field: keyof EditState, value: string) => {
    setEdits((current) => ({
      ...current,
      [card.card_id]: {
        ...{
          entry: String(card.signal.entry.price ?? ""),
          stopLoss: String(card.signal.stop_loss ?? ""),
          target: String(card.signal.targets[0] ?? ""),
          quantity: String(card.signal.quantity_lots ?? "")
        },
        ...current[card.card_id],
        [field]: value
      }
    }));
  };

  return (
    <div className="voice-console">
      <header className="topbar">
        <div>
          <div className="eyebrow">VOICE SIGNAL WORKSPACE</div>
          <h1>voice_trades</h1>
        </div>
        <div className="mode-pill">PAPER MODE</div>
      </header>

      <p className="disclaimer">
        This app only transcribes and structures what the stream says. It does not generate trade ideas or recommendations.
      </p>

      <section className="stream-panel">
        <label htmlFor="stream-url">YouTube livestream URL</label>
        <div className="stream-controls">
          <input id="stream-url" value={streamUrl} onChange={(event) => setStreamUrl(event.target.value)} placeholder="https://www.youtube.com/watch?v=…" />
          <button onClick={startStream} disabled={streamStatus === "running"}>Connect</button>
          <button className={killActive ? "danger" : "quiet-danger"} onClick={setKillSwitch}>
            {killActive ? "Resume orders" : "KILL SWITCH"}
          </button>
        </div>
        <div className="stream-state"><span className={`dot ${streamStatus}`} /> Stream: {streamStatus}</div>
      </section>

      {error && <div className="notice" role="status">{error}</div>}

      <div className="layout">
        <section>
          <div className="section-title"><h2>Live transcript</h2><span>{transcripts.length} updates</span></div>
          <div className="transcript-list">
            {transcripts.length === 0 && <p className="empty">Transcript updates will appear here when a stream is connected.</p>}
            {transcripts.map((line, index) => (
              <p className={line.matched ? "transcript matched" : "transcript"} key={`${index}-${line.text}`}>
                {line.text}{!line.is_final && <small> partial</small>}
              </p>
            ))}
          </div>
          <div className="section-title"><h2>Latency dashboard</h2><span>latest card</span></div>
          {firstCard ? <div className="metrics">
            {Object.entries(firstCard.latency_ms).map(([name, value]) => <div key={name}><span>{name.replaceAll("_", " ")}</span><b>{value.toFixed(2)} ms</b></div>)}
          </div> : <p className="empty">Waiting for the first signal.</p>}
        </section>

        <section>
          <div className="section-title"><h2>Order drafts</h2><span>{cards.length} cards</span></div>
          {cards.map((card) => {
            const ageSeconds = (now - new Date(card.created_at).getTime()) / 1000;
            const edit = edits[card.card_id] ?? {
              entry: String(card.signal.entry.price ?? ""),
              stopLoss: String(card.signal.stop_loss ?? ""),
              target: String(card.signal.targets[0] ?? ""),
              quantity: String(card.signal.quantity_lots ?? "")
            };
            const diff = card.market_ltp && card.signal.entry.price
              ? card.signal.entry.price - card.market_ltp : null;
            return <article className="order-card" key={card.card_id}>
              <div className="card-heading">
                <div><h3>{card.signal.underlying ?? "Unresolved"} {card.signal.strike ?? ""} {card.signal.option_type}</h3><span>{card.signal.side} · {card.signal.entry.type}</span></div>
                <div className={ageSeconds > 10 ? "age stale" : "age"}>{ageSeconds.toFixed(0)}s{ageSeconds > 10 ? " · STALE" : ""}</div>
              </div>
              <div className={card.validation.accepted ? "validation ok" : "validation blocked"}>
                {card.validation.accepted ? "Validation passed" : "Execution blocked"}
                {card.validation.needs_review && " · needs review"}
                {card.validation.reasons.length > 0 && <ul>{card.validation.reasons.map((reason) => <li key={reason}>{reason}</li>)}</ul>}
              </div>
              <div className="fields">
                <label>Entry<input value={edit.entry} onChange={(event) => updateEdit(card, "entry", event.target.value)} inputMode="decimal" /></label>
                <label>Stop loss<input value={edit.stopLoss} onChange={(event) => updateEdit(card, "stopLoss", event.target.value)} inputMode="decimal" /></label>
                <label>Target<input value={edit.target} onChange={(event) => updateEdit(card, "target", event.target.value)} inputMode="decimal" /></label>
                <label>Lots<input value={edit.quantity} onChange={(event) => updateEdit(card, "quantity", event.target.value)} inputMode="numeric" /></label>
              </div>
              <div className="card-stats">
                <span>Live LTP: {card.market_ltp ?? "unavailable"}{diff !== null && ` · entry diff ${diff > 0 ? "+" : ""}${diff.toFixed(2)}`}</span>
                <span>R:R {card.validation.risk_reward?.toFixed(2) ?? "—"}</span>
                <span>Confidence {(card.signal.confidence * 100).toFixed(0)}%</span>
              </div>
              <blockquote>{card.signal.source_span.transcript_snippet}</blockquote>
              <div className="actions">
                <button className="confirm" onClick={() => confirm(card)} disabled={!card.validation.accepted || killActive}>CONFIRM</button>
                <button className="reject" onClick={() => reject(card)}>REJECT</button>
              </div>
            </article>;
          })}
          {cards.length === 0 && <p className="empty">No signal cards yet.</p>}
        </section>
      </div>
    </div>
  );
}
