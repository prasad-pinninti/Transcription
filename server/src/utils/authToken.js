import crypto from "node:crypto";
import { config } from "../config/env.js";

export function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString("hex");
  const derived = crypto.scryptSync(String(password), salt, 64).toString("hex");
  return `${salt}:${derived}`;
}

export function verifyPassword(password, storedHash) {
  if (!storedHash || !storedHash.includes(":")) return false;
  const [salt, keyHex] = storedHash.split(":");
  const keyBuf = Buffer.from(keyHex, "hex");
  const derived = crypto.scryptSync(String(password), salt, 64);
  if (keyBuf.length !== derived.length) return false;
  return crypto.timingSafeEqual(keyBuf, derived);
}

function base64UrlEncode(objOrStr) {
  const str = typeof objOrStr === "string" ? objOrStr : JSON.stringify(objOrStr);
  return Buffer.from(str, "utf8").toString("base64url");
}

function base64UrlDecode(segment) {
  return Buffer.from(segment, "base64url").toString("utf8");
}

export function signAuthToken(user) {
  const header = base64UrlEncode({ alg: "HS256", typ: "JWT" });
  const nowSec = Math.floor(Date.now() / 1000);
  const payload = base64UrlEncode({
    sub: user.id,
    email: user.email,
    name: user.name,
    iat: nowSec,
    exp: nowSec + config.authTokenTtlSeconds,
  });

  const data = `${header}.${payload}`;
  const sig = crypto.createHmac("sha256", config.authSecret).update(data).digest("base64url");
  return `${data}.${sig}`;
}

export function verifyAuthToken(token) {
  if (!token || typeof token !== "string") return null;
  const parts = token.split(".");
  if (parts.length !== 3) return null;

  const [header, payload, signature] = parts;
  const data = `${header}.${payload}`;
  const expectedSig = crypto
    .createHmac("sha256", config.authSecret)
    .update(data)
    .digest("base64url");

  const sigBuf = Buffer.from(signature);
  const expectedBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(sigBuf, expectedBuf)) {
    return null;
  }

  try {
    const parsed = JSON.parse(base64UrlDecode(payload));
    const nowSec = Math.floor(Date.now() / 1000);
    if (!parsed.exp || parsed.exp < nowSec || !parsed.sub) {
      return null;
    }
    return {
      id: Number(parsed.sub),
      email: parsed.email,
      name: parsed.name,
    };
  } catch {
    return null;
  }
}

export function extractBearerToken(req) {
  const authHeader = req.headers?.authorization || "";
  if (!authHeader.startsWith("Bearer ")) return null;
  return authHeader.slice(7).trim() || null;
}

export function optionalAuth(req, _res, next) {
  const token = extractBearerToken(req);
  if (token) {
    req.user = verifyAuthToken(token);
  } else {
    req.user = null;
  }
  next();
}

export function requireAuth(req, res, next) {
  const token = extractBearerToken(req);
  const user = token ? verifyAuthToken(token) : null;
  if (!user) {
    return res.status(401).json({ error: "Authentication required. Please log in." });
  }
  req.user = user;
  next();
}
