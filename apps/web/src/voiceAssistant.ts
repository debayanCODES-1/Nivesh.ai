export type DemoStockTrade = {
  symbol: string;
  side: "BUY" | "SELL";
  quantity: number;
};

export type VoiceTradeParse =
  | { kind: "trade"; trade: DemoStockTrade }
  | { kind: "incomplete"; trade: Omit<DemoStockTrade, "quantity">; message: string }
  | { kind: "unrecognized"; message: string };

export function parseVoiceTradeIntent(text: string): VoiceTradeParse | null {
  const command = text.trim().replace(/[.!?]+$/, "");
  const prefix = /^(buy(?:\s+(?:in|out))?|sell|purchase|exit)\b/i.exec(command);
  if (!prefix) return null;

  const match = /^(buy(?:\s+(?:in|out))?|sell|purchase|exit)\s+(?:(\d+)\s+)?(?:(?:shares?|stock)\s+(?:of\s+)?)?([a-z][a-z0-9._-]*)(?:\s+(\d+))?(?:\s+shares?)?$/i.exec(command);
  if (!match) {
    return {
      kind: "unrecognized",
      message: "I couldn't make out that order. Say, for example, “buy 2 shares of TCS” or “sell 1 share of INFY.”",
    };
  }

  const action = match[1].toLowerCase();
  const side: DemoStockTrade["side"] =
    action === "sell" || action === "exit" || action === "buy out" ? "SELL" : "BUY";
  const trade = {
    symbol: match[3].toUpperCase(),
    side,
  };
  const quantity = Number(match[2] ?? match[4]);
  if (!Number.isSafeInteger(quantity) || quantity <= 0) {
    return {
      kind: "incomplete",
      trade,
      message: `How many shares of ${trade.symbol} should I include? I won't guess the quantity.`,
    };
  }
  if (quantity > 1000) {
    return {
      kind: "unrecognized",
      message: "Demo paper orders are limited to 1,000 whole shares per order.",
    };
  }

  return {
    kind: "trade",
    trade: { ...trade, quantity },
  };
}

export function captureVoiceInput(language = "en-IN"): Promise<string> {
  const SpeechRecognition = window.SpeechRecognition ?? window.webkitSpeechRecognition;
  if (!SpeechRecognition) {
    return Promise.reject(
      new Error("Browser speech recognition is unavailable. Use Wispr Flow or your device's voice dictation in the message field."),
    );
  }

  return new Promise((resolve, reject) => {
    const recognition = new SpeechRecognition();
    recognition.lang = language;
    recognition.interimResults = false;
    recognition.maxAlternatives = 1;
    let result = "";
    recognition.onresult = (event) => {
      result = event.results[0]?.[0]?.transcript.trim() ?? "";
      if (!result) reject(new Error("No speech was captured."));
    };
    recognition.onerror = (event) => reject(new Error(`Voice input failed (${event.error}).`));
    recognition.onend = () => {
      if (result) resolve(result);
      else reject(new Error("No speech was captured."));
    };
    try {
      recognition.start();
    } catch (issue) {
      reject(issue instanceof Error ? issue : new Error("Could not start voice input."));
    }
  });
}

export function speakAssistantReply(text: string, language = "en-IN"): boolean {
  if (!("speechSynthesis" in window) || typeof SpeechSynthesisUtterance === "undefined") {
    return false;
  }
  window.speechSynthesis.cancel();
  const utterance = new SpeechSynthesisUtterance(text);
  utterance.lang = language;
  window.speechSynthesis.speak(utterance);
  return true;
}
