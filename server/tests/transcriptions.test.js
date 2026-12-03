import assert from "node:assert/strict";
import http from "node:http";
import { after, before, describe, it } from "node:test";
import WebSocket from "ws";
import { createApp } from "../src/app.js";
import { transcribePcmBuffer } from "../src/services/whisperClient.js";
import {
  attachTranscribeWebSocket,
  computePcm16Rms,
  deduplicateBoundaryOverlap,
} from "../src/ws/transcribeSocket.js";

function createMockPool() {
  const users = [];
  const store = [];
  let nextUserId = 1;
  let nextId = 1;

  return {
    async query(sql, params = []) {
      const normalized = sql.replace(/\s+/g, " ").trim().toUpperCase();

      if (normalized.startsWith("SELECT ID FROM USERS WHERE EMAIL = ?")) {
        return [users.filter((u) => u.email === params[0]).map((u) => ({ id: u.id }))];
      }

      if (normalized.startsWith("INSERT INTO USERS")) {
        const [name, email, password_hash] = params;
        const row = {
          id: nextUserId++,
          name,
          email,
          password_hash,
          created_at: new Date().toISOString(),
        };
        users.push(row);
        return [{ insertId: row.id }];
      }

      if (normalized.startsWith("SELECT ID, NAME, EMAIL, PASSWORD_HASH, CREATED_AT FROM USERS WHERE EMAIL = ?")) {
        return [users.filter((u) => u.email === params[0])];
      }

      if (normalized.startsWith("SELECT ID, NAME, EMAIL, CREATED_AT FROM USERS WHERE ID = ?")) {
        return [users.filter((u) => u.id === Number(params[0]))];
      }

      if (normalized.startsWith("SELECT COUNT(*)")) {
        const filtered = filterRows(store, sql, params);
        return [[{ total: filtered.length }]];
      }

      if (normalized.startsWith("SELECT ID, TITLE, CONTENT") && normalized.includes("WHERE ID = ?")) {
        const id = Number(params[0]);
        const ownerFiltered = filterOwner(store, sql, params.slice(1));
        return [ownerFiltered.filter((r) => r.id === id)];
      }

      if (normalized.startsWith("SELECT ID, USER_ID, TITLE, CONTENT") && normalized.includes("WHERE ID = ?")) {
        const id = Number(params[0]);
        const ownerFiltered = sql.includes("user_id = ?")
          ? filterOwner(store, sql, params.slice(1))
          : store;
        return [ownerFiltered.filter((r) => r.id === id)];
      }

      if (normalized.startsWith("SELECT ID, USER_ID, TITLE, CONTENT")) {
        const filtered = filterRows(store, sql, params);
        const limit = Number(params[params.length - 2] ?? 20);
        const offset = Number(params[params.length - 1] ?? 0);
        const sorted = [...filtered].sort((a, b) => b.id - a.id);
        return [sorted.slice(offset, offset + limit)];
      }

      if (normalized.startsWith("INSERT INTO TRANSCRIPTIONS")) {
        const [user_id, title, content, language, detected_languages, duration_seconds, word_count, source] =
          params;
        const now = new Date().toISOString();
        const row = {
          id: nextId++,
          user_id: user_id ?? null,
          title,
          content,
          language,
          detected_languages,
          duration_seconds,
          word_count,
          source,
          created_at: now,
          updated_at: now,
        };
        store.push(row);
        return [{ insertId: row.id }];
      }

      if (normalized.startsWith("UPDATE TRANSCRIPTIONS")) {
        const [title, content, language, detected_languages, word_count, id] = params;
        const ownerFiltered = filterOwner(store, sql, params.slice(6));
        const row = ownerFiltered.find((r) => r.id === Number(id));
        if (!row) return [{ affectedRows: 0 }];
        row.title = title;
        row.content = content;
        row.language = language;
        row.detected_languages = detected_languages;
        row.word_count = word_count;
        row.updated_at = new Date().toISOString();
        return [{ affectedRows: 1 }];
      }

      if (normalized.startsWith("DELETE FROM TRANSCRIPTIONS")) {
        const id = Number(params[0]);
        const ownerFiltered = filterOwner(store, sql, params.slice(1));
        const target = ownerFiltered.find((r) => r.id === id);
        if (!target) return [{ affectedRows: 0 }];
        const idx = store.indexOf(target);
        store.splice(idx, 1);
        return [{ affectedRows: 1 }];
      }

      throw new Error(`Unhandled mock SQL: ${sql}`);
    },
  };
}

