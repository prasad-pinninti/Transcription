import { Router } from "express";

function countWords(text) {
  const trimmed = String(text || "").trim();
  if (!trimmed) return 0;
  return trimmed.split(/\s+/).length;
}

function parseDetectedLanguages(raw) {
  if (Array.isArray(raw)) return raw;
  if (typeof raw === "string") {
    try {
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return raw ? raw.split(",").map((s) => s.trim()).filter(Boolean) : [];
    }
  }
  return [];
}

function formatRow(row) {
  return {
    id: row.id,
    userId: row.user_id ?? null,
    title: row.title,
    content: row.content,
    language: row.language,
    detectedLanguages: parseDetectedLanguages(row.detected_languages),
    durationSeconds: Number(row.duration_seconds || 0),
    wordCount: Number(row.word_count || 0),
    source: row.source,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function ownerFilter(req) {
  if (req.user?.id) {
    return { clause: "user_id = ?", params: [req.user.id] };
  }
  return { clause: "user_id IS NULL", params: [] };
}

export function createTranscriptionsRouter(getDbPool) {
  const router = Router();

  // READ (List with search, language filter, and pagination)
  router.get("/", async (req, res, next) => {
    try {
      const pool = getDbPool();
      const q = String(req.query.q || "").trim();
      const language = String(req.query.language || "").trim();
      const page = Math.max(1, Number.parseInt(req.query.page, 10) || 1);
      const limit = Math.min(100, Math.max(1, Number.parseInt(req.query.limit, 10) || 20));
      const offset = (page - 1) * limit;

      const owner = ownerFilter(req);
      const conditions = [owner.clause];
      const params = [...owner.params];

      if (q) {
        conditions.push("(title LIKE ? OR content LIKE ?)");
        params.push(`%${q}%`, `%${q}%`);
      }

      if (language && language !== "all") {
        conditions.push("(language = ? OR detected_languages LIKE ?)");
        params.push(language, `%"${language}"%`);
      }

      const whereClause = `WHERE ${conditions.join(" AND ")}`;

      const [countRows] = await pool.query(
        `SELECT COUNT(*) AS total FROM transcriptions ${whereClause}`,
        params
      );
      const total = Number(countRows[0]?.total || 0);

      const [rows] = await pool.query(
        `SELECT id, user_id, title, content, language, detected_languages, duration_seconds, word_count, source, created_at, updated_at
         FROM transcriptions
         ${whereClause}
         ORDER BY created_at DESC, id DESC
         LIMIT ? OFFSET ?`,
        [...params, limit, offset]
      );

      res.json({
        data: rows.map(formatRow),
        pagination: {
          total,
          page,
          limit,
          totalPages: Math.max(1, Math.ceil(total / limit)),
        },
      });
    } catch (error) {
      next(error);
    }
  });

  // READ (Single item)
  router.get("/:id", async (req, res, next) => {
    try {
      const id = Number.parseInt(req.params.id, 10);
      if (!Number.isInteger(id) || id <= 0) {
        return res.status(400).json({ error: "Invalid transcription id" });
      }

      const owner = ownerFilter(req);
      const pool = getDbPool();
      const [rows] = await pool.query(
        `SELECT id, user_id, title, content, language, detected_languages, duration_seconds, word_count, source, created_at, updated_at
         FROM transcriptions WHERE id = ? AND ${owner.clause}`,
        [id, ...owner.params]
      );

      if (rows.length === 0) {
        return res.status(404).json({ error: "Transcription not found" });
      }

      res.json({ data: formatRow(rows[0]) });
    } catch (error) {
      next(error);
    }
  });

  // CREATE
  router.post("/", async (req, res, next) => {
    try {
      const {
        title,
        content,
        language = "hi-en",
        detectedLanguages = [],
        durationSeconds = 0,
        source = "live",
      } = req.body || {};

      const cleanContent = String(content || "").trim();
      if (!cleanContent) {
        return res.status(400).json({ error: "Transcription content is required" });
      }

      const cleanTitle =
        String(title || "").trim() ||
        cleanContent.split(/\s+/).slice(0, 6).join(" ").slice(0, 80) ||
        "Untitled Transcription";

      const validSource = source === "manual" ? "manual" : "live";
      const safeLang = String(language || "hi-en").slice(0, 32);
      const normalizedDetected = JSON.stringify(parseDetectedLanguages(detectedLanguages));
      const safeDuration = Math.max(0, Number(durationSeconds) || 0);
      const wordCount = countWords(cleanContent);
      const userId = req.user?.id || null;

      const pool = getDbPool();
      const [result] = await pool.query(
        `INSERT INTO transcriptions
          (user_id, title, content, language, detected_languages, duration_seconds, word_count, source)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [userId, cleanTitle.slice(0, 255), cleanContent, safeLang, normalizedDetected, safeDuration, wordCount, validSource]
      );

      const [rows] = await pool.query(
        `SELECT id, user_id, title, content, language, detected_languages, duration_seconds, word_count, source, created_at, updated_at
         FROM transcriptions WHERE id = ?`,
        [result.insertId]
      );

      res.status(201).json({ data: formatRow(rows[0]) });
    } catch (error) {
      next(error);
    }
  });

  // UPDATE
  router.put("/:id", async (req, res, next) => {
    try {
      const id = Number.parseInt(req.params.id, 10);
      if (!Number.isInteger(id) || id <= 0) {
        return res.status(400).json({ error: "Invalid transcription id" });
      }

      const owner = ownerFilter(req);
      const pool = getDbPool();
      const [existingRows] = await pool.query(
        `SELECT id, title, content, language, detected_languages
         FROM transcriptions WHERE id = ? AND ${owner.clause}`,
        [id, ...owner.params]
      );

      if (existingRows.length === 0) {
        return res.status(404).json({ error: "Transcription not found" });
      }

      const existing = existingRows[0];
      const { title, content, language, detectedLanguages } = req.body || {};

      const nextTitle = title !== undefined ? String(title).trim() : existing.title;
      const nextContent = content !== undefined ? String(content).trim() : existing.content;
      const nextLanguage = language !== undefined ? String(language).trim().slice(0, 32) : existing.language;
      const nextDetected =
        detectedLanguages !== undefined
          ? JSON.stringify(parseDetectedLanguages(detectedLanguages))
          : existing.detected_languages;

      if (!nextTitle) {
        return res.status(400).json({ error: "Title cannot be empty" });
      }
      if (!nextContent) {
        return res.status(400).json({ error: "Content cannot be empty" });
      }

      const wordCount = countWords(nextContent);

      await pool.query(
        `UPDATE transcriptions
         SET title = ?, content = ?, language = ?, detected_languages = ?, word_count = ?
         WHERE id = ? AND ${owner.clause}`,
        [nextTitle.slice(0, 255), nextContent, nextLanguage || "hi-en", nextDetected, wordCount, id, ...owner.params]
      );

      const [updatedRows] = await pool.query(
        `SELECT id, user_id, title, content, language, detected_languages, duration_seconds, word_count, source, created_at, updated_at
         FROM transcriptions WHERE id = ?`,
        [id]
      );

      res.json({ data: formatRow(updatedRows[0]) });
    } catch (error) {
      next(error);
    }
  });

  // DELETE
  router.delete("/:id", async (req, res, next) => {
    try {
      const id = Number.parseInt(req.params.id, 10);
      if (!Number.isInteger(id) || id <= 0) {
        return res.status(400).json({ error: "Invalid transcription id" });
      }

      const owner = ownerFilter(req);
      const pool = getDbPool();
      const [result] = await pool.query(
        `DELETE FROM transcriptions WHERE id = ? AND ${owner.clause}`,
        [id, ...owner.params]
      );

      if (result.affectedRows === 0) {
        return res.status(404).json({ error: "Transcription not found" });
      }

      res.json({ deleted: true, id });
    } catch (error) {
      next(error);
    }
  });

  return router;
}
