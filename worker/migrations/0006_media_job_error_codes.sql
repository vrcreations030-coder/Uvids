ALTER TABLE media_jobs ADD COLUMN error_code TEXT;

CREATE INDEX IF NOT EXISTS idx_media_jobs_state_updated
  ON media_jobs(state, updated_at);
