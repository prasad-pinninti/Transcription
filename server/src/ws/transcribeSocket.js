import { randomUUID } from "node:crypto";
import { WebSocket, WebSocketServer } from "ws";
import { checkWhisperHealth, transcribePcmBuffer } from "../services/whisperClient.js";

const SAMPLE_RATE = 16000;
const BYTES_PER_SAMPLE = 2;
const BYTES_PER_SECOND = SAMPLE_RATE * BYTES_PER_SAMPLE;

const PRE_ROLL_BYTES = BYTES_PER_SECOND * 1; // Keep 1.0s pre-roll before speech onset
const MIN_AUDIO_BYTES = Math.floor(BYTES_PER_SECOND * 0.3);
const MAX_UTTERANCE_BYTES = BYTES_PER_SECOND * 14;
const OVERLAP_BYTES = BYTES_PER_SECOND * 1;
const MAX_FULL_RETRANSCRIBE_BYTES = BYTES_PER_SECOND * 45;

// Sensitive threshold for laptop/headset mics; Silero VAD in Whisper handles silence filtering
const SPEECH_RMS_THRESHOLD = 0.002;
const PARTIAL_INTERVAL_MS = 2200;
const SILENCE_FINALIZE_MS = 1400;
const CHECK_INTERVAL_MS = 250;
const HEARTBEAT_INTERVAL_MS = 20000;

export function computePcm16Rms(pcmBuffer) {
  const sampleCount = Math.floor(pcmBuffer.length / 2);
  if (sampleCount === 0) return 0;

  let sumSq = 0;
  for (let i = 0; i < sampleCount; i++) {
    const normalized = pcmBuffer.readInt16LE(i * 2) / 32768;
    sumSq += normalized * normalized;
  }
  return Math.sqrt(sumSq / sampleCount);
}

/**
 * Remove overlapping boundary words (case-insensitive) when splitting long utterances with audio overlap.
 */
export function deduplicateBoundaryOverlap(prevText, nextText) {
  const prevClean = String(prevText || "").trim();
  const nextClean = String(nextText || "").trim();
  if (!prevClean || !nextClean) return nextClean;

  const prevWords = prevClean.split(/\s+/);
  const nextWords = nextClean.split(/\s+/);
  const normalize = (w) => w.toLowerCase().replace(/^[.,!?;:"'()-]+|[.,!?;:"'()-]+$/g, "");

  const maxOverlap = Math.min(6, prevWords.length, nextWords.length);
  for (let k = maxOverlap; k >= 1; k--) {
    const prevSlice = prevWords.slice(prevWords.length - k).map(normalize);
    const nextSlice = nextWords.slice(0, k).map(normalize);
    if (prevSlice.every((word, idx) => word && word === nextSlice[idx])) {
      return nextWords.slice(k).join(" ").trim();
    }
  }
  return nextClean;
}

function sendJson(ws, payload) {
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(payload));
  }
}

