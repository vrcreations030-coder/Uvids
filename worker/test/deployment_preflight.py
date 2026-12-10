#!/usr/bin/env python3
"""Pre-deploy validation for a fully populated Uvids Wrangler config."""
from __future__ import annotations

import argparse
import copy
import pathlib
import tomllib
import uuid
from urllib.parse import urlsplit

ROOT = pathlib.Path(__file__).resolve().parents[1]
EXAMPLE = ROOT / "wrangler.example.toml"


def _https_origin(value: object, allow_root_slash: bool = False) -> bool:
    if not isinstance(value, str) or not value or any(token in value for token in ("YOUR-", "REPLACE_", "example.com")):
        return False
    try:
        parsed = urlsplit(value)
        port = parsed.port
        return (
            parsed.scheme == "https"
            and bool(parsed.hostname)
            and parsed.username is None
            and parsed.password is None
            and port in (None, 443)
            and (parsed.path == "" or (allow_root_slash and parsed.path == "/"))
            and not parsed.query
            and not parsed.fragment
        )
    except ValueError:
        return False


def validate(config: dict) -> list[str]:
    errors: list[str] = []
    if config.get("name") != "uvids-pro-api":
        errors.append("Worker name must be uvids-pro-api.")
    if config.get("main") != "src/index.js":
        errors.append("Worker main must be src/index.js.")

    d1 = config.get("d1_databases", [])
    if not d1 or d1[0].get("binding") != "DB" or d1[0].get("database_name") != "uvids-pro":
        errors.append("D1 binding DB for database uvids-pro is missing.")
    else:
        try:
            database_id = uuid.UUID(str(d1[0].get("database_id", "")))
            if database_id.int == 0:
                raise ValueError("zero UUID is not a real database identifier")
        except (ValueError, AttributeError):
            errors.append("D1 database_id must be a non-zero real UUID, not a placeholder.")

    buckets = config.get("r2_buckets", [])
    if not any(item.get("binding") == "MEDIA_BUCKET" and item.get("bucket_name") == "uvids-private-media" for item in buckets):
        errors.append("Private R2 bucket binding MEDIA_BUCKET is missing.")

    queues = config.get("queues", {})
    producers = queues.get("producers", [])
    consumers = queues.get("consumers", [])
    queue_name = "uvids-media-jobs"
    if not any(item.get("binding") == "MEDIA_JOBS_QUEUE" and item.get("queue") == queue_name for item in producers):
        errors.append("Queue producer MEDIA_JOBS_QUEUE is missing.")
    if not any(
        item.get("queue") == queue_name
        and item.get("dead_letter_queue") == "uvids-media-dlq"
        and item.get("max_batch_size") == 5
        and item.get("max_retries") == 3
        for item in consumers
    ):
        errors.append("Queue consumer, retry policy, or dead-letter queue binding is missing.")

    variables = config.get("vars", {})
    if not _https_origin(variables.get("APP_ORIGIN")):
        errors.append("APP_ORIGIN must be the real HTTPS site origin (no path, query, or fragment).")
    engine_url = variables.get("MEDIA_ENGINE_URL")
    if engine_url is not None and not _https_origin(engine_url, allow_root_slash=True):
        errors.append("MEDIA_ENGINE_URL, when configured, must be the real standard-port HTTPS engine origin (no path, query, or fragment).")
    if {"ADMIN_API_TOKEN", "MEDIA_ENGINE_TOKEN"} & {str(key).upper() for key in variables}:
        errors.append("Secret tokens must be stored as Worker secrets, never in vars.")

    crons = config.get("triggers", {}).get("crons", [])
    if "*/5 * * * *" not in crons or "0 * * * *" not in crons:
        errors.append("Five-minute dispatch and hourly report Cron triggers are required.")
    return errors


def self_test() -> None:
    with EXAMPLE.open("rb") as handle:
        example = tomllib.load(handle)
    candidate = copy.deepcopy(example)
    candidate["d1_databases"][0]["database_id"] = "00000000-0000-4000-8000-000000000000"
    candidate["vars"]["APP_ORIGIN"] = "https://studio.example.org"
    candidate["vars"]["MEDIA_ENGINE_URL"] = "https://engine.example.org"
    assert validate(candidate) == [], validate(candidate)

    staged = copy.deepcopy(candidate)
    staged["vars"].pop("MEDIA_ENGINE_URL")
    assert validate(staged) == [], validate(staged)

    invalid = copy.deepcopy(candidate)
    invalid["vars"]["MEDIA_ENGINE_URL"] = "https://engine.example.org:8443/private"
    assert any("MEDIA_ENGINE_URL" in error for error in validate(invalid))
    invalid = copy.deepcopy(candidate)
    invalid["d1_databases"][0]["database_id"] = "00000000-0000-0000-0000-000000000000"
    assert any("database_id" in error for error in validate(invalid))
    invalid = copy.deepcopy(candidate)
    invalid["queues"]["consumers"][0]["max_retries"] = 0
    assert any("Queue consumer" in error for error in validate(invalid))
    invalid = copy.deepcopy(candidate)
    invalid["vars"]["APP_ORIGIN"] = "https://studio.example.org/"
    assert any("APP_ORIGIN" in error for error in validate(invalid))
    invalid = copy.deepcopy(candidate)
    invalid["vars"]["admin_api_token"] = "must-not-be-here"
    assert any("Secret tokens" in error for error in validate(invalid))
    print("Deployment preflight self-test passed.")


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("config", nargs="?", type=pathlib.Path, help="Path to a populated wrangler.toml")
    parser.add_argument("--self-test", action="store_true", help="Run validator regression checks against the example template.")
    args = parser.parse_args()
    if args.self_test:
        self_test()
        return 0
    if args.config is None:
        parser.error("provide a populated wrangler.toml path or use --self-test")
    try:
        with args.config.open("rb") as handle:
            config = tomllib.load(handle)
    except (OSError, tomllib.TOMLDecodeError) as error:
        print(f"Cannot read Wrangler config: {error}")
        return 2
    errors = validate(config)
    if errors:
        print("Deployment preflight blocked:")
        for error in errors:
            print(f"- {error}")
        return 1
    print("Deployment preflight passed. This validates config shape only; it does not prove Cloudflare resources exist or that media downloads work.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
