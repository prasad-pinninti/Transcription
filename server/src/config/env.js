import dotenv from "dotenv";

dotenv.config();

export const config = {
  port: Number(process.env.PORT || 5000),
  corsOrigin: process.env.CORS_ORIGIN || "http://localhost:5173",
  db: {
    host: process.env.DB_HOST || "localhost",
    port: Number(process.env.DB_PORT || 3306),
    user: process.env.DB_USER || "root",
    password: process.env.DB_PASSWORD || "",
    database: process.env.DB_NAME || "realtime_transcription",
    ssl: process.env.DB_SSL === "true",
    allowPublicKeyRetrieval:
      process.env.DB_ALLOW_PUBLIC_KEY_RETRIEVAL !== undefined
        ? process.env.DB_ALLOW_PUBLIC_KEY_RETRIEVAL === "true"
        : ["localhost", "127.0.0.1", "::1"].includes(process.env.DB_HOST || "localhost"),
  },
  whisperServiceUrl: (
  process.env.WHISPER_SERVICE_URL ||
  "https://transcription-whisper-iavj.onrender.com"
).replace(/\/+$/, ""),
  authSecret: process.env.AUTH_SECRET || "dev-local-transcription-secret-change-in-prod",
  authTokenTtlSeconds: Number(process.env.AUTH_TOKEN_TTL_SECONDS || 60 * 60 * 24 * 7),
};
