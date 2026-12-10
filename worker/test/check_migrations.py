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
    "system_settings",
}
found = {row[0] for row in db.execute("SELECT name FROM sqlite_master WHERE type='table'")}
missing = required - found
if missing:
    raise SystemExit(f"Missing migration tables: {sorted(missing)}")

platform_count = db.execute("SELECT COUNT(*) FROM platform_registry").fetchone()[0]
job_columns = {row[1] for row in db.execute("PRAGMA table_info(media_jobs)")}
if "error_code" not in job_columns:
    raise SystemExit("Missing media_jobs.error_code column")

if platform_count < 21:
    raise SystemExit(f"Expected at least 21 catalogued platforms, got {platform_count}")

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
