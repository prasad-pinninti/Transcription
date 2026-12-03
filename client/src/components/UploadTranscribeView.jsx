import { useRef, useState } from "react";
import { Check, Copy, FileAudio, Save, Upload, Volume2, VolumeX } from "lucide-react";
import { resampleFloat32ToInt16Pcm } from "../hooks/useAudioStream";
import { transcribePcmFile } from "../services/api";
import { isTtsSupported, speakText, stopSpeaking } from "../utils/tts";

const LANGUAGE_OPTIONS = [
  { value: "hi-en", label: "Hindi + English (Multilingual)" },
  { value: "auto", label: "Auto detect" },
  { value: "hi", label: "Hindi (हिन्दी)" },
  { value: "en", label: "English" },
];

// 30 seconds at 16 kHz mono Int16 (960,000 bytes) keeps each request fast and under limits
const CHUNK_DURATION_BYTES = 16000 * 2 * 30;
const MIN_PCM_BYTES = 3200; // 0.1s at 16 kHz mono Int16
const MAX_AUDIO_FILE_BYTES = 100 * 1024 * 1024; // 100 MB raw upload guard
const SUPPORTED_AUDIO_EXT_RE = /\.(wav|mp3|m4a|ogg|oga|opus|webm|aac|flac|mp4)$/i;
const UNSUPPORTED_AUDIO_MIME_RE = /^audio\/(x-)?mid(i)?$/i;

function validateAudioFile(file) {
  if (!file || file.size === 0) {
    return "The selected audio file is empty. Please choose a valid audio recording.";
  }
  if (file.size > MAX_AUDIO_FILE_BYTES) {
    return "Audio file is too large (maximum 100 MB). Please upload a smaller recording.";
  }

  const mime = String(file.type || "").trim().toLowerCase();
  const name = String(file.name || "");
  if (mime && UNSUPPORTED_AUDIO_MIME_RE.test(mime)) {
    return "MIDI files are not supported. Please upload a WAV, MP3, M4A, OGG, WebM, AAC, or FLAC audio recording.";
  }

  const hasSupportedMime =
    (mime.startsWith("audio/") && !UNSUPPORTED_AUDIO_MIME_RE.test(mime)) ||
    mime === "video/webm" ||
    mime === "video/mp4" ||
    mime === "application/ogg";

  // Reject explicit non-audio MIME types (e.g. text/plain, application/pdf, image/*) even if renamed
  if (mime && mime !== "application/octet-stream" && !hasSupportedMime) {
    return `Invalid file type (${mime}). Please select a supported audio file (WAV, MP3, M4A, OGG, WebM, AAC, or FLAC).`;
  }

  if ((!mime || mime === "application/octet-stream") && !SUPPORTED_AUDIO_EXT_RE.test(name)) {
    const extMatch = name.match(/\.([^.]+)$/);
    const extLabel = extMatch ? `.${extMatch[1].toLowerCase()}` : "unknown";
    return `Unsupported audio format (${extLabel}). Supported formats: WAV, MP3, M4A, OGG, WebM, AAC, and FLAC.`;
  }

  return "";
}

function mixToMonoFloat32(audioBuffer) {
  const { numberOfChannels, length } = audioBuffer;
  if (numberOfChannels === 1) {
    return audioBuffer.getChannelData(0);
  }
  const mixed = new Float32Array(length);
  for (let ch = 0; ch < numberOfChannels; ch++) {
    const channelData = audioBuffer.getChannelData(ch);
    for (let i = 0; i < length; i++) {
      mixed[i] += channelData[i] / numberOfChannels;
    }
  }
  return mixed;
}