function filterOwner(store, sql, ownerParams) {
  if (sql.includes("user_id = ?")) {
    const uid = Number(ownerParams[0]);
    return store.filter((r) => r.user_id === uid);
  }
  if (sql.includes("user_id IS NULL")) {
    return store.filter((r) => r.user_id === null);
  }
  return store;
}

function filterRows(store, sql, params) {
  let idx = 0;
  let result = [...store];

  if (sql.includes("user_id = ?")) {
    const uid = Number(params[idx++]);
    result = result.filter((r) => r.user_id === uid);
  } else if (sql.includes("user_id IS NULL")) {
    result = result.filter((r) => r.user_id === null);
  }

  if (sql.includes("title LIKE ? OR content LIKE ?")) {
    const pattern = String(params[idx] || "").replace(/^%|%$/g, "").toLowerCase();
    idx += 2;
    result = result.filter(
      (r) => r.title.toLowerCase().includes(pattern) || r.content.toLowerCase().includes(pattern)
    );
  }

  if (sql.includes("language = ? OR detected_languages LIKE ?")) {
    const lang = String(params[idx] || "");
    const detectedMatch = String(params[idx + 1] || "").replace(/^%|%$/g, "");
    result = result.filter(
      (r) => r.language === lang || String(r.detected_languages).includes(detectedMatch)
    );
  }

  return result;
}

