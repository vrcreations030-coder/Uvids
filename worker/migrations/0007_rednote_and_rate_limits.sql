INSERT OR IGNORE INTO platform_registry (id, display_name, status, created_at, updated_at)
VALUES ('rednote', 'RedNote', 'catalogued', '2026-12-22T00:00:00.000Z', '2026-12-22T00:00:00.000Z');

CREATE TABLE IF NOT EXISTS rate_limits (
  key_hash TEXT PRIMARY KEY,
  window_start INTEGER NOT NULL,
  count INTEGER NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_rate_limits_window ON rate_limits (window_start);
