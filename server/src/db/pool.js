import mysql from "mysql2/promise";
import { config } from "../config/env.js";

let pool = null;

function getBaseConnectionConfig() {
  return {
    host: config.db.host,
    port: config.db.port,
    user: config.db.user,
    password: config.db.password,
    charset: "utf8mb4",
    allowPublicKeyRetrieval: config.db.allowPublicKeyRetrieval,
    ...(config.db.ssl ? { ssl: { rejectUnauthorized: false } } : {}),
  };
}

export function getPool() {
  if (!pool) {
    pool = mysql.createPool({
      ...getBaseConnectionConfig(),
      database: config.db.database,
      waitForConnections: true,
      connectionLimit: 10,
      queueLimit: 0,
    });
  }
  return pool;
}

export async function initDatabase() {
  const bootstrapConn = await mysql.createConnection(getBaseConnectionConfig());

  try {
    await bootstrapConn.query(
      `CREATE DATABASE IF NOT EXISTS \`${config.db.database.replace(/`/g, "")}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`
    );
  } finally {
    await bootstrapConn.end();
  }

  const dbPool = getPool();

  await dbPool.query(`
    CREATE TABLE IF NOT EXISTS users (
      id INT AUTO_INCREMENT PRIMARY KEY,
      name VARCHAR(120) NOT NULL,
      email VARCHAR(190) NOT NULL UNIQUE,
      password_hash VARCHAR(255) NOT NULL,
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await dbPool.query(`
    CREATE TABLE IF NOT EXISTS transcriptions (
      id INT AUTO_INCREMENT PRIMARY KEY,
      user_id INT NULL,
      title VARCHAR(255) NOT NULL,
      content TEXT NOT NULL,
      language VARCHAR(32) NOT NULL DEFAULT 'hi-en',
      detected_languages VARCHAR(128) NOT NULL DEFAULT '[]',
      duration_seconds DECIMAL(8, 2) NOT NULL DEFAULT 0.00,
      word_count INT NOT NULL DEFAULT 0,
      source ENUM('live', 'manual') NOT NULL DEFAULT 'live',
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      INDEX idx_transcriptions_user_id (user_id),
      INDEX idx_transcriptions_created_at (created_at),
      INDEX idx_transcriptions_language (language)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  // Migrate existing transcriptions table if created before users/auth support
  const [cols] = await dbPool.query(
    `SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS
     WHERE TABLE_SCHEMA = ? AND TABLE_NAME = 'transcriptions' AND COLUMN_NAME = 'user_id'`,
    [config.db.database]
  );

  if (cols.length === 0) {
    await dbPool.query(
      `ALTER TABLE transcriptions ADD COLUMN user_id INT NULL AFTER id, ADD INDEX idx_transcriptions_user_id (user_id)`
    );
  }
}

export async function checkDatabaseHealth() {
  try {
    const dbPool = getPool();
    await dbPool.query("SELECT 1");
    return { ok: true };
  } catch (error) {
    return { ok: false, error: error.message };
  }
}
