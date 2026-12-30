CREATE TABLE IF NOT EXISTS cf_users (
  id CHAR(24) CHARACTER SET ascii COLLATE ascii_bin NOT NULL PRIMARY KEY,
  email VARCHAR(254) COLLATE utf8mb4_bin NOT NULL,
  first_name VARCHAR(100) NOT NULL,
  last_name VARCHAR(100) NOT NULL,
  password_hash VARCHAR(255) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  legacy_salt CHAR(32) CHARACTER SET ascii COLLATE ascii_bin DEFAULT NULL,
  admin TINYINT(1) NOT NULL DEFAULT 0,
  disabled TINYINT(1) NOT NULL DEFAULT 0,
  verification_required TINYINT(1) NOT NULL DEFAULT 0,
  account_version BIGINT UNSIGNED NOT NULL DEFAULT 0,
  created_at DATETIME(3) DEFAULT NULL,
  last_login_at DATETIME(3) DEFAULT NULL,
  email_verified_at DATETIME(3) DEFAULT NULL,
  verification_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin DEFAULT NULL,
  verification_expires_at DATETIME(3) DEFAULT NULL,
  verification_sent_at DATETIME(3) DEFAULT NULL,
  UNIQUE KEY cf_user_email (email),
  UNIQUE KEY cf_user_verification (verification_hash),
  KEY cf_user_status (disabled,email)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS cf_sessions (
  token_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL PRIMARY KEY,
  user_id CHAR(24) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  account_version BIGINT UNSIGNED NOT NULL DEFAULT 0,
  expires_at DATETIME(3) NOT NULL,
  KEY cf_session_user (user_id),
  KEY cf_session_expiry (expires_at),
  CONSTRAINT cf_session_account FOREIGN KEY (user_id) REFERENCES cf_users(id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS cf_auth_attempts (
  client_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL PRIMARY KEY,
  attempts INT UNSIGNED NOT NULL,
  reset_at DATETIME(3) NOT NULL,
  KEY cf_attempt_expiry (reset_at)
) ENGINE=InnoDB;
