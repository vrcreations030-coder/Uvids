PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS media_jobs (
  id TEXT PRIMARY KEY,
  task_type TEXT NOT NULL CHECK (task_type IN ('inspect','download','transcribe','creator_pack')),
  state TEXT NOT NULL CHECK (state IN ('queued','running','succeeded','failed','cancelled')) DEFAULT 'queued',
  request_json TEXT NOT NULL,
  policy_code TEXT NOT NULL,
  idempotency_key TEXT UNIQUE,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS agent_tasks (
  id TEXT PRIMARY KEY,
  job_id TEXT NOT NULL REFERENCES media_jobs(id) ON DELETE CASCADE,
  agent_id TEXT NOT NULL,
  sequence_no INTEGER NOT NULL CHECK (sequence_no > 0),
  state TEXT NOT NULL CHECK (state IN ('planned','queued','running','succeeded','failed','skipped')) DEFAULT 'planned',
  attempt_count INTEGER NOT NULL DEFAULT 0 CHECK (attempt_count >= 0),
  error_code TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(job_id, sequence_no)
);

CREATE TABLE IF NOT EXISTS audit_logs (
  id TEXT PRIMARY KEY,
  event_type TEXT NOT NULL,
  subject_id TEXT,
  detail_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_media_jobs_state_created ON media_jobs(state, created_at);
CREATE INDEX IF NOT EXISTS idx_agent_tasks_job_sequence ON agent_tasks(job_id, sequence_no);
CREATE INDEX IF NOT EXISTS idx_agent_tasks_state_updated ON agent_tasks(state, updated_at);
CREATE INDEX IF NOT EXISTS idx_audit_logs_subject_created ON audit_logs(subject_id, created_at);