describe("Server Auth, REST CRUD API, and WebSocket Streaming", () => {
  let server;
  let baseUrl;
  let wsUrl;

  before(async () => {
    const mockPool = createMockPool();
    const app = createApp({
      getDbPool: () => mockPool,
      dbHealthCheck: async () => ({ ok: true }),
      whisperHealthCheck: async () => ({ ok: true, model_loaded: true, model_size: "small" }),
      transcribePcmFn: async () => ({
        text: "Uploaded audio transcribed cleanly.",
        language: "en",
        detected_languages: ["en"],
        duration_sec: 1.5,
      }),
    });

    server = http.createServer(app);
    attachTranscribeWebSocket(server, {
      transcribeFn: async (pcmBuffer, opts) => {
        const sec = Number((pcmBuffer.length / 32000).toFixed(2));
        return {
          text: "नमस्ते, this is a real-time multilingual test.",
          language: opts.language === "en" ? "en" : "hi",
          detected_languages: ["hi", "en"],
          duration_sec: sec,
        };
      },
    });

    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address();
    baseUrl = `http://127.0.0.1:${port}`;
    wsUrl = `ws://127.0.0.1:${port}/ws/transcribe`;
  });

  after(async () => {
    await new Promise((resolve) => server.close(resolve));
  });

  it("reports healthy status from /api/health", async () => {
    const res = await fetch(`${baseUrl}/api/health`);
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.status, "ok");
    assert.equal(body.db.ok, true);
    assert.equal(body.whisper.ok, true);
  });

  it("registers, logs in, verifies /me, and isolates user transcripts", async () => {
    // Register user A
    const regA = await fetch(`${baseUrl}/api/auth/register`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "Aarav", email: "aarav@example.com", password: "secret123" }),
    });
    assert.equal(regA.status, 201);
    const jsonA = await regA.json();
    assert.ok(jsonA.token);
    assert.equal(jsonA.user.email, "aarav@example.com");

    // Login user A
    const loginA = await fetch(`${baseUrl}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "aarav@example.com", password: "secret123" }),
    });
    assert.equal(loginA.status, 200);
    const tokenA = (await loginA.json()).token;

    // Verify /me
    const meRes = await fetch(`${baseUrl}/api/auth/me`, {
      headers: { Authorization: `Bearer ${tokenA}` },
    });
    assert.equal(meRes.status, 200);
    assert.equal((await meRes.json()).user.name, "Aarav");

    // Create transcript as User A
    const createA = await fetch(`${baseUrl}/api/transcriptions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${tokenA}`,
      },
      body: JSON.stringify({
        title: "Aarav Private Note",
        content: "Today main college ja raha hoon",
        language: "hi-en",
      }),
    });
    assert.equal(createA.status, 201);
    const createdA = (await createA.json()).data;

    // Register User B and verify User B cannot see User A's note
    const regB = await fetch(`${baseUrl}/api/auth/register`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "Meera", email: "meera@example.com", password: "secret123" }),
    });
    const tokenB = (await regB.json()).token;

    const listB = await fetch(`${baseUrl}/api/transcriptions`, {
      headers: { Authorization: `Bearer ${tokenB}` },
    });
    assert.equal((await listB.json()).data.length, 0);

    const getAbyB = await fetch(`${baseUrl}/api/transcriptions/${createdA.id}`, {
      headers: { Authorization: `Bearer ${tokenB}` },
    });
    assert.equal(getAbyB.status, 404);
  });

  it("supports full CRUD lifecycle on /api/transcriptions", async () => {
    const createRes = await fetch(`${baseUrl}/api/transcriptions`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        title: "Hinglish Meeting Note",
        content: "नमस्ते team, today we deploy the backend.",
        language: "hi-en",
        detectedLanguages: ["hi", "en"],
        durationSeconds: 4.5,
      }),
    });
    assert.equal(createRes.status, 201);
    const created = (await createRes.json()).data;
    assert.equal(created.wordCount, 7);
    assert.deepEqual(created.detectedLanguages, ["hi", "en"]);

    const listRes = await fetch(`${baseUrl}/api/transcriptions?q=deploy`);
    assert.equal(listRes.status, 200);
    const listJson = await listRes.json();
    assert.equal(listJson.data.length, 1);

    const getRes = await fetch(`${baseUrl}/api/transcriptions/${created.id}`);
    assert.equal(getRes.status, 200);
    assert.equal((await getRes.json()).data.title, "Hinglish Meeting Note");

    const updateRes = await fetch(`${baseUrl}/api/transcriptions/${created.id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        title: "Updated Hinglish Note",
        content: "नमस्ते team, deployment complete!",
      }),
    });
    assert.equal(updateRes.status, 200);
    const updated = (await updateRes.json()).data;
    assert.equal(updated.title, "Updated Hinglish Note");
    assert.equal(updated.wordCount, 4);

    const delRes = await fetch(`${baseUrl}/api/transcriptions/${created.id}`, { method: "DELETE" });
    assert.equal(delRes.status, 200);
    assert.equal((await delRes.json()).deleted, true);

    const missingRes = await fetch(`${baseUrl}/api/transcriptions/${created.id}`);
    assert.equal(missingRes.status, 404);
  });

  it("validates empty content on POST", async () => {
    const res = await fetch(`${baseUrl}/api/transcriptions`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title: "Empty", content: "   " }),
    });
    assert.equal(res.status, 400);
  });

  it("computes PCM16 RMS correctly", () => {
    const silent = Buffer.alloc(64);
    assert.equal(computePcm16Rms(silent), 0);

    const loud = Buffer.alloc(64);
    for (let i = 0; i < 32; i++) {
      loud.writeInt16LE(16384, i * 2);
    }
    assert.ok(computePcm16Rms(loud) > 0.49);
  });

  it("streams PCM16 audio over WebSocket and emits final multilingual transcript", async () => {
    const messages = [];
    const ws = new WebSocket(wsUrl);

    await new Promise((resolve, reject) => {
      ws.once("open", resolve);
      ws.once("error", reject);
    });

    ws.on("message", (raw) => {
      messages.push(JSON.parse(raw.toString("utf8")));
    });

    ws.send(JSON.stringify({ type: "start", language: "hi-en" }));

    const pcm = Buffer.alloc(19200);
    for (let i = 0; i < pcm.length / 2; i++) {
      pcm.writeInt16LE(Math.floor(Math.sin(i / 10) * 12000), i * 2);
    }
    ws.send(pcm);
    ws.send(JSON.stringify({ type: "stop" }));

    await new Promise((resolve) => {
      const check = setInterval(() => {
        if (messages.some((m) => m.type === "stopped")) {
          clearInterval(check);
          resolve();
        }
      }, 25);
    });

    ws.close();
    const finalMsg = messages.find((m) => m.type === "final" || m.type === "session_final");
    assert.ok(finalMsg, "Expected a final or session_final transcript message");
    assert.equal(finalMsg.text, "नमस्ते, this is a real-time multilingual test.");
    assert.deepEqual(finalMsg.detectedLanguages, ["hi", "en"]);
  });

  it("still transcribes low-volume soft microphone audio on stop instead of dropping it", async () => {
    const messages = [];
    const ws = new WebSocket(wsUrl);

    await new Promise((resolve, reject) => {
      ws.once("open", resolve);
      ws.once("error", reject);
    });
    ws.on("message", (raw) => messages.push(JSON.parse(raw.toString("utf8"))));

    ws.send(JSON.stringify({ type: "start", language: "en" }));
    // Very quiet 0.6s audio (amplitude 30 => rms ~ 0.0006 < SPEECH_RMS_THRESHOLD)
    const quietPcm = Buffer.alloc(19200);
    for (let i = 0; i < quietPcm.length / 2; i++) {
      quietPcm.writeInt16LE(Math.floor(Math.sin(i / 10) * 30), i * 2);
    }
    ws.send(quietPcm);
    ws.send(JSON.stringify({ type: "stop" }));

    await new Promise((resolve) => {
      const check = setInterval(() => {
        if (messages.some((m) => m.type === "stopped")) {
          clearInterval(check);
          resolve();
        }
      }, 25);
    });

    ws.close();
    const sessionFinal = messages.find((m) => m.type === "session_final");
    assert.ok(sessionFinal, "Expected session_final even for soft microphone input");
    assert.equal(sessionFinal.text, "नमस्ते, this is a real-time multilingual test.");
  });

  it("deduplicates overlapping words at chunk boundaries", () => {
    assert.equal(
      deduplicateBoundaryOverlap(
        "Today main college ja raha hoon",
        "ja raha hoon, and I have an interview tomorrow."
      ),
      "and I have an interview tomorrow."
    );
  });

  it("retries transient 502 responses and formats HTML gateway pages cleanly", async () => {
    const originalFetch = globalThis.fetch;
    let calls = 0;

    globalThis.fetch = async () => {
      calls += 1;
      if (calls === 1) {
        return new Response("<!DOCTYPE html><html><title>502</title><body>Bad Gateway</body></html>", {
          status: 502,
          headers: { "Content-Type": "text/html" },
        });
      }
      return new Response(JSON.stringify({ text: "hello after retry", detected_languages: ["en"] }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    };

    try {
      const recovered = await transcribePcmBuffer(Buffer.alloc(3200), { retryDelayMs: 5 });
      assert.equal(calls, 2);
      assert.equal(recovered.text, "hello after retry");

      calls = 0;
      globalThis.fetch = async () => {
        calls += 1;
        return new Response("<!DOCTYPE html><html><title>502</title><body>Bad Gateway</body></html>", {
          status: 502,
          headers: { "Content-Type": "text/html" },
        });
      };

      await assert.rejects(
        () => transcribePcmBuffer(Buffer.alloc(3200), { retryDelayMs: 5 }),
        (err) =>
          err.message.includes("HTTP 502") &&
          !err.message.includes("<!DOCTYPE html") &&
          !err.message.includes("<html")
      );
      assert.equal(calls, 2);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});