export function UploadTranscribeView({ onSaveTranscript, saving }) {
  const [language, setLanguage] = useState("hi-en");
  const [fileName, setFileName] = useState("");
  const [processing, setProcessing] = useState(false);
  const [progressText, setProgressText] = useState("");
  const [error, setError] = useState("");
  const [result, setResult] = useState(null);
  const [title, setTitle] = useState("");
  const [copied, setCopied] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const [savedNotice, setSavedNotice] = useState(false);
  const saveLockRef = useRef(false);

  const handleFileChange = async (e) => {
    const file = e.target.files?.[0];
    // Reset input value so users can re-select the same file after an error
    e.target.value = "";
    if (!file) return;

    setError("");
    setResult(null);
    setSavedNotice(false);

    const validationError = validateAudioFile(file);
    if (validationError) {
      setFileName("");
      setTitle("");
      setError(validationError);
      return;
    }

    setFileName(file.name);
    setTitle(file.name.replace(/\.[^.]+$/, ""));

    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) {
      setError("Your browser does not support audio decoding.");
      return;
    }

    setProcessing(true);
    setProgressText("Decoding audio file...");

    try {
      const arrayBuffer = await file.arrayBuffer();
      const ctx = new AudioCtx();
      let pcm16Buffer;
      try {
        let audioBuffer;
        try {
          audioBuffer = await ctx.decodeAudioData(arrayBuffer);
        } catch {
          throw new Error(
            "Could not decode this audio file. Please make sure it is a valid WAV, MP3, M4A, OGG, WebM, AAC, or FLAC recording."
          );
        }
        if (!audioBuffer || audioBuffer.numberOfChannels === 0 || audioBuffer.length === 0) {
          throw new Error("The uploaded file does not contain a valid audio track.");
        }
        const mono = mixToMonoFloat32(audioBuffer);
        pcm16Buffer = resampleFloat32ToInt16Pcm(mono, audioBuffer.sampleRate);
      } finally {
        await ctx.close().catch(() => {});
      }

      const totalBytes = pcm16Buffer.byteLength;
      if (totalBytes < MIN_PCM_BYTES) {
        setError("Audio clip is too short or empty to transcribe (minimum 0.1 seconds).");
        return;
      }

      if (totalBytes <= CHUNK_DURATION_BYTES) {
        setProgressText(`Transcribing ${file.name}...`);
        const data = await transcribePcmFile(pcm16Buffer, language);
        setResult(data);
      } else {
        const totalChunks = Math.ceil(totalBytes / CHUNK_DURATION_BYTES);
        const textParts = [];
        const langSet = new Set();
        let totalDuration = 0;

        for (let i = 0; i < totalChunks; i++) {
          setProgressText(`Transcribing ${file.name} (part ${i + 1} of ${totalChunks})...`);
          const start = i * CHUNK_DURATION_BYTES;
          const end = Math.min(totalBytes, start + CHUNK_DURATION_BYTES);
          const slice = pcm16Buffer.slice(start, end);
          if (slice.byteLength < MIN_PCM_BYTES) continue;

          const chunkRes = await transcribePcmFile(slice, language);
          if (chunkRes?.text) {
            textParts.push(chunkRes.text.trim());
          }
          (chunkRes?.detected_languages || []).forEach((l) => langSet.add(l));
          totalDuration += Number(chunkRes?.duration_sec || 0);
        }

        setResult({
          text: textParts.join(" ").trim(),
          detected_languages: Array.from(langSet),
          duration_sec: Number(totalDuration.toFixed(2)),
        });
      }
    } catch (err) {
      setError(err.message || "Could not decode or transcribe this audio file.");
    } finally {
      setProcessing(false);
      setProgressText("");
    }
  };

  const handleCopy = async () => {
    if (!result?.text) return;
    await navigator.clipboard.writeText(result.text);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  const handleSpeak = () => {
    if (speaking) {
      stopSpeaking();
      setSpeaking(false);
      return;
    }
    if (!result?.text) return;
    speakText(result.text, {
      languageHint: language,
      onStart: () => setSpeaking(true),
      onEnd: () => setSpeaking(false),
      onError: () => setSpeaking(false),
    });
  };

  const handleSave = async () => {
    if (!result?.text || savedNotice || saveLockRef.current) return;
    saveLockRef.current = true;
    try {
      const ok = await onSaveTranscript({
        title: title.trim() || fileName || "Audio Upload",
        content: result.text,
        language,
        detectedLanguages: result.detected_languages || [],
        durationSeconds: result.duration_sec || 0,
        source: "manual",
      });
      if (ok) {
        setSavedNotice(true);
      }
    } finally {
      saveLockRef.current = false;
    }
  };

  return (
    <div className="page-container">
      <div className="hero-block">
        <p className="hero-eyebrow">AUDIO FILE TRANSCRIPTION</p>
        <h1 className="hero-title">Transcribe audio recordings in English, Hindi, or Hinglish</h1>
        <p className="hero-sub">
          Upload an audio recording from your device to transcribe English, Hindi, or mixed Hinglish speech.
        </p>
      </div>

      <section className="studio-surface-card">
        <div className="surface-card-head">
          <div>
            <h2>Upload an audio file</h2>
            <p>Supports WAV, MP3, M4A, OGG, and WebM audio files directly in the browser.</p>
          </div>
          <label className="lang-select-row">
            <span>Language</span>
            <select
              className="es-select"
              value={language}
              onChange={(e) => setLanguage(e.target.value)}
              disabled={processing}
            >
              {LANGUAGE_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </label>
        </div>

        <div className="surface-card-body">
          <div className="upload-dropzone">
            <span className="rose-circle">
              <FileAudio size={30} />
            </span>
            <h3>{processing ? progressText || `Transcribing ${fileName}...` : "Choose an audio file to transcribe"}</h3>
            <p className="muted-copy">
              {fileName && !processing
                ? `Selected: ${fileName}`
                : "Audio is processed cleanly and converted into an editable transcript."}
            </p>
            <label className={`btn btn-rose upload-label ${processing ? "disabled" : ""}`}>
              <Upload size={16} />
              {processing ? "Processing audio..." : "Select audio file"}
              <input
                type="file"
                accept="audio/*,.wav,.mp3,.m4a,.ogg,.oga,.opus,.webm,.aac,.flac"
                hidden
                onChange={handleFileChange}
                disabled={processing}
              />
            </label>
          </div>

          {error && (
            <div className="alert-error" role="alert">
              {error}
            </div>
          )}

          {result && (
            <div className="upload-result-box">
              <div className="transcript-meta-bar">
                <span>Transcribed Text</span>
                <div className="detected-inline">
                  {(result.detected_languages || []).map((l) => (
                    <span key={l} className="lang-tag">
                      {l.toUpperCase()}
                    </span>
                  ))}
                  <span>{result.duration_sec}s</span>
                </div>
              </div>

              <p className="transcript-output-text">
                {result.text || "No speech detected in this audio file."}
              </p>

              {result.text && (
                <div className="live-actions-bar">
                  <input
                    type="text"
                    className="es-input"
                    placeholder="Transcript title"
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                  />
                  <div className="action-btn-group">
                    <button type="button" className="btn btn-outline btn-sm" onClick={handleCopy}>
                      {copied ? <Check size={14} /> : <Copy size={14} />}
                      {copied ? "Copied" : "Copy"}
                    </button>
                    {isTtsSupported() && (
                      <button type="button" className="btn btn-outline btn-sm" onClick={handleSpeak}>
                        {speaking ? <VolumeX size={14} /> : <Volume2 size={14} />}
                        {speaking ? "Stop" : "Read Aloud"}
                      </button>
                    )}
                    <button
                      type="button"
                      className="btn btn-rose btn-sm"
                      onClick={handleSave}
                      disabled={saving || savedNotice}
                    >
                      {savedNotice ? <Check size={14} /> : <Save size={14} />}
                      {savedNotice ? "Saved" : saving ? "Saving..." : "Save to History"}
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
