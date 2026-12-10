from pathlib import Path

root = Path(__file__).resolve().parents[2]
workflow = (root / ".github/workflows/deploy-worker.yml").read_text(encoding="utf-8")

required = (
    "workflow_dispatch:",
    "confirm_production:",
    'inputs.confirm_production == \'DEPLOY\'',
    "environment: production",
    "CLOUDFLARE_API_TOKEN",
    "CLOUDFLARE_ACCOUNT_ID",
    "worker/test/deployment_preflight.py worker/wrangler.toml",
    "npx wrangler d1 migrations apply uvids-pro --remote",
    "npx wrangler deploy",
)
for item in required:
    if item not in workflow:
        raise SystemExit(f"Deployment workflow is missing required guard: {item}")

if "on:\n  push:" in workflow or "on:\n  pull_request:" in workflow:
    raise SystemExit("Production deployment must never run automatically on push or pull request.")

preflight = workflow.index("worker/test/deployment_preflight.py worker/wrangler.toml")
migration = workflow.index("npx wrangler d1 migrations apply uvids-pro --remote")
deploy = workflow.index("npx wrangler deploy")
if not preflight < migration < deploy:
    raise SystemExit("Deployment order must be preflight, remote migrations, then Worker deploy.")

print("Guarded manual deployment workflow checks passed.")
