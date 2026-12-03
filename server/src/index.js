import http from "node:http";
import { config } from "./config/env.js";
import { initDatabase } from "./db/pool.js";
import { createApp } from "./app.js";
import { attachTranscribeWebSocket } from "./ws/transcribeSocket.js";

async function bootstrap() {
  try {
    await initDatabase();
    console.log(`[DB] MySQL connected and schema ready (${config.db.database})`);
  } catch (error) {
    console.warn(
      `[DB] Warning: Could not initialize MySQL (${error.message}). Live streaming still works; check server/.env for DB CRUD.`
    );
  }

  const app = createApp();
  const server = http.createServer(app);
  attachTranscribeWebSocket(server);

  server.listen(config.port, () => {
    console.log(`[Server] Express & WebSocket server listening on http://localhost:${config.port}`);
  });
}

bootstrap();
