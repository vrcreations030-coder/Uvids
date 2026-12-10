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
- Responsive installable PWA workspace is committed, with an honest API status indicator and offline shell.
- Private admin console at `/admin.html` supports internal connection, job creation/status, provider routing checks, capability attestations, and engine health.
- Worker source includes internal auth, exact-origin CORS, Security Guardian policy checks, 21-platform recognition, durable D1 job lifecycle, idempotency, queue dispatch/consumer, agent activity logging, and private R2 output delivery/expiry cleanup.
- Provider routing requires both platform and provider capability records, verification timestamps, healthy provider status, and reviewed terms. No provider/platform is automatically marked eligible.
- Isolated Docker engine source uses yt-dlp + FFmpeg, no cookies/netrc, HTTPS and domain checks, DNS public-address validation, rights confirmation, fixed formats, bounded/sanitized inspection metadata, output/time limits, and loopback-only host port binding. Worker engine URLs are restricted to a clean standard-port HTTPS origin.
- Deterministic hourly operations reports and an internal Secretary report endpoint are implemented in source.
- Latest verified CI runs `48555997418` and `48556009035` (both successful): 58/58 Worker tests and 18/18 isolated engine tests passed; migration validation (18 required tables/21 platform IDs), Wrangler template and deployment preflight, frontend syntax, Compose validation, and Docker image build also passed.
- Deployment preflight rejects zero D1 UUIDs, incomplete Queue/DLQ retry configuration, invalid origin values, and secret tokens placed in Wrangler vars. Worker engine-origin validation also rejects localhost, loopback, and private IPv4/IPv6 destinations.
- CI validates repository code only; it does not prove a live Cloudflare deployment or end-to-end media download. Cloudflare resources, secrets, protected engine hosting, network egress firewall, provider capability reviews, and production deployment are not configured yet.
- A guarded manual Cloudflare Worker deployment workflow is available in GitHub Actions; it requires the exact `DEPLOY` confirmation, a populated Wrangler config, and Cloudflare account secrets. It applies D1 migrations before deploying and never runs on ordinary pushes.
- Current queue execution supports only metadata inspection and download. Transcript, creator-pack, and visual AI tasks are not connected; the ten agent roles are not independent LLM agents.
- Public anonymous job submission and public developer API remain disabled; initial access is internal/admin only.

### Internal API routes
- `GET /api/v1/health` — public, non-sensitive configuration and eligible-provider summary.
- `GET /api/v1/agents`, `GET /api/v1/platforms` — internal bearer token.
- `POST /api/v1/orchestrator/plan` — internal bearer token; policy-gated plan only.
- `POST /api/v1/jobs`, `GET /api/v1/jobs/:id`, `POST /api/v1/jobs/:id/cancel` — internal bearer token and D1; create, read, and cancel queued jobs.
- `GET /api/v1/jobs/:id/download` — internal bearer token; proxies private R2 output while unexpired.
- `POST /api/v1/providers/route` — internal exact-capability routing check.
- `POST /api/v1/admin/provider-capabilities` — internal human attestation for one exact platform/operation/format with HTTPS evidence.
- `GET /api/v1/engine/health` — internal engine reachability check and provider health record.
- `POST /api/v1/media/engine/inspect` — capability-gated metadata inspection only.
- `GET /api/v1/ops/summary`, `GET /api/v1/reports/hourly/latest` — internal operational summaries.

The platform catalog recognizes domains only; it does not mean those sites have connected or permitted download adapters. The `publicMedia` request field and rights checkbox are attestations, not proof of legal rights or platform permission. Register a capability only after reviewing the exact platform/provider terms and technical evidence.

## Planned infrastructure
Cloudflare Workers for edge/API control, D1 for relational state, Queues for background jobs, R2 for temporary outputs, Durable Objects where atomic coordination/rate limiting is needed, and dedicated compute for heavy media processing.

## Development
Run the Worker unit tests from the `worker` directory with `npm test`. GitHub Actions also runs `npm test` and `node --check src/index.js` on Worker changes.

To enable D1 persistence, create a D1 database in the Cloudflare account, add its real ID to the `DB` binding in `worker/wrangler.toml`, then apply migrations with Wrangler. Do not commit API tokens or provider credentials.

## Security
Report security issues privately to the repository owner. Do not publish secrets, API keys, session cookies, or private media URLs in issues.
