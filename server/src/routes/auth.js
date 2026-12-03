import { Router } from "express";
import { hashPassword, requireAuth, signAuthToken, verifyPassword } from "../utils/authToken.js";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function sanitizeUser(row) {
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    createdAt: row.created_at,
  };
}

export function createAuthRouter(getDbPool) {
  const router = Router();

  router.post("/register", async (req, res, next) => {
    try {
      const name = String(req.body?.name || "").trim();
      const email = String(req.body?.email || "").trim().toLowerCase();
      const password = String(req.body?.password || "");

      if (!name || name.length < 2) {
        return res.status(400).json({ error: "Full name must be at least 2 characters." });
      }
      if (!EMAIL_RE.test(email)) {
        return res.status(400).json({ error: "Please enter a valid email address." });
      }
      if (password.length < 6) {
        return res.status(400).json({ error: "Password must be at least 6 characters." });
      }

      const pool = getDbPool();
      const [existing] = await pool.query(`SELECT id FROM users WHERE email = ?`, [email]);
      if (existing.length > 0) {
        return res.status(409).json({ error: "An account with this email already exists." });
      }

      const passwordHash = hashPassword(password);
      const [result] = await pool.query(
        `INSERT INTO users (name, email, password_hash) VALUES (?, ?, ?)`,
        [name.slice(0, 120), email.slice(0, 190), passwordHash]
      );

      const [rows] = await pool.query(
        `SELECT id, name, email, created_at FROM users WHERE id = ?`,
        [result.insertId]
      );
      const user = sanitizeUser(rows[0]);
      const token = signAuthToken(user);

      res.status(201).json({ user, token });
    } catch (error) {
      next(error);
    }
  });

  router.post("/login", async (req, res, next) => {
    try {
      const email = String(req.body?.email || "").trim().toLowerCase();
      const password = String(req.body?.password || "");

      if (!EMAIL_RE.test(email) || !password) {
        return res.status(400).json({ error: "Email and password are required." });
      }

      const pool = getDbPool();
      const [rows] = await pool.query(
        `SELECT id, name, email, password_hash, created_at FROM users WHERE email = ?`,
        [email]
      );

      if (rows.length === 0 || !verifyPassword(password, rows[0].password_hash)) {
        return res.status(401).json({ error: "Invalid email or password." });
      }

      const user = sanitizeUser(rows[0]);
      const token = signAuthToken(user);
      res.json({ user, token });
    } catch (error) {
      next(error);
    }
  });

  router.get("/me", requireAuth, async (req, res, next) => {
    try {
      const pool = getDbPool();
      const [rows] = await pool.query(
        `SELECT id, name, email, created_at FROM users WHERE id = ?`,
        [req.user.id]
      );
      if (rows.length === 0) {
        return res.status(404).json({ error: "Account not found." });
      }
      res.json({ user: sanitizeUser(rows[0]) });
    } catch (error) {
      next(error);
    }
  });

  return router;
}
