PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS platform_registry (
  id TEXT PRIMARY KEY,
  display_name TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('catalogued','verified','limited','disabled')) DEFAULT 'catalogued',
  last_verified_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS platform_capabilities (
  id TEXT PRIMARY KEY,
  platform_id TEXT NOT NULL REFERENCES platform_registry(id) ON DELETE CASCADE,
  operation TEXT NOT NULL,
  access_mode TEXT NOT NULL CHECK (access_mode IN ('official_api','public_page','user_upload','not_available')),
  format TEXT,
  status TEXT NOT NULL CHECK (status IN ('unverified','eligible','restricted','unavailable')) DEFAULT 'unverified',
  evidence_url TEXT,
  verified_at TEXT,
  UNIQUE(platform_id, operation, access_mode, format)
);

CREATE TABLE IF NOT EXISTS provider_registry (
  id TEXT PRIMARY KEY,
  display_name TEXT NOT NULL,
  adapter_key TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL CHECK (status IN ('unconfigured','configured','healthy','degraded','disabled')) DEFAULT 'unconfigured',
  allowed_operations_json TEXT NOT NULL DEFAULT '[]',
  terms_reviewed_at TEXT,
  last_health_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS provider_health_logs (
  id TEXT PRIMARY KEY,
  provider_id TEXT NOT NULL REFERENCES provider_registry(id) ON DELETE CASCADE,
  status TEXT NOT NULL,
  latency_ms INTEGER,
  http_status INTEGER,
  error_code TEXT,
  checked_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS agent_activity_logs (
  id TEXT PRIMARY KEY,
  job_id TEXT REFERENCES media_jobs(id) ON DELETE SET NULL,
  agent_task_id TEXT REFERENCES agent_tasks(id) ON DELETE SET NULL,
  agent_id TEXT NOT NULL,
  event_type TEXT NOT NULL,
  detail_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS security_events (
  id TEXT PRIMARY KEY,
  severity TEXT NOT NULL CHECK (severity IN ('info','low','medium','high','critical')),
  event_type TEXT NOT NULL,
  subject_id TEXT,
  detail_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS usage_analytics (
  id TEXT PRIMARY KEY,
  event_type TEXT NOT NULL,
  actor_id TEXT,
  job_id TEXT REFERENCES media_jobs(id) ON DELETE SET NULL,
  units REAL NOT NULL DEFAULT 1,
  detail_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS cost_records (
  id TEXT PRIMARY KEY,
  job_id TEXT REFERENCES media_jobs(id) ON DELETE SET NULL,
  provider_id TEXT REFERENCES provider_registry(id) ON DELETE SET NULL,
  cost_amount REAL NOT NULL DEFAULT 0 CHECK (cost_amount >= 0),
  currency TEXT NOT NULL DEFAULT 'USD',
  cost_type TEXT NOT NULL,
  detail_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS storage_retention_records (
  id TEXT PRIMARY KEY,
  object_key_hash TEXT NOT NULL,
  storage_provider TEXT NOT NULL,
  retention_until TEXT NOT NULL,
  deleted_at TEXT,
  state TEXT NOT NULL CHECK (state IN ('pending','deleted','error')) DEFAULT 'pending',
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS hourly_reports (
  id TEXT PRIMARY KEY,
  period_start TEXT NOT NULL,
  period_end TEXT NOT NULL,
  report_json TEXT NOT NULL,
  generated_at TEXT NOT NULL,
  UNIQUE(period_start, period_end)
);

CREATE TABLE IF NOT EXISTS system_settings (
  setting_key TEXT PRIMARY KEY,
  setting_value_json TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_platform_capabilities_platform ON platform_capabilities(platform_id, operation);
CREATE INDEX IF NOT EXISTS idx_provider_health_recent ON provider_health_logs(provider_id, checked_at);
CREATE INDEX IF NOT EXISTS idx_agent_activity_job_time ON agent_activity_logs(job_id, created_at);
CREATE INDEX IF NOT EXISTS idx_security_events_severity_time ON security_events(severity, created_at);
CREATE INDEX IF NOT EXISTS idx_usage_analytics_time ON usage_analytics(created_at, event_type);
CREATE INDEX IF NOT EXISTS idx_cost_records_time ON cost_records(created_at, cost_type);
CREATE INDEX IF NOT EXISTS idx_retention_due ON storage_retention_records(state, retention_until);
CREATE INDEX IF NOT EXISTS idx_hourly_reports_period ON hourly_reports(period_start DESC);

INSERT OR IGNORE INTO platform_registry (id, display_name, status, created_at, updated_at) VALUES
  ('youtube', 'YouTube', 'catalogued', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  ('instagram', 'Instagram', 'catalogued', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  ('tiktok', 'TikTok', 'catalogued', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  ('facebook', 'Facebook', 'catalogued', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  ('vimeo', 'Vimeo', 'catalogued', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  ('x', 'X', 'catalogued', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  ('reddit', 'Reddit', 'catalogued', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  ('twitch', 'Twitch', 'catalogued', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  ('dailymotion', 'Dailymotion', 'catalogued', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  ('soundcloud', 'SoundCloud', 'catalogued', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  ('pinterest', 'Pinterest', 'catalogued', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  ('linkedin', 'LinkedIn', 'catalogued', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  ('snapchat', 'Snapchat', 'catalogued', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  ('rumble', 'Rumble', 'catalogued', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  ('kick', 'Kick', 'catalogued', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  ('bandcamp', 'Bandcamp', 'catalogued', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  ('mixcloud', 'Mixcloud', 'catalogued', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  ('threads', 'Threads', 'catalogued', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  ('tumblr', 'Tumblr', 'catalogued', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  ('bilibili', 'Bilibili', 'catalogued', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  ('odysee', 'Odysee', 'catalogued', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP);