export function attachTranscribeWebSocket(httpServer, { transcribeFn = transcribePcmBuffer } = {}) {
  const wss = new WebSocketServer({
    server: httpServer,
    path: "/ws/transcribe",
  });

  // Keep cloud/reverse-proxy WebSocket connections alive with periodic ping frames
  const heartbeatInterval = setInterval(() => {
    wss.clients.forEach((client) => {
      if (client.isAlive === false) {
        client.terminate();
        return;
      }
      client.isAlive = false;
      client.ping();
    });
  }, HEARTBEAT_INTERVAL_MS);
  heartbeatInterval.unref?.();

  wss.on("close", () => {
    clearInterval(heartbeatInterval);
  });
  httpServer.once("close", () => {
    clearInterval(heartbeatInterval);
  });

  wss.on("connection", (ws) => {
    const connId = randomUUID().slice(0, 8);
    ws.isAlive = true;
    ws.on("pong", () => {
      ws.isAlive = true;
    });

    let active = false;
    let language = "hi-en";

    let chunks = [];
    let totalBytes = 0;
    let speechDetected = false;
    let lastSpeechAt = 0;
    let lastPartialAt = 0;
    let partialInFlight = false;
    let finalQueue = Promise.resolve();

    let lastFinalText = "";
    let emittedFinalCount = 0;
    let splitOccurred = false;
    let sessionChunks = [];
    let sessionBytes = 0;
    let sessionChunksReceived = 0;
    let lastLogAt = 0;

    function resetUtteranceBuffer() {
      chunks = [];
      totalBytes = 0;
      speechDetected = false;
      lastSpeechAt = 0;
      lastPartialAt = 0;
    }

    function resetSession() {
      resetUtteranceBuffer();
      lastFinalText = "";
      emittedFinalCount = 0;
      splitOccurred = false;
      sessionChunks = [];
      sessionBytes = 0;
      sessionChunksReceived = 0;
      lastLogAt = 0;
    }

    function trimPreRoll() {
      if (totalBytes <= PRE_ROLL_BYTES) return;
      const merged = Buffer.concat(chunks);
      const sliced = merged.subarray(merged.length - PRE_ROLL_BYTES);
      chunks = [sliced];
      totalBytes = sliced.length;
    }

    async function runPartialInference() {
      if (!active || partialInFlight || !speechDetected || totalBytes < MIN_AUDIO_BYTES) {
        return;
      }

      const snapshot = Buffer.concat(chunks);
      partialInFlight = true;
      lastPartialAt = Date.now();

      try {
        const result = await transcribeFn(snapshot, {
          language,
          vadFilter: true,
          beamSize: 1,
        });

        if (active && result?.text) {
          const cleanPartial = splitOccurred
            ? deduplicateBoundaryOverlap(lastFinalText, result.text)
            : result.text.trim();

          if (cleanPartial) {
            sendJson(ws, {
              type: "partial",
              text: cleanPartial,
              language: result.language,
              detectedLanguages: result.detected_languages || [],
              durationSec: result.duration_sec || snapshot.length / BYTES_PER_SECOND,
            });
          }
        }
      } catch (error) {
        console.error(`[WS ${connId}] Partial transcription error:`, error.message);
        sendJson(ws, {
          type: "error",
          message: error.message || "Partial transcription failed",
        });
      } finally {
        partialInFlight = false;
      }
    }

    function enqueueFinalInference(reason = "silence") {
      if (!speechDetected || totalBytes < MIN_AUDIO_BYTES) {
        resetUtteranceBuffer();
        return Promise.resolve();
      }

      const snapshot = Buffer.concat(chunks);
      const langSnapshot = language;
      const isMaxSplit = reason === "max_duration";

      if (isMaxSplit) {
        splitOccurred = true;
        const overlapTail = snapshot.subarray(Math.max(0, snapshot.length - OVERLAP_BYTES));
        chunks = [overlapTail];
        totalBytes = overlapTail.length;
        speechDetected = true;
        lastSpeechAt = Date.now();
        lastPartialAt = Date.now();
      } else {
        resetUtteranceBuffer();
      }

      finalQueue = finalQueue.then(async () => {
        try {
          const durSec = Number((snapshot.length / BYTES_PER_SECOND).toFixed(2));
          console.log(
            `[WS ${connId}] Finalizing utterance reason=${reason} bytes=${snapshot.length} dur=${durSec}s lang=${langSnapshot}`
          );

          const result = await transcribeFn(snapshot, {
            language: langSnapshot,
            vadFilter: true,
            beamSize: 2,
          });

          const rawText = String(result?.text || "").trim();
          const dedupedText = lastFinalText
            ? deduplicateBoundaryOverlap(lastFinalText, rawText)
            : rawText;

          if (dedupedText) {
            lastFinalText = dedupedText;
            emittedFinalCount += 1;
            sendJson(ws, {
              type: "final",
              segmentId: randomUUID(),
              reason,
              text: dedupedText,
              language: result.language,
              detectedLanguages: result.detected_languages || [],
              durationSec: result.duration_sec || durSec,
            });
          } else {
            sendJson(ws, { type: "partial", text: "", clear: true });
          }
        } catch (error) {
          console.error(`[WS ${connId}] Final transcription error:`, error.message);
          sendJson(ws, {
            type: "error",
            message: error.message || "Final transcription failed",
          });
        }
      });

      return finalQueue;
    }

    async function finalizeCompleteSessionOnStop() {
      const langSnapshot = language;
      const fullBuffer = sessionChunks.length > 0 ? Buffer.concat(sessionChunks) : Buffer.alloc(0);

      // Re-transcribe full recorded audio on stop if speech was split OR if no final text
      // has been emitted yet (e.g., softer mics below RMS threshold), up to 45s.
      const shouldRunFullPass =
        fullBuffer.length >= MIN_AUDIO_BYTES &&
        fullBuffer.length <= MAX_FULL_RETRANSCRIBE_BYTES &&
        (splitOccurred || emittedFinalCount === 0);

      if (shouldRunFullPass) {
        await finalQueue;
        resetUtteranceBuffer();

        try {
          const durSec = Number((fullBuffer.length / BYTES_PER_SECOND).toFixed(2));
          console.log(
            `[WS ${connId}] Running full-session final pass bytes=${fullBuffer.length} dur=${durSec}s`
          );
          const result = await transcribeFn(fullBuffer, {
            language: langSnapshot,
            vadFilter: true,
            beamSize: 2,
          });

          if (result?.text && result.text.trim()) {
            emittedFinalCount += 1;
            sendJson(ws, {
              type: "session_final",
              segmentId: randomUUID(),
              text: result.text.trim(),
              language: result.language,
              detectedLanguages: result.detected_languages || [],
              durationSec: result.duration_sec || durSec,
            });
            return;
          }
        } catch (error) {
          console.error(`[WS ${connId}] Full-session pass failed:`, error.message);
          sendJson(ws, {
            type: "error",
            message: error.message || "Transcription service error",
          });
          return;
        }
      } else {
        if (!speechDetected && totalBytes >= MIN_AUDIO_BYTES) {
          speechDetected = true;
        }
        await enqueueFinalInference("stop");
      }

      if (emittedFinalCount === 0) {
        sendJson(ws, {
          type: "no_speech",
          message:
            sessionBytes < MIN_AUDIO_BYTES
              ? "Recording was too short. Please speak for at least 1 second before stopping."
              : "No speech detected in the recorded audio. Check your microphone level or input device.",
        });
      }
    }

    const silenceTimer = setInterval(() => {
      if (!active || !speechDetected) return;
      const now = Date.now();

      if (now - lastSpeechAt >= SILENCE_FINALIZE_MS) {
        enqueueFinalInference("silence");
        return;
      }

      if (!partialInFlight && now - lastPartialAt >= PARTIAL_INTERVAL_MS) {
        runPartialInference();
      }
    }, CHECK_INTERVAL_MS);

    ws.on("message", async (data, isBinary) => {
      if (!isBinary) {
        let msg;
        try {
          msg = JSON.parse(data.toString("utf8"));
        } catch {
          sendJson(ws, { type: "error", message: "Invalid JSON control frame" });
          return;
        }

        if (msg.type === "start") {
          active = true;
          language = msg.language || "hi-en";
          resetSession();
          console.log(`[WS ${connId}] Session started language=${language}`);
          sendJson(ws, { type: "ready", language, sampleRate: SAMPLE_RATE });
          if (transcribeFn === transcribePcmBuffer) {
            // Wake up sleeping Whisper host (e.g. Render free tier) while user starts speaking
            checkWhisperHealth().catch(() => {});
          }
        } else if (msg.type === "config") {
          if (msg.language) {
            language = msg.language;
            console.log(`[WS ${connId}] Language switched to ${language}`);
            sendJson(ws, { type: "config_ack", language });
          }
        } else if (msg.type === "stop") {
          active = false;
          console.log(
            `[WS ${connId}] Stop requested chunks=${sessionChunksReceived} totalBytes=${sessionBytes}`
          );
          await finalizeCompleteSessionOnStop();
          sendJson(ws, { type: "stopped" });
          resetSession();
        }
        return;
      }

      if (!active) return;

      const pcmChunk = Buffer.isBuffer(data) ? data : Buffer.from(data);
      if (pcmChunk.length < 2 || pcmChunk.length % 2 !== 0) return;

      const rms = computePcm16Rms(pcmChunk);
      const now = Date.now();

      chunks.push(pcmChunk);
      totalBytes += pcmChunk.length;
      sessionChunksReceived += 1;

      if (sessionBytes + pcmChunk.length <= MAX_FULL_RETRANSCRIBE_BYTES) {
        sessionChunks.push(pcmChunk);
        sessionBytes += pcmChunk.length;
      }

      if (now - lastLogAt >= 3000) {
        lastLogAt = now;
        console.log(
          `[WS ${connId}] audio chunks=${sessionChunksReceived} uttBytes=${totalBytes} rms=${rms.toFixed(4)} speech=${speechDetected}`
        );
      }

      if (rms >= SPEECH_RMS_THRESHOLD) {
        if (!speechDetected) {
          speechDetected = true;
          lastPartialAt = now;
        }
        lastSpeechAt = now;
      } else if (!speechDetected) {
        trimPreRoll();
      }

      if (speechDetected && totalBytes >= MAX_UTTERANCE_BYTES) {
        enqueueFinalInference("max_duration");
      } else if (
        speechDetected &&
        !partialInFlight &&
        totalBytes >= MIN_AUDIO_BYTES &&
        now - lastPartialAt >= PARTIAL_INTERVAL_MS
      ) {
        runPartialInference();
      }
    });

    ws.on("close", () => {
      console.log(`[WS ${connId}] Disconnected`);
      active = false;
      clearInterval(silenceTimer);
      resetSession();
    });

    ws.on("error", (err) => {
      console.error(`[WS ${connId}] Socket error:`, err.message);
      active = false;
      clearInterval(silenceTimer);
      resetSession();
    });

    sendJson(ws, { type: "connected", sampleRate: SAMPLE_RATE });
  });

  return wss;
}
