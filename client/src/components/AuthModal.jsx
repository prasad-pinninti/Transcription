import { useEffect, useState } from "react";
import { AudioLines, Eye, EyeOff, Lock, Mail, User, X } from "lucide-react";
import { loginUser, registerUser } from "../services/api";

export function AuthModal({
  open = true,
  inline = false,
  initialMode = "login",
  onClose,
  onAuthSuccess,
}) {
  const [mode, setMode] = useState(initialMode);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    setMode(initialMode);
    setShowPassword(false);
    setError("");
  }, [initialMode, open]);

  useEffect(() => {
    if (!open || inline) return;
    const onKeyDown = (e) => {
      if (e.key === "Escape" && !submitting) {
        onClose?.();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, inline, submitting, onClose]);

  if (!open && !inline) return null;

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError("");
    setSubmitting(true);
    try {
      const res =
        mode === "register"
          ? await registerUser({ name: name.trim(), email: email.trim(), password })
          : await loginUser({ email: email.trim(), password });

      onAuthSuccess(res);
      setPassword("");
      setShowPassword(false);
      onClose?.();
    } catch (err) {
      setError(err.message || "Authentication failed");
    } finally {
      setSubmitting(false);
    }
  };

  const card = (
    <div
      className={`modal-dialog auth-modal ${inline ? "auth-gate-card" : ""}`}
      role={inline ? "region" : "dialog"}
      aria-modal={inline ? undefined : "true"}
      aria-labelledby="auth-modal-title"
      onClick={(e) => e.stopPropagation()}
    >
      {!inline && (
        <button
          type="button"
          className="modal-close-btn"
          onClick={onClose}
          disabled={submitting}
          aria-label="Close login modal"
        >
          <X size={18} />
        </button>
      )}

      <div className="auth-brand-head">
        <div className="brand-mark sm">
          <AudioLines size={18} />
        </div>
        <h2 id="auth-modal-title">
          {mode === "login" ? "Log in to Transcription" : "Create your account"}
        </h2>
        <p className="auth-sub">
          {mode === "login"
            ? "Sign in to start transcribing and access your personal history."
            : "Create an account to transcribe speech and manage your saved transcripts."}
        </p>
      </div>

      <div className="auth-tabs" role="tablist">
        <button
          type="button"
          role="tab"
          aria-selected={mode === "login"}
          className={`auth-tab ${mode === "login" ? "active" : ""}`}
          onClick={() => {
            setMode("login");
            setShowPassword(false);
            setError("");
          }}
        >
          Log in
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={mode === "register"}
          className={`auth-tab ${mode === "register" ? "active" : ""}`}
          onClick={() => {
            setMode("register");
            setShowPassword(false);
            setError("");
          }}
        >
          Sign up
        </button>
      </div>

      {error && <div className="alert-error">{error}</div>}

      <form className="auth-form" onSubmit={handleSubmit} autoComplete="off">
        {mode === "register" && (
          <label className="auth-field">
            <span>Full Name</span>
            <div className="input-with-icon">
              <User size={16} />
              <input
                type="text"
                placeholder="Enter your full name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                required
                minLength={2}
              />
            </div>
          </label>
        )}

        <label className="auth-field">
          <span>Email Address</span>
          <div className="input-with-icon">
            <Mail size={16} />
            <input
              type="email"
              placeholder="Enter your email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
            />
          </div>
        </label>

        <label className="auth-field">
          <span>Password</span>
          <div className="input-with-icon">
            <Lock size={16} />
            <input
              type={showPassword ? "text" : "password"}
              className="has-trailing-action"
              placeholder={mode === "register" ? "Minimum 6 characters" : "Enter your password"}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
              minLength={6}
            />
            <button
              type="button"
              className="password-toggle-btn"
              onClick={() => setShowPassword((prev) => !prev)}
              aria-label={showPassword ? "Hide password" : "Show password"}
              aria-pressed={showPassword}
              disabled={submitting}
            >
              {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
            </button>
          </div>
        </label>

        <button type="submit" className="btn btn-rose btn-full" disabled={submitting}>
          {submitting
            ? mode === "login"
              ? "Logging in..."
              : "Creating account..."
            : mode === "login"
              ? "Log in"
              : "Sign up"}
        </button>
      </form>
    </div>
  );

  if (inline) {
    return <div className="auth-gate-screen">{card}</div>;
  }

  return (
    <div
      className="modal-backdrop"
      role="presentation"
      onClick={() => !submitting && onClose?.()}
    >
      {card}
    </div>
  );
}
