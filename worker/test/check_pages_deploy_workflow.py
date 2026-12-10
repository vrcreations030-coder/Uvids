#!/usr/bin/env python3
"""Static guardrails for the manual Cloudflare Pages deployment workflow."""
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
WORKFLOW = ROOT / ".github/workflows/deploy-pages.yml"


def main() -> None:
    source = WORKFLOW.read_text(encoding="utf-8")
    required = [
        "workflow_dispatch:",
        "inputs.confirm_production == 'DEPLOY'",
        "environment: production",
        "secrets.CLOUDFLARE_API_TOKEN",
        "secrets.CLOUDFLARE_ACCOUNT_ID",
        "vars.CLOUDFLARE_PAGES_PROJECT_NAME",
        "mkdir -p dist",
        "cp index.html admin.html favicon.svg manifest.webmanifest sw.js _headers dist/",
        "wrangler@4 pages deploy dist",
        "--project-name",
        "--branch main",
    ]
    missing = [item for item in required if item not in source]
    if missing:
        raise SystemExit("Pages deployment workflow missing: " + ", ".join(missing))
    if "on:\n  push:" in source or "on:\n  pull_request:" in source:
        raise SystemExit("Pages production deployment must remain manual-only.")
    print("Pages deployment workflow guardrails passed.")


if __name__ == "__main__":
    main()
