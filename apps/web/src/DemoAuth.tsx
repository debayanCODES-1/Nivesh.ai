import { useState, type FormEvent } from "react";

export type DemoUser = { name: string; email: string };
type AuthMode = "signin" | "signup" | "reset";

type Props = {
  theme: "dark" | "light";
  error?: string;
  onThemeChange: (theme: "dark" | "light") => void;
  onAuthenticated: (user: DemoUser, remember: boolean) => void;
};

const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export default function DemoAuth({ theme, error: sessionError, onThemeChange, onAuthenticated }: Props) {
  const [mode, setMode] = useState<AuthMode>("signin");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [remember, setRemember] = useState(true);
  const [showPassword, setShowPassword] = useState(false);
  const [disclosureAccepted, setDisclosureAccepted] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  const switchMode = (next: AuthMode) => {
    setMode(next);
    setMessage("");
    setError("");
    setPassword("");
    setConfirmPassword("");
    setDisclosureAccepted(false);
  };

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError("");
    setMessage("");
    const normalizedEmail = email.trim().toLowerCase();
    if (!emailPattern.test(normalizedEmail)) {
      setError("Enter a valid email address.");
      return;
    }

    if (mode === "reset") {
      setMessage(`Password reset is a preview only. No email was sent to ${normalizedEmail}.`);
      return;
    }

    if (password.length < 8) {
      setError("Use at least 8 characters for this demo password.");
      return;
    }
    if (mode === "signup" && !name.trim()) {
      setError("Enter your name to create a demo profile.");
      return;
    }
    if (mode === "signup" && password !== confirmPassword) {
      setError("The passwords do not match.");
      return;
    }
    if (mode === "signup" && !disclosureAccepted) {
      setError("Confirm that you understand this is a demo profile.");
      return;
    }

    onAuthenticated({
      name: mode === "signup" ? name.trim() : normalizedEmail.split("@")[0],
      email: normalizedEmail,
    }, remember);
  };

  const title = mode === "signup"
    ? "Create your demo profile"
    : mode === "reset"
      ? "Reset your password"
      : "Welcome back";

  return (
    <main className="auth-page" data-theme={theme}>
      <div className="auth-backdrop" aria-hidden="true">
        <span className="auth-orb auth-orb-purple" />
        <span className="auth-orb auth-orb-cyan" />
        <span className="auth-orb auth-orb-pink" />
      </div>
      <header className="auth-topbar">
        <a className="auth-brand" href="/" aria-label="Voice Trades home">
          <img className="auth-brand-mark" src="/voice-trades-mark.svg" alt="" />
          <span><strong>VOICE TRADES</strong><small>MARKET WORKSPACE</small></span>
        </a>
        <label className="auth-theme-control">
          <span aria-hidden="true">{theme === "light" ? "☼" : "☾"}</span>
          <select
            aria-label="Color theme"
            value={theme}
            onChange={(event) => {
              const next = event.currentTarget.value;
              if (next === "dark" || next === "light") onThemeChange(next);
            }}
          >
            <option value="dark">Dark mode</option>
            <option value="light">Light mode</option>
          </select>
        </label>
      </header>

      <section className="auth-layout">
        <div className="auth-intro">
          <span className="auth-kicker"><i /> PAPER TRADING · DEMO ACCESS</span>
          <h1>Clarity for every move.</h1>
          <p>Explore a market workspace built for thoughtful decisions, with synthetic fixtures and paper-only interactions.</p>
          <div className="auth-feature-list">
            <article><span className="auth-feature-icon violet">↗</span><div><strong>Market snapshots</strong><small>Explore simulated indices, movers, and charts.</small></div></article>
            <article><span className="auth-feature-icon cyan">◈</span><div><strong>Risk-aware workspace</strong><small>Review editable limits and paper portfolio views.</small></div></article>
            <article><span className="auth-feature-icon pink">✦</span><div><strong>Voice signal preview</strong><small>Review drafts; no live brokerage orders are enabled.</small></div></article>
          </div>
          <div className="auth-sample-card">
            <div className="auth-sample-heading"><span>DEMO MARKET PULSE</span><span className="auth-live-dot" /> SAMPLE DATA</div>
            <div className="auth-sample-row"><strong>NIFTY 50</strong><b>26,142.35</b><em>+0.32%</em></div>
            <div className="auth-sample-row"><strong>BANKNIFTY</strong><b>59,408.10</b><em className="down">−0.21%</em></div>
            <div className="auth-sparkline" aria-hidden="true"><i /><i /><i /><i /><i /><i /><i /><i /><i /><i /><i /><i /><i /><i /><i /><i /><i /><i /><i /><i /></div>
            <small>Illustrative fixtures only · not live prices or investment advice</small>
          </div>
        </div>

        <div className="auth-card">
          <div className="auth-card-top">
            <span className="auth-card-icon">✦</span>
            <span className="auth-demo-badge">DEMO ONLY</span>
          </div>
          <h2>{title}</h2>
          <p className="auth-subtitle">
            {mode === "signup"
              ? "Set up a local profile to preview the workspace."
              : mode === "reset"
                ? "Check the reset flow preview for your demo profile."
                : "Sign in to continue to your paper trading workspace."}
          </p>

          {mode !== "reset" && (
            <div className="auth-mode-switch" role="tablist" aria-label="Authentication type">
              <button type="button" role="tab" aria-selected={mode === "signin"} className={mode === "signin" ? "selected" : ""} onClick={() => switchMode("signin")}>Sign in</button>
              <button type="button" role="tab" aria-selected={mode === "signup"} className={mode === "signup" ? "selected" : ""} onClick={() => switchMode("signup")}>Create profile</button>
            </div>
          )}

          <form className="auth-form" onSubmit={submit} noValidate>
            {mode === "signup" && (
              <label>
                <span>Your name</span>
                <input autoComplete="name" value={name} onChange={(event) => setName(event.target.value)} placeholder="e.g. Alex Morgan" required />
              </label>
            )}
            <label>
              <span>Email address</span>
              <input type="email" inputMode="email" autoComplete="email" value={email} onChange={(event) => setEmail(event.target.value)} placeholder="you@example.com" required />
            </label>
            {mode !== "reset" && (
              <label>
                <span>Password <small>8+ characters</small></span>
                <span className="auth-password-field">
                  <input type={showPassword ? "text" : "password"} autoComplete={mode === "signup" ? "new-password" : "current-password"} value={password} onChange={(event) => setPassword(event.target.value)} placeholder="Enter a demo password" required minLength={8} />
                  <button type="button" onClick={() => setShowPassword((shown) => !shown)} aria-label={showPassword ? "Hide password" : "Show password"}>{showPassword ? "Hide" : "Show"}</button>
                </span>
              </label>
            )}
            {mode === "signup" && (
              <label>
                <span>Confirm password</span>
                <input type={showPassword ? "text" : "password"} autoComplete="new-password" value={confirmPassword} onChange={(event) => setConfirmPassword(event.target.value)} placeholder="Enter your password again" required minLength={8} />
              </label>
            )}
            {mode === "signin" && (
              <div className="auth-form-options">
                <label className="auth-checkbox"><input type="checkbox" checked={remember} onChange={(event) => setRemember(event.target.checked)} /><span>Remember this demo profile</span></label>
                <button className="auth-text-button" type="button" onClick={() => switchMode("reset")}>Forgot password?</button>
              </div>
            )}
            {mode === "signup" && (
              <label className="auth-checkbox">
                <input type="checkbox" checked={remember} onChange={(event) => setRemember(event.target.checked)} />
                <span>Remember this demo profile on this browser</span>
              </label>
            )}
            {mode === "signup" && (
              <label className="auth-checkbox auth-disclosure">
                <input type="checkbox" checked={disclosureAccepted} onChange={(event) => setDisclosureAccepted(event.target.checked)} />
                <span>I understand this is a demo. Profile details are stored only in this browser; no password is saved.</span>
              </label>
            )}
            {(error || sessionError) && <p className="auth-feedback error" role="alert">{error || sessionError}</p>}
            {message && <p className="auth-feedback success" role="status">{message}</p>}
            <button className="auth-submit" type="submit">
              {mode === "signup" ? "Create demo profile" : mode === "reset" ? "Preview reset flow" : "Continue to demo"}
              <span aria-hidden="true">→</span>
            </button>
          </form>

          {mode === "reset" && <button className="auth-back-button" type="button" onClick={() => switchMode("signin")}>← Back to sign in</button>}
          {mode === "signin" && <p className="auth-switch-prompt">New to Voice Trades? <button type="button" onClick={() => switchMode("signup")}>Create a demo profile</button></p>}
          <div className="auth-security-note"><span>◇</span><p><strong>Demo authentication only.</strong> Any valid email and 8+ character password opens a local preview; credentials are not verified or sent to a server.</p></div>
        </div>
      </section>
      <footer className="auth-footer"><span>VOICE TRADES · PAPER TRADING PREVIEW</span><span>SIMULATED DATA · NO LIVE ORDERS</span></footer>
    </main>
  );
}
