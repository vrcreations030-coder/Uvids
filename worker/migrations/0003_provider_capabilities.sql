PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS provider_capabilities (
  id TEXT PRIMARY KEY,
  provider_id TEXT NOT NULL REFERENCES provider_registry(id) ON DELETE CASCADE,
  platform_id TEXT NOT NULL REFERENCES platform_registry(id) ON DELETE CASCADE,
  operation TEXT NOT NULL,
  access_mode TEXT NOT NULL CHECK (access_mode IN ('official_api','public_page','user_upload','not_available')),
  format TEXT,
  status TEXT NOT NULL CHECK (status IN ('unverified','eligible','restricted','unavailable')) DEFAULT 'unverified',
  evidence_url TEXT,
  verified_at TEXT,
  UNIQUE(provider_id, platform_id, operation, access_mode, format)
);

CREATE INDEX IF NOT EXISTS idx_provider_capabilities_route
  ON provider_capabilities(platform_id, operation, access_mode, status, format);
