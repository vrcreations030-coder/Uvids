# Uvids PRO Worker API

## What is implemented in source

- Public `GET /api/v1/health` — reports configuration flags and the count of eligible, healthy provider records.\n- Public `POST /api/v1/media/inspect` — safe URL syntax and catalog check only; does not fetch media or create a job.
- Internal bearer-token API for catalog, job management, provider routing, capability attestation, and operations.
- D1 schema migrations for jobs, agent tasks/activity, provider/platform capabilities, audit events, reports, dispatch outbox, and private output metadata.
- Queue consumer for the current `inspect` and `download` job pipeline.
- Five-minute engine health probe; provider eligibility requires a recent successful health record (ten-minute freshness window).
- R2 private output storage with a 24-hour expiry record and scheduled cleanup.
- Isolated engine HTTP bridge using the server-configured HTTPS URL and a Worker secret.
- Internal admin console at the frontend `/admin.html`.

## Routes

- `GET /api/v1/health` — public, non-sensitive readiness/configuration summary.
- `GET /api/v1/agents` — internal; planned agent catalog.
- `GET /api/v1/platforms` — internal; recognized platform catalog, not a guarantee of support.
- `GET /api/v1/ops/summary` — internal; aggregate counts, D1 required.
- `POST /api/v1/orchestrator/plan` — internal; policy-gated plan only.
- `POST /api/v1/jobs` — internal; validates and persists inspect/download jobs.
- `GET /api/v1/jobs/:id` — internal; job, task states, activity, metadata, and output metadata.
- `POST /api/v1/jobs/:id/cancel` — internal; cancels queued jobs only.
- `GET /api/v1/jobs/:id/download` — internal; proxies a private R2 object after expiry checks.
- `POST /api/v1/providers/route` — internal; exact capability eligibility check.
- `POST /api/v1/admin/provider-capabilities` — internal; records a human-reviewed capability attestation.
- `GET /api/v1/engine/health` — internal; checks the configured engine and records provider health.
- `POST /api/v1/media/engine/inspect` — internal; capability-gated metadata inspection, no download.
- `GET /api/v1/reports/hourly/latest` — internal; deterministic scheduled operations report.

## Required deployment configuration

1. Create D1, R2, Queue, and dead-letter resources. Use `wrangler.example.toml` as the complete binding template; replace every placeholder with real account values before deploying.
2. Configure the D1 binding `DB` and apply every migration in `migrations/` to the remote database.
3. Create the private R2 bucket and bind it as `MEDIA_BUCKET`.
4. Create the Queue and dead-letter Queue; bind the producer and consumer as `MEDIA_JOBS_QUEUE`.
5. Set Worker secrets `ADMIN_API_TOKEN` and `MEDIA_ENGINE_TOKEN`.
6. Set `MEDIA_ENGINE_URL` (protected HTTPS ingress) and `APP_ORIGIN` (exact frontend origin) as Worker variables.
7. Deploy the separate engine on dedicated compute with strict outbound firewall rules before enabling media execution.
8. Deploy the Worker only after every binding, variable, secret, and migration is verified.

See [Admin and deployment guide](../docs/ADMIN_GUIDE.md) for the ordered setup.

## Current execution boundary

Only `inspect` and `download` have an engine adapter path. `transcribe` and `creator_pack` are planned tasks and will fail closed as adapter-not-connected. Agent roles are not independent LLM agents; the current queue worker records deterministic pipeline stage states. No agent is marked operational.

Provider/platform capability tables are not seeded as eligible. An admin must review official terms and technical evidence for each exact platform, operation, and format before using the attestation endpoint. This is a human statement, not an automated legal review.

## Security and known gaps

- Internal API uses a bootstrap bearer token, not complete end-user sessions/RBAC.
- Public anonymous job creation and public developer API are disabled.
- No global rate limiter or abuse detection is active.
- URL allowlisting and DNS checks in the engine do not fully constrain yt-dlp redirects, manifests, or CDN requests. Use host/network egress firewall rules that block private, loopback, link-local, reserved, and metadata ranges.
- The rights checkbox is user attestation, not proof of ownership or permission.
- Do not enable a provider capability unless current platform/provider terms and the exact operation have been reviewed.

## Local checks

From this directory:

```sh
npm test
node --check src/index.js
python3 test/check_migrations.py
python3 test/check_wrangler_config.py
python3 test/deployment_preflight.py --self-test
python3 test/check_frontend.py
```

The repository CI runs these checks plus the isolated engine validation tests, validates the Compose configuration, and builds the engine container image. Passing CI does not mean Cloudflare resources or media providers are deployed.
