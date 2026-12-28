CREATE TABLE IF NOT EXISTS mobile_sessions (
  digest CHAR(64) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
  user_id INT NOT NULL,
  binding CHAR(64) CHARACTER SET ascii NOT NULL,
  expires_at DATETIME NOT NULL,
  INDEX mobile_session_expiry (expires_at)
) ENGINE=InnoDB;
