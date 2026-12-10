# Uvids PRO — Project Status

Last updated: 2026-12-10 (guarded Worker and static Pages deployment workflows added)

## Verified milestone

- GitHub repository: `vrcreations030-coder/Uvids`, branch `main`.
- Latest verified CI runs before the Pages workflow addition: `48555997418` and `48556009035` — both successful after private-network engine URL hardening.
- Automated validation: 58/58 Worker tests passed; Worker syntax passed; all D1 migrations validated with SQLite; Wrangler binding template and production deployment preflight self-test passed; workspace/admin frontend scripts passed syntax checks; 18/18 isolated engine tests passed; Docker Compose config validated and isolated engine image built successfully.
- Deployment preflight now rejects zero UUIDs for D1, missing Queue/DLQ bindings, incomplete retry policy, non-standard HTTPS origins, trailing slash on APP_ORIGIN, and secrets accidentally placed in vars.
- Migration validation checks 18 required tables, 21 seeded platform IDs, key columns, and required indexes.
- These checks validate repository code, not a live Cloudflare deployment.

## Completed in source
- [x] Five-minute outbox scheduler regression tests cover successful dispatch and queue-send failure accounting without losing pending jobs.
- [x] Responsive warm-light Uvids workspace and PWA shell.
- [x] Private admin console at `/admin.html`; bearer token is not persisted and is cleared on page exit.
- [x] Worker API foundation with internal-only bearer auth and exact-origin CORS.
- [x] Security Guardian policy gate; public-media and rights-confirmation attestations.
- [x] Platform registry with 21 recognized platform IDs; catalog entries do not imply download support.
- [x] D1 migrations for jobs, agent tasks/activity, provider/platform capability records, audit, reports, queue outbox, and private output metadata.
- [x] Durable job creation, idempotency, cancellation of queued jobs, Queue dispatch/consumer, and fail-closed provider selection.
- [x] Real task-stage status/activity persistence for the current inspect/download pipeline.
- [x] Isolated Docker engine using yt-dlp and FFmpeg; fixed output presets, input allowlist, DNS public-address check, standard HTTPS port enforcement, no cookies/netrc, rights confirmation, output/time limits.
- [x] Fixed metadata inspection validation so inspection no longer requires a download preset or download-rights attestation; added regression coverage.
- [x] Worker accepts only a clean HTTPS engine origin on the standard port (no embedded credentials, custom path, query, or fragment) across health, job, and direct-inspection routes.
- [x] Added a production Wrangler preflight validator for D1 UUID, R2, Queue/DLQ, exact HTTPS origins, Cron bindings, and secret separation; CI self-tests the validator.
- [x] Engine bounds provider metadata response size and sanitizes title, extractor, duration, and format fields before returning inspection results.
- [x] Private R2 output metadata and authenticated download proxy with 24-hour expiry/cleanup path.
- [x] Admin capability attestation endpoint and engine health recording.
- [x] Admin hourly operations-report viewer and streaming file-save path where browser support exists.
- [x] Five-minute engine health check; provider routing and readiness fail closed when the last health check is older than ten minutes, using SQLite-normalized ISO timestamp comparisons.
- [x] Persist job-level error codes and expose them in the admin job detail; queue failure regression test added.
- [x] Bounded retry handling for transient engine HTTP failures/timeouts, audit events for retry scheduling, and regression coverage for duplicate Queue delivery.
- [x] Engine allowlist/DNS regression tests cover suffix-confusion and mixed public/private DNS answers; pull-request CI also runs isolated-engine tests.
- [x] Worker independently validates media MIME type and Content-Length, caps bytes while streaming to private R2, verifies stored size, and deletes incomplete/invalid objects; output-guard regression tests added.
- [x] Hardened isolated-engine Compose profile, safe environment template, local-secret ignore rules, and Docker build-context exclusions; CI validates Compose and builds the engine image.
- [x] Admin page marked noindex; deployment guide requires Cloudflare Access on the static admin route.
- [x] Hourly deterministic operations report and CI workflow.
- [x] Security, API, admin, and deployment documentation.
- [x] Added a manually triggered production Worker deployment workflow: requires the explicit `DEPLOY` confirmation, production environment, config preflight, remote D1 migrations, then Worker deploy; never runs on push.
- [x] Added a separate manually triggered Cloudflare Pages workflow; stages only the static runtime files and excludes Worker/engine/docs; requires an existing Pages project name, deployed Worker origin, and explicit `DEPLOY` confirmation.

## Not deployed / not yet production-ready

- [ ] Cloudflare D1, R2, Queues, Worker variables/secrets, and Cron resources have not been created or connected.
- [ ] The isolated media engine has not been hosted or connected to the Worker.
- [ ] Host/network egress firewall is not deployed. This is mandatory before production engine use because extractors may follow redirects/CDN hosts.
- [ ] No platform capability has been reviewed and registered; therefore provider routing should return no eligible provider by default.
- [ ] No independent LLM agents are running. Agent activity currently represents deterministic pipeline stages; transcript, creator-pack, and visual agents are not connected.
- [ ] No public anonymous job submission or public developer API. The initial access model remains internal/admin-only.
- [ ] No full user sessions/RBAC, global rate limits, per-user quotas, or abuse monitoring.
- [ ] No live end-to-end media download has been performed.

## Next steps

- [ ] Configure GitHub `production` environment secrets (`CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`), Pages project and Worker-origin variables (`CLOUDFLARE_PAGES_PROJECT_NAME`, `UVIDS_API_BASE`), and optional required reviewers.
1. Create Cloudflare D1 database, R2 bucket, Queue, and dead-letter queue; use the exact resource IDs/names in `worker/wrangler.toml`.
2. Apply migrations and set `ADMIN_API_TOKEN`, `MEDIA_ENGINE_TOKEN`, `APP_ORIGIN`, and `MEDIA_ENGINE_URL`.
3. Host the Docker engine on dedicated compute behind protected HTTPS ingress/Cloudflare Tunnel, with strict outbound egress filtering.
4. Open `/admin.html`, connect using the Worker URL and internal token, register only individually reviewed platform/operation/format capabilities, then run engine health check.
5. Perform controlled end-to-end tests for metadata inspection, authorized download, private output retrieval, expiry cleanup, and failure paths.
6. Only after those gates pass, connect transcript/creator/visual providers and decide whether to enable public user access.

## Last checkpoint

- Latest code validation: CI runs `48555997418` and `48556009035` successful.
- Last verified automated counts: 58 Worker tests, 18 engine tests, 18 required migration tables, and 21 seeded platform IDs; Wrangler template/preflight, Compose validation, and Docker image build passed.
- Latest security fix: private/loopback engine destination rejection, covered by Worker regression tests; latest CI runs `48555997418` and `48556009035` both passed.
- Next milestone is infrastructure-backed end-to-end verification; this requires real Cloudflare resources and a protected engine host. No production deployment or paid resource has been created.
