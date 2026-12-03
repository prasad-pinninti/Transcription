CREATE DATABASE IF NOT EXISTS realtime_transcription
  CHARACTER SET utf8mb4
  COLLATE utf8mb4_unicode_ci;

USE realtime_transcription;

CREATE TABLE IF NOT EXISTS users (
  id INT AUTO_INCREMENT PRIMARY KEY,
  name VARCHAR(120) NOT NULL,
  email VARCHAR(190) NOT NULL UNIQUE,
  password_hash VARCHAR(255) NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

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
  INDEX idx_transcriptions_language (language),
  CONSTRAINT fk_transcriptions_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
