const DEVANAGARI_RE = /[\u0900-\u097F]/;

export function isTtsSupported() {
  return typeof window !== "undefined" && "speechSynthesis" in window;
}

export function stopSpeaking() {
  if (isTtsSupported()) {
    window.speechSynthesis.cancel();
  }
}

/**
 * Speak multilingual text aloud using the browser's Web Speech Synthesis API.
 * Automatically picks a Hindi voice when Devanagari script is present, or English otherwise.
 */
export function speakText(text, { languageHint = "hi-en", onStart, onEnd, onError } = {}) {
  if (!isTtsSupported()) {
    onError?.(new Error("Text-to-Speech is not supported in this browser."));
    return;
  }

  const trimmed = String(text || "").trim();
  if (!trimmed) return;

  window.speechSynthesis.cancel();

  const utterance = new SpeechSynthesisUtterance(trimmed);
  const hasHindi = DEVANAGARI_RE.test(trimmed);
  const targetLang = hasHindi || languageHint === "hi" ? "hi-IN" : "en-IN";
  utterance.lang = targetLang;
  utterance.rate = 1.0;

  const voices = window.speechSynthesis.getVoices();
  const preferredVoice =
    voices.find((v) => v.lang.toLowerCase() === targetLang.toLowerCase()) ||
    voices.find((v) => v.lang.toLowerCase().startsWith(targetLang.split("-")[0])) ||
    voices.find((v) => v.lang.toLowerCase().startsWith("en"));

  if (preferredVoice) {
    utterance.voice = preferredVoice;
  }

  utterance.onstart = () => onStart?.();
  utterance.onend = () => onEnd?.();
  utterance.onerror = (evt) => onError?.(new Error(evt.error || "Speech synthesis error"));

  window.speechSynthesis.speak(utterance);
}
