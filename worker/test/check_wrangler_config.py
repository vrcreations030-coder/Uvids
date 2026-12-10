import pathlib
import tomllib

ROOT = pathlib.Path(__file__).resolve().parents[1]
CONFIG = ROOT / "wrangler.example.toml"

with CONFIG.open("rb") as handle:
    config = tomllib.load(handle)

assert config["name"] == "uvids-pro-api"
assert config["main"] == "src/index.js"
assert config["d1_databases"][0]["binding"] == "DB"
assert config["d1_databases"][0]["database_name"] == "uvids-pro"
assert config["d1_databases"][0]["database_id"] == "REPLACE_WITH_REAL_D1_DATABASE_ID"
assert config["r2_buckets"][0]["binding"] == "MEDIA_BUCKET"
assert config["queues"]["producers"][0]["binding"] == "MEDIA_JOBS_QUEUE"
consumer = config["queues"]["consumers"][0]
assert consumer["queue"] == "uvids-media-jobs"
assert consumer["dead_letter_queue"] == "uvids-media-dlq"
assert config["triggers"]["crons"] == ["*/5 * * * *", "0 * * * *"]
assert "ADMIN_API_TOKEN" not in config.get("vars", {})
assert "MEDIA_ENGINE_TOKEN" not in config.get("vars", {})
print("Wrangler template validation passed: D1, R2, Queue, DLQ, cron, and secret separation.")
