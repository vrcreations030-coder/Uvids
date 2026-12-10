# Uvids PRO

A public-media workflow and creator intelligence platform by BASARI INFOTECH.

## Product principles
- Support publicly accessible media only, subject to platform terms, copyright, and provider capabilities.
- Never bypass DRM, private content, login walls, passwords, or access controls.
- Require explicit rights confirmation for processing tasks, in addition to public accessibility and provider/platform eligibility.
- Never show a download as successful until a real provider result has been validated.
- Internal/admin API access first. Public developer API remains disabled until explicitly approved.
- Keep privileged credentials server-side; never ship secrets to the browser.

## Initial build plan
1. Frontend studio and honest capability/status UX.
2. API gateway, authentication, policy enforcement, and job lifecycle.
3. Master Orchestrator with ten bounded agents and a Security Guardian veto.
4. Platform capability registry and compliant provider adapters.
5. Dedicated media workers for extraction/FFmpeg workloads.
6. Creator AI, transcripts, visual assets, and delivery.
7. Admin observability, cost controls, audit trail, and hourly Secretary reports.

## Agent roles
1. Master Commander — planning and task coordination.
2. Security Guardian — independent policy/security veto.
3. Platform Intelligence — URL and capability detection.
4. API Router — eligible provider selection and failover.
5. Media Extraction — authorized public-media resolution.
6. Media Processing — conversion and output verification.
7. Transcript AI — captions, speech-to-text, translation.
8. Creator AI — titles, descriptions, summaries, hashtags.
9. Visual AI — thumbnail concepts and visual assets.
10. Secretary Agent — hourly operational reports and recommendations.

Agents are not considered operational until their tools, permissions, telemetry, and tests are implemented.

## Project tracker
- [Current status, verified milestones, and next steps](PROJECT_STATUS.md)

## Documentation
- [System architecture](docs/ARCHITECTURE.md)
- [Internal API v1 contract](docs/API.md)
- [Cloudflare deployment checklist](docs/DEPLOYMENT.md)
- [Security model and known gaps](docs/SECURITY.md)
- [Admin and deployment guide](docs/ADMIN_GUIDE.md)
- [Worker setup](worker/README.md)
- [Isolated media engine](engine/README.md)

## Current repository status
- Responsive installable PWA frontend is committed, including an honest API health indicator and static offline shell.
- Cloudflare Worker API foundation is committed: health, a 21-platform recognition catalog, syntax-only URL checks, streaming request-size limits, and orchestrator planning.
- Internal job create/status routes and a D1 migration for jobs, agent tasks, and audit logs are committed.
- GitHub Actions validates 34 automated tests, Worker/frontend JavaScript syntax, the PWA manifest, and SQLite execution of all D1 migrations.
- D1 migrations define job, agent, platform, provider, capability, security, cost, retention, and report records. The recognized 21-platform catalog is seeded as catalogued only; no platform adapter is thereby approved.
- An isolated Docker media engine using yt-dlp and FFmpeg is committed with domain allowlisting, rights attestation, no-cookie/no-netrc execution, output limits, and validation tests. It is not deployed or connected to the Worker. The provider router only selects eligible routes; it does not call a provider.
- A scheduled hourly aggregate report handler and queued-job cancellation are implemented in code.
- D1 binding, queue consumer, real agent execution, reviewed provider capability rows, media engine deployment/connection, storage, and production deployment are not yet configured or operational.

### Internal API routes
- `GET /api/v1/health` — public, non-sensitive health check.
- `GET /api/v1/agents` and `GET /api/v1/platforms` — internal bearer token.
- `POST /api/v1/orchestrator/plan` — internal bearer token; creates a plan only.
- `POST /api/v1/jobs`, `GET /api/v1/jobs/:id`, and `POST /api/v1/jobs/:id/cancel` — internal bearer token and configured D1 binding required. Queued jobs can be cancelled; jobs are not executed yet.
- `POST /api/v1/providers/route` — internal bearer token and D1 binding required; selects only a provider with exact verified capability, healthy status, and reviewed terms.
- `GET /api/v1/ops/summary` — internal bearer token and D1 binding required; aggregate operations counts only.
- `GET /api/v1/reports/hourly/latest` — internal bearer token and D1 binding required; reads the latest scheduled Secretary report.
- `GET /api/v1/engine/health` — internal bearer token; checks only the server-configured HTTPS engine endpoint and never starts a download.
- `POST /api/v1/admin/provider-capabilities` — internal-only human attestation for one exact platform/operation/format with HTTPS evidence; not an automated legal review.
- `POST /api/v1/media/engine/inspect` — internal bearer token, D1, engine config, and an exact verified provider capability required; metadata inspection only, no download.
- Hourly Cron Trigger — stores a deterministic operations snapshot in `hourly_reports` when D1 is configured; this is not an AI agent or notification service.

The platform catalog recognizes domains only; it does not mean those sites have connected or permitted download adapters. The `publicMedia` request field is an initial declaration, not proof of rights or platform permission. A future provider adapter must verify eligibility before attempting extraction.

## Planned infrastructure
Cloudflare Workers for edge/API control, D1 for relational state, Queues for background jobs, R2 for temporary outputs, Durable Objects where atomic coordination/rate limiting is needed, and dedicated compute for heavy media processing.

## Development
Run the Worker unit tests from the `worker` directory with `npm test`. GitHub Actions also runs `npm test` and `node --check src/index.js` on Worker changes.

To enable D1 persistence, create a D1 database in the Cloudflare account, add its real ID to the `DB` binding in `worker/wrangler.toml`, then apply migrations with Wrangler. Do not commit API tokens or provider credentials.

## Security
Report security issues privately to the repository owner. Do not publish secrets, API keys, session cookies, or private media URLs in issues.
