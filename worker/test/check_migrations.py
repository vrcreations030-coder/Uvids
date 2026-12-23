from pathlib import Path
import sqlite3

root = Path(__file__).resolve().parents[1]
db = sqlite3.connect(":memory:")
db.execute("PRAGMA foreign_keys = ON")

for migration in sorted((root / "migrations").glob("*.sql")):
    db.executescript(migration.read_text(encoding="utf-8"))

required = {
    "media_jobs", "agent_tasks", "audit_logs", "platform_registry",
    "platform_capabilities", "provider_registry", "provider_capabilities", "provider_health_logs",
    "agent_activity_logs", "security_events", "usage_analytics",
    "cost_records", "storage_retention_records", "hourly_reports",
    "system_settings", "job_dispatch_outbox", "media_job_results", "media_outputs",
    "rate_limits",
}
found = {row[0] for row in db.execute("SELECT name FROM sqlite_master WHERE type='table'")}
missing = required - found
if missing:
    raise SystemExit(f"Missing migration tables: {sorted(missing)}")

platform_count = db.execute("SELECT COUNT(*) FROM platform_registry").fetchone()[0]
job_columns = {row[1] for row in db.execute("PRAGMA table_info(media_jobs)")}
if "error_code" not in job_columns:
    raise SystemExit("Missing media_jobs.error_code column")

if platform_count != 22:
    raise SystemExit(f"Expected exactly 22 seeded platform IDs, got {platform_count}")

required_columns = {
    "media_jobs": {"id", "task_type", "state", "request_json", "policy_code", "idempotency_key", "error_code", "created_at", "updated_at"},
    "job_dispatch_outbox": {"id", "job_id", "state", "attempt_count", "last_error_code", "created_at", "updated_at"},
    "media_outputs": {"id", "job_id", "object_key", "file_name", "content_type", "size_bytes", "expires_at", "created_at"},
    "provider_capabilities": {"id", "provider_id", "platform_id", "operation", "access_mode", "format", "status", "evidence_url", "verified_at"},
}
for table, expected_columns in required_columns.items():
    actual_columns = {row[1] for row in db.execute("PRAGMA table_info(" + table + ")")}
    missing_columns = expected_columns - actual_columns
    if missing_columns:
        raise SystemExit("Missing columns in " + table + ": " + str(sorted(missing_columns)))

required_indexes = {
    "idx_media_jobs_state_created",
    "idx_dispatch_outbox_state_created",
    "idx_media_outputs_expiry",
    "idx_provider_capabilities_route",
}
found_indexes = {row[0] for row in db.execute("SELECT name FROM sqlite_master WHERE type='index'")}
missing_indexes = required_indexes - found_indexes
if missing_indexes:
    raise SystemExit("Missing required indexes: " + str(sorted(missing_indexes)))

platform_ids = {row[0] for row in db.execute("SELECT id FROM platform_registry")}
if not {"youtube", "instagram", "tiktok", "facebook", "vimeo", "reddit", "x"}.issubset(platform_ids):
    raise SystemExit("Core platform catalog seed is incomplete")

db.execute(
    "INSERT INTO media_jobs (id, task_type, state, request_json, policy_code, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
    ("job-test", "inspect", "queued", "{}", "policy_passed", "now", "now"),
)
db.execute(
    "INSERT INTO agent_tasks (id, job_id, agent_id, sequence_no, state, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
    ("task-test", "job-test", "security-guardian", 1, "planned", "now", "now"),
)
if db.execute("PRAGMA foreign_key_check").fetchall():
    raise SystemExit("Foreign-key check failed")

print(f"Migration check passed: {len(required)} required tables; {platform_count} seeded platforms.")
