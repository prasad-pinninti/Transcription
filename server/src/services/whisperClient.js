import { config } from "../config/env.js";

const RETRYABLE_GATEWAY_STATUSES = new Set([502, 503, 504]);
const RETRY_DELAY_MS = 2000;

function formatWhisperErrorDetail(status, rawDetail, statusText) {
  const trimmed = (rawDetail || "").trim();
  if (!trimmed) {
    return statusText || `HTTP ${status}`;
  }

  // Strip HTML proxy error pages (e.g. Render/Cloudflare 502) into a concise user-facing message
  if (
    /^<!doctype\s+html/i.test(trimmed) ||
    /^<html/i.test(trimmed) ||
    trimmed.includes("<html")
  ) {
    return `Speech recognition service is temporarily unavailable or restarting (HTTP ${status}). Please wait a few seconds and try again.`;
  }

  return trimmed.length > 300 ? `${trimmed.slice(0, 300)}...` : trimmed;
}

/**
 * Send raw 16kHz PCM16 mono bytes to the Python Faster-Whisper service.
 */
export async function transcribePcmBuffer(
  pcmBuffer,
  {
    language = "hi-en",
    vadFilter = true,
    beamSize = 2,
    initialPrompt = "",
    retryDelayMs = RETRY_DELAY_MS,
  } = {}
) {
  const params = new URLSearchParams({
    language: language || "hi-en",
    sample_rate: "16000",
    vad_filter: String(Boolean(vadFilter)),
    beam_size: String(beamSize),
  });
  if (initialPrompt) {
    params.set("initial_prompt", initialPrompt);
  }

  const maxAttempts = 2;
  let lastError;

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    let response;
    try {
      response = await fetch(`${config.whisperServiceUrl}/transcribe/pcm?${params.toString()}`, {
        method: "POST",
        headers: {
          "Content-Type": "application/octet-stream",
        },
        body: pcmBuffer,
        signal: AbortSignal.timeout(90000),
      });
    } catch (error) {
      lastError = new Error(`Speech recognition service unreachable (${error.message})`);
      if (attempt < maxAttempts) {
        await new Promise((resolve) => setTimeout(resolve, retryDelayMs));
        continue;
      }
      throw lastError;
    }

    if (!response.ok) {
      const rawDetail = await response.text().catch(() => response.statusText);
      const formatted = formatWhisperErrorDetail(response.status, rawDetail, response.statusText);
      lastError = new Error(
        formatted.startsWith("Speech recognition service")
          ? formatted
          : `Whisper service error (${response.status}): ${formatted}`
      );
      if (attempt < maxAttempts && RETRYABLE_GATEWAY_STATUSES.has(response.status)) {
        await new Promise((resolve) => setTimeout(resolve, retryDelayMs));
        continue;
      }
      throw lastError;
    }

    return response.json();
  }

  throw lastError;
}

export async function checkWhisperHealth() {
  try {
    const response = await fetch(`${config.whisperServiceUrl}/health`, {
      signal: AbortSignal.timeout(3000),
    });
    if (!response.ok) {
      return { ok: false, error: `HTTP ${response.status}` };
    }
    const data = await response.json();
    return { ok: Boolean(data.model_loaded), ...data };
  } catch (error) {
    return { ok: false, error: error.message };
  }
}
