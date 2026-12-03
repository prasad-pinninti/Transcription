import { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  AudioLines,
  Check,
  CheckCircle2,
  Copy,
  Loader2,
  Mic,
  RotateCcw,
  Save,
  Sparkles,
  Square,
  Trash2,
  Users,
  Volume2,
  VolumeX,
} from "lucide-react";
import { useAudioStream } from "../hooks/useAudioStream";
import { WaveformVisualizer } from "./WaveformVisualizer";
import { isTtsSupported, speakText, stopSpeaking } from "../utils/tts";

const LANGUAGE_OPTIONS = [
  { value: "hi-en", label: "Hindi + English" },
  { value: "auto", label: "Auto detect" },
  { value: "hi", label: "Hindi (हिन्दी)" },
  { value: "en", label: "English" },
];

function formatDuration(totalSec) {
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

export function LiveStudio({ onSaveTranscript, saving, lastSavedAt }) {
  const [language, setLanguage] = useState("hi-en");
  const [title, setTitle] = useState("");
  const [autoSave, setAutoSave] = useState(true);
  const [copied, setCopied] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const [pendingAutoSave, setPendingAutoSave] = useState(false);
  const [showSavedToast, setShowSavedToast] = useState(false);
  const [savedContent, setSavedContent] = useState("");
  const saveLockRef = useRef(false);

  const {
    status,
    error,
    warning,
    partialText,
    segments,
    audioLevel,
    elapsedSeconds,
    devices,
    selectedDeviceId,
    setSelectedDeviceId,
    audioStats,
    startRecording,
    stopRecording,
    clearTranscript,
  } = useAudioStream({
    language,
    onFinalSegment: () => {},
  });

  const isListening = status === "listening";
  const isProcessing = status === "connecting" || status === "stopping";
  const isError = status === "error" || Boolean(error);

  useEffect(() => {
    if (!lastSavedAt) return;
    setShowSavedToast(true);
    const t = setTimeout(() => setShowSavedToast(false), 3000);
    return () => clearTimeout(t);
  }, [lastSavedAt]);

  const combinedText = useMemo(() => {
    return segments.map((s) => s.text).join(" ").trim();
  }, [segments]);

  const isAlreadySaved = Boolean(combinedText) && savedContent === combinedText;

  const detectedLanguages = useMemo(() => {
    const set = new Set();
    segments.forEach((seg) => {
      (seg.detectedLanguages || []).forEach((l) => set.add(l));
      if (seg.language) set.add(seg.language);
    });
    return Array.from(set);
  }, [segments]);

  const totalSpeechDuration = useMemo(() => {
    return Number(
      segments.reduce((sum, seg) => sum + (Number(seg.durationSec) || 0), 0).toFixed(2)
    );
  }, [segments]);

  const wordCount = useMemo(() => {
    const full = [combinedText, partialText].filter(Boolean).join(" ").trim();
    return full ? full.split(/\s+/).length : 0;
  }, [combinedText, partialText]);

  const handleSave = async () => {
    if (!combinedText || saveLockRef.current || savedContent === combinedText) return;
    saveLockRef.current = true;
    try {
      const saved = await onSaveTranscript({
        title: title.trim(),
        content: combinedText,
        language,
        detectedLanguages,
        durationSeconds: totalSpeechDuration || elapsedSeconds,
        source: "live",
      });
      if (saved) {
        setSavedContent(combinedText);
        setTitle("");
      }
    } finally {
      saveLockRef.current = false;
    }
  };

  useEffect(() => {
    if (pendingAutoSave && status === "idle") {
      setPendingAutoSave(false);
      if (combinedText && savedContent !== combinedText) {
        handleSave();
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingAutoSave, status, combinedText]);

  const handleStopClick = async () => {
    if (autoSave) {
      setPendingAutoSave(true);
    }
    await stopRecording();
  };

  const handleCopy = async () => {
    const textToCopy = [combinedText, partialText].filter(Boolean).join(" ").trim();
    if (!textToCopy) return;
    await navigator.clipboard.writeText(textToCopy);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  const handleSpeak = () => {
    if (speaking) {
      stopSpeaking();
      setSpeaking(false);
      return;
    }
    const textToSpeak = [combinedText, partialText].filter(Boolean).join(" ").trim();
    if (!textToSpeak) return;

    speakText(textToSpeak, {
      languageHint: language,
      onStart: () => setSpeaking(true),
      onEnd: () => setSpeaking(false),
      onError: () => setSpeaking(false),
    });
  };

  const hasSessionContent =
    isListening ||
    isProcessing ||
    Boolean(combinedText) ||
    Boolean(partialText) ||
    isError ||
    Boolean(warning);

  const stateClass = isListening
    ? "state-recording"
    : isProcessing
      ? "state-processing"
      : isError
        ? "state-error"
        : showSavedToast
          ? "state-saved"
          : "state-ready";

  const stateLabel = isListening
    ? "RECORDING"
    : status === "connecting"
      ? "CONNECTING"
      : status === "stopping"
        ? "PROCESSING"
        : isError
          ? "ERROR"
          : showSavedToast
            ? "SAVED"
            : "READY";

  return (
    <>
      <div className="hero-block">
        <p className="hero-eyebrow">LIVE TRANSCRIPTION</p>
        <h1 className="hero-title">Live speech to text while the conversation is happening</h1>
        <p className="hero-sub">
          Record meetings, interviews, classes, and ideas in the browser in English, Hindi, or mixed Hinglish, then keep the transcript for editing, read-aloud playback, and history.
        </p>
      </div>

      <section className="studio-surface-card">
        <div className="surface-card-head">
          <div className="surface-head-copy">
            <h2>Start a live transcription</h2>
            <p>
              Pick the spoken language before you start when you know it. This keeps the real-time draft easier to review.
            </p>
          </div>

          <div className="surface-head-controls">
            <label className="lang-select-row">
              <span>Language</span>
              <select
                className="es-select"
                value={language}
                onChange={(e) => setLanguage(e.target.value)}
              >
                {LANGUAGE_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </label>

            {devices.length > 0 && (
              <label className="lang-select-row">
                <span>Mic</span>
                <select
                  className="es-select mic-select"
                  value={selectedDeviceId}
                  onChange={(e) => setSelectedDeviceId(e.target.value)}
                  disabled={isListening || isProcessing}
                >
                  <option value="">Default Microphone</option>
                  {devices.map((d, idx) => (
                    <option key={d.deviceId || idx} value={d.deviceId}>
                      {d.label || `Microphone ${idx + 1}`}
                    </option>
                  ))}
                </select>
              </label>
            )}
          </div>
        </div>

        {!hasSessionContent ? (
          <div className="surface-card-body centered-empty">
            <span className="rose-circle">
              <Mic size={32} strokeWidth={2.2} />
            </span>
            <h2 className="empty-hero-title">When you are ready, start speaking</h2>
            <p className="muted-copy">
              A live session runs directly in your browser. You will see a real-time draft while speaking in English, Hindi, or Hinglish, then save and edit it afterward.
            </p>
            <button
              type="button"
              className="btn btn-rose btn-lg"
              onClick={startRecording}
            >
              Start live transcription
            </button>
          </div>
        ) : (
          <div className="surface-card-body active-studio-body">
            <div className="active-top-bar">
              <div className={`status-badge ${stateClass}`}>
                <span className={`status-dot ${stateClass}`} />
                <span>{stateLabel}</span>
                <span className="dot-sep">·</span>
                <span>{formatDuration(elapsedSeconds)}</span>
              </div>

              <span className="audio-spec-label">
                {isListening
                  ? `Listening (${audioStats.deviceLabel || "Microphone active"})`
                  : isProcessing
                    ? "Finalizing complete transcript..."
                    : "Session ready to save or continue"}
              </span>

              <div className="active-mic-btns">
                {!isListening && status !== "stopping" ? (
                  <>
                    <button
                      type="button"
                      className="btn btn-outline btn-sm"
                      onClick={() => {
                        stopSpeaking();
                        setSpeaking(false);
                        clearTranscript();
                        setTitle("");
                        setSavedContent("");
                      }}
                      disabled={isProcessing}
                      title="Reset and start a new transcription"
                    >
                      <RotateCcw size={14} />
                      Reset
                    </button>
                    <button
                      type="button"
                      className="btn btn-rose btn-sm"
                      onClick={startRecording}
                      disabled={isProcessing}
                    >
                      {status === "connecting" ? (
                        <Loader2 size={15} className="spin" />
                      ) : (
                        <Mic size={15} />
                      )}
                      {status === "connecting" ? "Connecting..." : "Resume / Record"}
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    className="btn btn-dark btn-sm"
                    onClick={handleStopClick}
                    disabled={status === "stopping"}
                  >
                    {status === "stopping" ? (
                      <Loader2 size={14} className="spin" />
                    ) : (
                      <Square size={14} />
                    )}
                    {status === "stopping" ? "Finalizing..." : "Stop recording"}
                  </button>
                )}
              </div>
            </div>

            <div className="waveform-box">
              <WaveformVisualizer level={audioLevel} active={isListening} />
            </div>

            {isProcessing && (
              <div className="alert-loading" role="status" aria-live="polite">
                <Loader2 size={16} className="spin" />
                <span>
                  {status === "connecting"
                    ? "Connecting to speech recognition service..."
                    : "Processing and finalizing your transcript..."}
                </span>
              </div>
            )}

            {error && <div className="alert-error">{error}</div>}
            {!error && warning && (
              <div className="alert-warn">
                <AlertTriangle size={15} /> {warning}
              </div>
            )}
            {isListening && audioStats.clipping && (
              <div className="alert-warn">
                <AlertTriangle size={15} /> Microphone input is clipping — lower gain slightly.
              </div>
            )}

            <div className="live-transcript-sheet" aria-live="polite">
              <div className="transcript-meta-bar">
                <span>Live Transcript</span>
                <div className="detected-inline">
                  {showSavedToast && (
                    <span className="saved-pill">
                      <CheckCircle2 size={13} /> Saved
                    </span>
                  )}
                  {detectedLanguages.map((lang) => (
                    <span key={lang} className="lang-tag">
                      {lang.toUpperCase()}
                    </span>
                  ))}
                  <span>
                    {wordCount} {wordCount === 1 ? "word" : "words"}
                  </span>
                </div>
              </div>

              {segments.length === 0 && !partialText ? (
                status === "stopping" ? (
                  <div className="transcript-listening-hint">
                    <p>Finalizing audio transcription...</p>
                  </div>
                ) : (
                  <div className="transcript-listening-hint">
                    <p>Listening... Try saying:</p>
                    <p className="hint-quote">
                      “Today main college ja raha hoon and I have an interview tomorrow.”
                    </p>
                    <p className="hint-quote">
                      “नमस्ते, आज हम speech recognition test कर रहे हैं।”
                    </p>
                  </div>
                )
              ) : (
                <div className="transcript-output-text">
                  {segments.map((seg) => (
                    <span key={seg.id} className="final-span">
                      {seg.text}{" "}
                    </span>
                  ))}
                  {partialText && (
                    <span className="partial-span">
                      {partialText}
                      {isListening && <span className="es-caret" aria-hidden="true" />}
                    </span>
                  )}
                  {!partialText && isListening && (
                    <span className="es-caret" aria-hidden="true" />
                  )}
                </div>
              )}
            </div>

            <div className="live-actions-bar">
              <div className="title-autosave-row">
                <input
                  type="text"
                  className="es-input"
                  placeholder="Optional title (auto-generated if blank)"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                />
                <label className="es-checkbox" title="Automatically save when recording stops">
                  <input
                    type="checkbox"
                    checked={autoSave}
                    onChange={(e) => setAutoSave(e.target.checked)}
                  />
                  <span>Auto-save</span>
                </label>
              </div>

              <div className="action-btn-group">
                <button
                  type="button"
                  className="btn btn-outline btn-sm"
                  onClick={handleCopy}
                  disabled={!combinedText && !partialText}
                >
                  {copied ? <Check size={14} /> : <Copy size={14} />}
                  {copied ? "Copied" : "Copy"}
                </button>

                {isTtsSupported() && (
                  <button
                    type="button"
                    className={`btn btn-outline btn-sm ${speaking ? "active-tts" : ""}`}
                    onClick={handleSpeak}
                    disabled={!combinedText && !partialText}
                  >
                    {speaking ? <VolumeX size={14} /> : <Volume2 size={14} />}
                    {speaking ? "Stop" : "Read Aloud"}
                  </button>
                )}

                <button
                  type="button"
                  className="btn btn-outline btn-sm"
                  onClick={() => {
                    clearTranscript();
                    setSavedContent("");
                  }}
                  disabled={isListening || isProcessing}
                >
                  <Trash2 size={14} /> Clear
                </button>

                <button
                  type="button"
                  className="btn btn-rose btn-sm"
                  onClick={handleSave}
                  disabled={!combinedText || saving || isListening || isProcessing || isAlreadySaved}
                >
                  {isAlreadySaved ? <Check size={14} /> : <Save size={14} />}
                  {saving ? "Saving..." : isAlreadySaved ? "Saved" : "Save"}
                </button>
              </div>
            </div>
          </div>
        )}
      </section>

      <section className="triple-highlights">
        <div className="highlight-pill">
          <span className="highlight-icon">
            <AudioLines size={18} />
          </span>
          <span>Real-time draft</span>
        </div>
        <div className="highlight-pill">
          <span className="highlight-icon">
            <Users size={18} />
          </span>
          <span>English, Hindi &amp; Hinglish</span>
        </div>
        <div className="highlight-pill">
          <span className="highlight-icon">
            <Sparkles size={18} />
          </span>
          <span>Saved in History</span>
        </div>
      </section>
    </>
  );
}
