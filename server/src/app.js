import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import cors from "cors";
import express from "express";
import { config } from "./config/env.js";
import { checkDatabaseHealth, getPool } from "./db/pool.js";
import { createAuthRouter } from "./routes/auth.js";
import { createTranscriptionsRouter } from "./routes/transcriptions.js";
import { checkWhisperHealth, transcribePcmBuffer } from "./services/whisperClient.js";
import { optionalAuth } from "./utils/authToken.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CLIENT_DIST_DIR = path.resolve(__dirname, "../../client/dist");

export function createApp({
  getDbPool = getPool,
  dbHealthCheck = checkDatabaseHealth,
  whisperHealthCheck = checkWhisperHealth,
  transcribePcmFn = transcribePcmBuffer,
} = {}) {
  const app = express();

  app.use(
    cors({
      origin: config.corsOrigin === "*" ? true : config.corsOrigin.split(",").map((s) => s.trim()),
    })
  );
  app.use(express.json({ limit: "2mb" }));

  app.get("/api/health", async (_req, res) => {
    const [db, whisper] = await Promise.all([dbHealthCheck(), whisperHealthCheck()]);
    const allOk = db.ok && whisper.ok;
    res.status(allOk ? 200 : 503).json({
      status: allOk ? "ok" : "degraded",
      server: { ok: true },
      db,
      whisper,
    });
  });

  app.use("/api/auth", createAuthRouter(getDbPool));
  app.use("/api/transcriptions", optionalAuth, createTranscriptionsRouter(getDbPool));

  // Direct PCM16 transcription endpoint for uploaded audio files decoded in browser
  app.post(
    "/api/transcribe-pcm",
    express.raw({ type: "application/octet-stream", limit: "150mb" }),
    async (req, res, next) => {
      try {
        const pcmBuffer = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
        if (pcmBuffer.length < 3200) {
          return res.status(400).json({ error: "Audio clip is too short or empty." });
        }
        const language = String(req.query.language || "hi-en");
        const result = await transcribePcmFn(pcmBuffer, {
          language,
          vadFilter: true,
          beamSize: 3,
        });
        res.json(result);
      } catch (error) {
        next(error);
      }
    }
  );

  // Serve built React frontend in single-host production deployments
  const indexHtmlPath = path.join(CLIENT_DIST_DIR, "index.html");
  if (fs.existsSync(indexHtmlPath)) {
    app.use(express.static(CLIENT_DIST_DIR));
    app.get("*", (req, res, next) => {
      if (req.path.startsWith("/api/") || req.path.startsWith("/ws/")) {
        return next();
      }
      res.sendFile(indexHtmlPath);
    });
  }

  app.use((err, _req, res, _next) => {
    console.error("[Express Error]", err);
    res.status(err.status || 500).json({
      error: err.message || "Internal server error",
    });
  });

  return app;
}
