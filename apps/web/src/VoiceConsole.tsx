import { useCallback, useEffect, useMemo, useState } from "react";
import { apiRequestUrl, websocketEndpoint } from "./api";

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

type SpeechResultLike = ArrayLike<{ transcript: string }>;
type SpeechRecognitionResultLike = ArrayLike<SpeechResultLike>;
type SpeechRecognitionEventLike = { results: SpeechRecognitionResultLike };
type SpeechRecognitionErrorLike = { error: string };
type SpeechRecognitionLike = {
  lang: string;
  interimResults: boolean;
  maxAlternatives: number;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: ((event: SpeechRecognitionErrorLike) => void) | null;
  onend: (() => void) | null;
  start: () => void;
};

declare global {
  interface Window {
    SpeechRecognition?: new () => SpeechRecognitionLike;
    webkitSpeechRecognition?: new () => SpeechRecognitionLike;
  }
}

const api = async (path: string, init?: RequestInit) => {
  const response = await fetch(apiRequestUrl(path), {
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
  const [voiceOrderStatus, setVoiceOrderStatus] = useState("");
  const [voiceLanguage, setVoiceLanguage] = useState("en-IN");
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
    const socketUrl = websocketEndpoint();
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    if (!socketUrl) {
      setError("Voice realtime needs a WebSocket URL. Set VITE_WS_URL in the deployment environment.");
      return () => window.clearInterval(timer);
    }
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

  const listenForSpeech = (
    onTranscript: (transcript: string) => void,
    unavailableMessage: string,
  ) => {
    const Recognition = window.SpeechRecognition ?? window.webkitSpeechRecognition;
    if (!Recognition) {
      setVoiceOrderStatus(unavailableMessage);
      return;
    }
    const recognition = new Recognition();
    recognition.lang = voiceLanguage;
    recognition.interimResults = false;
    recognition.maxAlternatives = 1;
    let receivedResult = false;
    recognition.onresult = (event) => {
      const transcript = event.results[0]?.[0]?.transcript.trim();
      if (transcript) {
        receivedResult = true;
        onTranscript(transcript);
      }
      else setVoiceOrderStatus("No speech was captured. Nothing was submitted.");
    };
    recognition.onerror = (event) => {
      setVoiceOrderStatus(`Voice input failed (${event.error}). Nothing was submitted.`);
    };
    recognition.onend = () => {
      if (!receivedResult) setVoiceOrderStatus("No speech was captured. Nothing was submitted.");
    };
    try {
      recognition.start();
    } catch (issue) {
      setVoiceOrderStatus(issue instanceof Error ? issue.message : "Could not start voice input.");
    }
  };

  const captureVoiceOrder = () => {
    setError("");
    setVoiceOrderStatus("Listening for an order request…");
    listenForSpeech((transcript) => {
      setVoiceOrderStatus(`Processing your words: “${transcript}”`);
      void api("/api/transcripts", {
        method: "POST",
        body: JSON.stringify({
          text: transcript,
          is_final: true,
          start_ts: performance.now(),
          end_ts: performance.now()
        })
      }).then((result) => {
        if (result.type === "signal" && result.card) {
          if (result.card.validation.accepted) {
            setVoiceOrderStatus("Draft created. Preparing the exact spoken readback…");
            reviewAndConfirmByVoice(result.card);
          } else {
            setVoiceOrderStatus("Draft failed validation. Nothing was submitted; review it or speak a corrected order.");
          }
        } else {
          setVoiceOrderStatus("Transcript received; no order draft was created. Nothing was submitted.");
        }
      }).catch((issue: unknown) => {
        const message = issue instanceof Error ? issue.message : "Could not process the transcript.";
        setVoiceOrderStatus(message);
      });
    }, "Voice input is not supported by this browser. You can still use the transcript stream.");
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

  function reviewAndConfirmByVoice(card: Card) {
    if (!card.validation.accepted) {
      setVoiceOrderStatus("This draft failed validation. Nothing was submitted; review it or speak a corrected order.");
      return;
    }
    if (!("speechSynthesis" in window)) {
      setVoiceOrderStatus("Spoken readback is not supported by this browser. Use the on-screen review.");
      return;
    }
    const edit = edits[card.card_id];
    const entry = edit?.entry || String(card.signal.entry.price ?? "market");
    const stopLoss = edit?.stopLoss || String(card.signal.stop_loss ?? "not set");
    const target = edit?.target || String(card.signal.targets[0] ?? "not set");
    const quantity = edit?.quantity || String(card.signal.quantity_lots ?? "not set");
    const instrument = [
      card.signal.underlying ?? card.signal.instrument_text,
      card.signal.expiry,
      card.signal.strike,
      card.signal.option_type,
    ].filter(Boolean).join(" ");
    const summary = `${card.signal.side} ${instrument}, ${quantity} lots, ${card.signal.entry.type} entry ${entry}, stop loss ${stopLoss}, target ${target}, live price ${card.market_ltp ?? "unavailable"}, risk reward ${card.validation.risk_reward?.toFixed(2) ?? "unavailable"}, estimated maximum loss ${card.validation.estimated_max_loss ?? "unavailable"}. ${
      card.validation.accepted ? "Validation passed." : "Validation blocked."
    } Paper mode only. Say confirm order or reject order.`;
    const utterance = new SpeechSynthesisUtterance(summary);
    utterance.lang = voiceLanguage;
    utterance.onend = () => {
      setVoiceOrderStatus("Readback complete. Say “confirm order” or “reject order”.");
      listenForSpeech((transcript) => {
        const response = transcript.toLowerCase().replace(/[.!?]/g, "").trim();
        if (/^(confirm|confirm order|yes confirm|yes confirm order)$/.test(response)) {
          setVoiceOrderStatus("Voice confirmation received. Revalidating the order…");
          void confirm(card);
        } else if (/^(reject|reject order|no|cancel order)$/.test(response)) {
          setVoiceOrderStatus("Voice rejection received.");
          void reject(card);
        } else {
          setVoiceOrderStatus(`“${transcript}” was not an explicit confirmation. Nothing was submitted.`);
        }
      }, "Voice confirmation is unavailable. Nothing was submitted.");
    };
    utterance.onerror = () => setVoiceOrderStatus("Could not speak the readback. Nothing was submitted.");
    setVoiceOrderStatus("Speaking the full order readback…");
    window.speechSynthesis.cancel();
    window.speechSynthesis.speak(utterance);
  }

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
        This app only structures an order you explicitly request or a permitted stream signal. It does not generate trade ideas or recommendations.
      </p>

      <section className="stream-panel">
        <label htmlFor="stream-url">YouTube livestream URL</label>
        <div className="stream-controls">
          <input id="stream-url" value={streamUrl} onChange={(event) => setStreamUrl(event.target.value)} placeholder="https://www.youtube.com/watch?v=…" />
          <label className="voice-language">Voice language
            <select value={voiceLanguage} onChange={(event) => setVoiceLanguage(event.target.value)}>
              <option value="en-IN">English (India)</option>
              <option value="hi-IN">Hindi (India)</option>
            </select>
          </label>
          <button onClick={startStream} disabled={streamStatus === "running"}>Connect</button>
          <button className="voice-order-button" onClick={captureVoiceOrder}>Speak an order</button>
          <button className={killActive ? "danger" : "quiet-danger"} onClick={setKillSwitch}>
            {killActive ? "Resume orders" : "KILL SWITCH"}
          </button>
        </div>
        <div className="stream-state"><span className={`dot ${streamStatus}`} /> Stream: {streamStatus}</div>
        <p className="voice-order-status" aria-live="polite">
          {voiceOrderStatus || "Speak an explicit order request; the transcript is parsed into a draft and never submitted automatically."}
        </p>
        <p className="voice-privacy">
          Browser speech recognition may process microphone audio under its own terms. Final transcripts are sent to this server and included in its audit log.
        </p>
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
                <button className="voice-review" onClick={() => reviewAndConfirmByVoice(card)} disabled={!card.validation.accepted || killActive}>READ BACK &amp; CONFIRM BY VOICE</button>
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
