import { useCallback, useEffect, useRef, useState } from "react";
import { getWebSocketUrl } from "../services/api";

const TARGET_SAMPLE_RATE = 16000;

/**
 * Downsample Float32 mono audio to 16 kHz Int16 PCM using box-averaged anti-aliasing
 * when inputSampleRate > 16000, preventing high-frequency aliasing distortion.
 */
export function resampleFloat32ToInt16Pcm(float32Buffer, inputSampleRate) {
  const input = float32Buffer instanceof Float32Array ? float32Buffer : new Float32Array(float32Buffer);
  if (!input.length) return new ArrayBuffer(0);

  if (inputSampleRate === TARGET_SAMPLE_RATE) {
    const pcm16 = new Int16Array(input.length);
    for (let i = 0; i < input.length; i++) {
      const s = Math.max(-1, Math.min(1, input[i]));
      pcm16[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
    }
    return pcm16.buffer;
  }

  const ratio = inputSampleRate / TARGET_SAMPLE_RATE;
  const outputLength = Math.max(1, Math.floor(input.length / ratio));
  const pcm16 = new Int16Array(outputLength);

  if (ratio > 1) {
    for (let i = 0; i < outputLength; i++) {
      const start = Math.floor(i * ratio);
      const end = Math.min(input.length, Math.max(start + 1, Math.floor((i + 1) * ratio)));
      let sum = 0;
      for (let j = start; j < end; j++) {
        sum += input[j];
      }
      const avg = Math.max(-1, Math.min(1, sum / (end - start)));
      pcm16[i] = avg < 0 ? avg * 0x8000 : avg * 0x7fff;
    }
  } else {
    for (let i = 0; i < outputLength; i++) {
      const srcIdx = i * ratio;
      const low = Math.floor(srcIdx);
      const high = Math.min(input.length - 1, low + 1);
      const frac = srcIdx - low;
      const s = Math.max(-1, Math.min(1, input[low] * (1 - frac) + input[high] * frac));
      pcm16[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
    }
  }

  return pcm16.buffer;
}

export function useAudioStream({ language, onFinalSegment }) {
  const [status, setStatus] = useState("idle"); // idle | connecting | listening | stopping | error
  const [error, setError] = useState("");
  const [warning, setWarning] = useState("");
  const [partialText, setPartialText] = useState("");
  const [segments, setSegments] = useState([]);
  const [audioLevel, setAudioLevel] = useState(0);
  const [elapsedSeconds, setElapsedSeconds] = useState(0);

  const [devices, setDevices] = useState([]);
  const [selectedDeviceId, setSelectedDeviceId] = useState("");
  const [audioStats, setAudioStats] = useState({
    deviceLabel: "",
    inputSampleRate: 0,
    targetSampleRate: TARGET_SAMPLE_RATE,
    channels: 1,
    chunksSent: 0,
    bytesSent: 0,
    clipping: false,
  });

  const wsRef = useRef(null);
  const statusRef = useRef("idle");
  const audioCtxRef = useRef(null);
  const streamRef = useRef(null);
  const nodeRef = useRef(null);
  const timerRef = useRef(null);
  const onFinalRef = useRef(onFinalSegment);
  const languageRef = useRef(language);
  const stopTimeoutRef = useRef(null);
  const silenceWarnTimerRef = useRef(null);
  const hadNonZeroAudioRef = useRef(false);
  const expectedCloseRef = useRef(false);
  const partialTextRef = useRef("");
  const segmentsRef = useRef([]);
  const baseSegmentCountRef = useRef(0);

  useEffect(() => {
    partialTextRef.current = partialText;
  }, [partialText]);

  useEffect(() => {
    segmentsRef.current = segments;
  }, [segments]);

  const refreshDevices = useCallback(async () => {
    if (!navigator.mediaDevices?.enumerateDevices) return;
    try {
      const list = await navigator.mediaDevices.enumerateDevices();
      const mics = list.filter((d) => d.kind === "audioinput");
      setDevices(mics);
    } catch {
      // ignore enumeration errors before permission
    }
  }, []);

  useEffect(() => {
    refreshDevices();
    if (navigator.mediaDevices?.addEventListener) {
      navigator.mediaDevices.addEventListener("devicechange", refreshDevices);
      return () => navigator.mediaDevices.removeEventListener("devicechange", refreshDevices);
    }
  }, [refreshDevices]);

  useEffect(() => {
    onFinalRef.current = onFinalSegment;
  }, [onFinalSegment]);

  useEffect(() => {
    languageRef.current = language;
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type: "config", language }));
    }
  }, [language]);

  const cleanupAudio = useCallback(async () => {
    if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (silenceWarnTimerRef.current) {
      clearTimeout(silenceWarnTimerRef.current);
      silenceWarnTimerRef.current = null;
    }

    if (nodeRef.current) {
      try {
        nodeRef.current.disconnect();
      } catch {
        // ignore disconnect errors
      }
      nodeRef.current = null;
    }

    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }

    if (audioCtxRef.current) {
      try {
        await audioCtxRef.current.close();
      } catch {
        // ignore close errors
      }
      audioCtxRef.current = null;
    }

    setAudioLevel(0);
  }, []);

  const setStreamStatus = useCallback((nextOrUpdater) => {
    setStatus((prev) => {
      const next = typeof nextOrUpdater === "function" ? nextOrUpdater(prev) : nextOrUpdater;
      statusRef.current = next;
      return next;
    });
  }, []);

  const startRecording = useCallback(async () => {
    if (
      statusRef.current === "listening" ||
      statusRef.current === "connecting" ||
      statusRef.current === "stopping"
    ) {
      return;
    }
    statusRef.current = "connecting";
    setError("");
    setWarning("");
    setStreamStatus("connecting");
    setPartialText("");
    setElapsedSeconds(0);
    hadNonZeroAudioRef.current = false;
    expectedCloseRef.current = false;
    baseSegmentCountRef.current = segmentsRef.current.length;

    try {
      if (!navigator.mediaDevices?.getUserMedia) {
        throw new Error("Microphone API is unavailable in this browser context.");
      }

      const audioConstraints = {
        channelCount: 1,
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
        ...(selectedDeviceId ? { deviceId: { exact: selectedDeviceId } } : {}),
      };

      const stream = await navigator.mediaDevices.getUserMedia({ audio: audioConstraints });
      streamRef.current = stream;
      await refreshDevices();

      const activeTrack = stream.getAudioTracks()[0];
      const trackSettings = activeTrack?.getSettings?.() || {};
      const deviceLabel = activeTrack?.label || "Default Microphone";

      const wsUrl = getWebSocketUrl();
      const ws = new WebSocket(wsUrl);
      ws.binaryType = "arraybuffer";
      wsRef.current = ws;

      await new Promise((resolve, reject) => {
        const connectTimer = setTimeout(() => {
          reject(new Error(`Timed out connecting to live transcription server (${wsUrl}).`));
        }, 25000);

        ws.onopen = () => {
          clearTimeout(connectTimer);
          resolve();
        };
        ws.onerror = () => {
          clearTimeout(connectTimer);
          reject(new Error(`Could not connect to live transcription server (${wsUrl}).`));
        };
      });

      ws.onmessage = (event) => {
        let msg;
        try {
          msg = JSON.parse(event.data);
        } catch {
          return;
        }

        if (msg.type === "partial") {
          const nextPartial = msg.clear ? "" : msg.text || "";
          partialTextRef.current = nextPartial;
          setPartialText(nextPartial);
        } else if (msg.type === "final") {
          partialTextRef.current = "";
          setPartialText("");
          const segment = {
            id: msg.segmentId || `${Date.now()}-${Math.random()}`,
            text: msg.text,
            language: msg.language,
            detectedLanguages: msg.detectedLanguages || [],
            durationSec: msg.durationSec || 0,
            timestamp: new Date().toISOString(),
          };
          setSegments((prev) => {
            const next = prev.some((s) => s.id === segment.id) ? prev : [...prev, segment];
            segmentsRef.current = next;
            return next;
          });
          onFinalRef.current?.(segment);
        } else if (msg.type === "session_final") {
          partialTextRef.current = "";
          setPartialText("");
          const fullSegment = {
            id: msg.segmentId || `session-${Date.now()}`,
            text: msg.text,
            language: msg.language,
            detectedLanguages: msg.detectedLanguages || [],
            durationSec: msg.durationSec || 0,
            timestamp: new Date().toISOString(),
          };
          setSegments((prev) => {
            const next = [...prev.slice(0, baseSegmentCountRef.current), fullSegment];
            segmentsRef.current = next;
            return next;
          });
          onFinalRef.current?.(fullSegment);
        } else if (msg.type === "no_speech") {
          // Promote visible partial text if Whisper emitted no final segment
          if (segmentsRef.current.length === baseSegmentCountRef.current && partialTextRef.current.trim()) {
            const fallbackSeg = {
              id: `partial-fallback-${Date.now()}`,
              text: partialTextRef.current.trim(),
              language: languageRef.current,
              detectedLanguages: [],
              durationSec: 0,
              timestamp: new Date().toISOString(),
            };
            setSegments((prev) => {
              const next = [...prev, fallbackSeg];
              segmentsRef.current = next;
              return next;
            });
            partialTextRef.current = "";
            setPartialText("");
          } else {
            setWarning(msg.message || "No speech detected in that recording.");
          }
        } else if (msg.type === "stopped") {
          if (stopTimeoutRef.current) {
            clearTimeout(stopTimeoutRef.current);
            stopTimeoutRef.current = null;
          }
          expectedCloseRef.current = true;
          if (segmentsRef.current.length === baseSegmentCountRef.current && partialTextRef.current.trim()) {
            const fallbackSeg = {
              id: `partial-fallback-${Date.now()}`,
              text: partialTextRef.current.trim(),
              language: languageRef.current,
              detectedLanguages: [],
              durationSec: 0,
              timestamp: new Date().toISOString(),
            };
            setSegments((prev) => {
              const next = [...prev, fallbackSeg];
              segmentsRef.current = next;
              return next;
            });
          }
          partialTextRef.current = "";
          setPartialText("");
          setStreamStatus("idle");
          ws.close(1000, "Session complete");
        } else if (msg.type === "error") {
          setError(msg.message || "Transcription error");
        }
      };

      ws.onerror = () => {
        setError("Live transcription WebSocket connection encountered an error.");
      };

      ws.onclose = (evt) => {
        if (stopTimeoutRef.current) {
          clearTimeout(stopTimeoutRef.current);
          stopTimeoutRef.current = null;
        }
        cleanupAudio();
        if (!expectedCloseRef.current) {
          setError(
            (prev) =>
              prev ||
              `Live transcription connection closed unexpectedly (code ${evt?.code || "unknown"}). Please try again.`
          );
          setStreamStatus("error");
        } else {
          setStreamStatus((curr) => (curr === "error" ? curr : "idle"));
        }
      };

      ws.send(JSON.stringify({ type: "start", language: languageRef.current }));

      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      const audioCtx = new AudioCtx({ sampleRate: TARGET_SAMPLE_RATE });
      audioCtxRef.current = audioCtx;
      if (audioCtx.state === "suspended") {
        await audioCtx.resume();
      }

      const source = audioCtx.createMediaStreamSource(stream);
      const actualSampleRate = audioCtx.sampleRate;

      setAudioStats({
        deviceLabel,
        inputSampleRate: actualSampleRate,
        targetSampleRate: TARGET_SAMPLE_RATE,
        channels: trackSettings.channelCount || 1,
        chunksSent: 0,
        bytesSent: 0,
        clipping: false,
      });

      const forwardSamples = (floatBuffer, rms, peak, reportedRate) => {
        const effectiveRate = reportedRate || actualSampleRate;
        if (rms > 0.0004) {
          hadNonZeroAudioRef.current = true;
          setWarning("");
        }
        setAudioLevel(Math.min(1, rms * 6.5));

        if (ws.readyState === WebSocket.OPEN) {
          const pcm16Buffer = resampleFloat32ToInt16Pcm(floatBuffer, effectiveRate);
          if (pcm16Buffer.byteLength > 0) {
            ws.send(pcm16Buffer);
            setAudioStats((prev) => ({
              ...prev,
              chunksSent: prev.chunksSent + 1,
              bytesSent: prev.bytesSent + pcm16Buffer.byteLength,
              clipping: peak >= 0.98,
            }));
          }
        }
      };

      const silentGain = audioCtx.createGain();
      silentGain.gain.value = 0;
      silentGain.connect(audioCtx.destination);

      let workletAttached = false;
      if (audioCtx.audioWorklet) {
        try {
          await audioCtx.audioWorklet.addModule("/pcm-processor.js");
          const workletNode = new AudioWorkletNode(audioCtx, "pcm16-processor");
          workletNode.port.onmessage = (evt) => {
            forwardSamples(evt.data.samples, evt.data.rms, evt.data.peak, evt.data.sampleRate);
          };
          source.connect(workletNode);
          workletNode.connect(silentGain);
          nodeRef.current = workletNode;
          workletAttached = true;
        } catch {
          // Fall back to ScriptProcessorNode if AudioWorklet fails to load on host/CSP
          workletAttached = false;
        }
      }

      if (!workletAttached) {
        const processor = audioCtx.createScriptProcessor(2048, 1, 1);
        processor.onaudioprocess = (evt) => {
          const channel = evt.inputBuffer.getChannelData(0);
          const copy = new Float32Array(channel);
          let sumSq = 0;
          let peak = 0;
          for (let i = 0; i < copy.length; i++) {
            const s = copy[i];
            sumSq += s * s;
            const abs = Math.abs(s);
            if (abs > peak) peak = abs;
          }
          forwardSamples(copy.buffer, Math.sqrt(sumSq / copy.length), peak, actualSampleRate);
        };
        source.connect(processor);
        processor.connect(silentGain);
        nodeRef.current = processor;
      }

      setStreamStatus("listening");
      const startedAt = Date.now();
      timerRef.current = setInterval(() => {
        setElapsedSeconds(Math.floor((Date.now() - startedAt) / 1000));
      }, 500);

      silenceWarnTimerRef.current = setTimeout(() => {
        if (!hadNonZeroAudioRef.current) {
          setWarning(
            `No audio signal detected from "${deviceLabel}". Check your microphone mute switch or select another mic.`
          );
        }
      }, 4000);
    } catch (err) {
      expectedCloseRef.current = true;
      await cleanupAudio();
      if (wsRef.current) {
        try {
          wsRef.current.close();
        } catch {
          // ignore
        }
        wsRef.current = null;
      }
      setError(err.message || "Microphone initialization failed");
      setStreamStatus("error");
    }
  }, [cleanupAudio, refreshDevices, selectedDeviceId, setStreamStatus]);

  const stopRecording = useCallback(async () => {
    if (statusRef.current !== "listening" && statusRef.current !== "connecting") return;
    statusRef.current = "stopping";
    setStreamStatus("stopping");
    await cleanupAudio();

    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ type: "stop" }));
      stopTimeoutRef.current = setTimeout(() => {
        if (ws.readyState === WebSocket.OPEN) {
          expectedCloseRef.current = true;
          setError("Server timed out finalizing the transcript. Please try again.");
          setStreamStatus("error");
          ws.close();
        }
      }, 60000);
    } else {
      setStreamStatus("idle");
    }
  }, [cleanupAudio, setStreamStatus]);

  const clearTranscript = useCallback(() => {
    segmentsRef.current = [];
    partialTextRef.current = "";
    baseSegmentCountRef.current = 0;
    setSegments([]);
    setPartialText("");
    setElapsedSeconds(0);
    setError("");
    setWarning("");
    setStreamStatus("idle");
  }, [setStreamStatus]);

  useEffect(() => {
    return () => {
      expectedCloseRef.current = true;
      if (stopTimeoutRef.current) clearTimeout(stopTimeoutRef.current);
      cleanupAudio();
      if (wsRef.current) {
        try {
          wsRef.current.close();
        } catch {
          // ignore
        }
      }
    };
  }, [cleanupAudio]);

  return {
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
    refreshDevices,
    audioStats,
    startRecording,
    stopRecording,
    clearTranscript,
    setSegments,
  };
}
