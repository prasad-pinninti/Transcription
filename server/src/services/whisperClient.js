import { config } from "../config/env.js";

/**
 * Send raw 16kHz PCM16 mono bytes to the Python Faster-Whisper service.
 */
export async function transcribePcmBuffer(
  pcmBuffer,
  { language = "hi-en", vadFilter = true, beamSize = 2, initialPrompt = "" } = {}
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
    throw new Error(`Speech recognition service unreachable (${error.message})`);
  }

  if (!response.ok) {
    const detail = await response.text().catch(() => response.statusText);
    throw new Error(`Whisper service error (${response.status}): ${detail}`);
  }

  return response.json();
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
