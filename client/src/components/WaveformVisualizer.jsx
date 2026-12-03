import { useEffect, useRef } from "react";

export function WaveformVisualizer({ level, active }) {
  const canvasRef = useRef(null);
  const historyRef = useRef(new Array(52).fill(0.06));

  useEffect(() => {
    const jitter = active ? 0.85 + Math.random() * 0.3 : 1;
    const next = active ? Math.max(0.08, Math.min(1, level * jitter)) : 0.05;
    historyRef.current = [...historyRef.current.slice(1), next];

    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");

    const dpr = window.devicePixelRatio || 1;
    const displayWidth = canvas.clientWidth || 480;
    const displayHeight = canvas.clientHeight || 58;
    if (canvas.width !== displayWidth * dpr || canvas.height !== displayHeight * dpr) {
      canvas.width = displayWidth * dpr;
      canvas.height = displayHeight * dpr;
    }

    ctx.save();
    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, displayWidth, displayHeight);

    const bars = historyRef.current;
    const gap = 4;
    const barWidth = Math.max(2, (displayWidth - gap * (bars.length - 1)) / bars.length);

    bars.forEach((val, idx) => {
      const centerWeight = 1 - Math.abs(idx / (bars.length - 1) - 0.5) * 0.35;
      const barHeight = Math.max(4, val * centerWeight * (displayHeight - 8));
      const x = idx * (barWidth + gap);
      const y = (displayHeight - barHeight) / 2;

      const gradient = ctx.createLinearGradient(0, y, 0, y + barHeight);
      if (active) {
        gradient.addColorStop(0, "#34d399");
        gradient.addColorStop(0.5, "#10b981");
        gradient.addColorStop(1, "#059669");
      } else {
        gradient.addColorStop(0, "#e3e3e4");
        gradient.addColorStop(1, "#d0d1d5");
      }

      ctx.fillStyle = gradient;
      ctx.beginPath();
      ctx.roundRect(x, y, barWidth, barHeight, 999);
      ctx.fill();
    });

    ctx.restore();
  }, [level, active]);

  return (
    <canvas
      ref={canvasRef}
      className="waveform-canvas"
      aria-label="Live microphone waveform"
    />
  );
}
