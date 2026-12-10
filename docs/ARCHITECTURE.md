# Uvids PRO — System Architecture

## Access boundaries
- Initial API audience: internal/admin only.
- Public developer API: future-compatible, disabled by default.
- Public media only, plus explicit user rights confirmation for processing tasks. No DRM circumvention, private-content extraction, credential/session reuse, or access-control bypass.
- Security Guardian is an independent policy gate. The Master Commander cannot override a deny decision.

## Runtime domains
1. Studio frontend: static responsive UI; no provider secrets.
2. Edge gateway: request validation, authentication, quotas, API versioning.
3. Policy service: URL normalization, SSRF defenses, abuse checks, allowed-task policy.
4. Orchestrator: durable job state, agent task graph, approvals, idempotency.
5. Platform registry: canonical domains, supported operations, limitations, evidence timestamp.
6. Provider adapters: capability-matched integrations with health, quotas, latency, and cost metadata.
7. Media workers: extraction and FFmpeg work on dedicated compute, not in an edge request.
8. Creator services: transcript, translation, summary, title, description, hashtags, thumbnail ideation.
9. Storage and delivery: private temporary object storage, signed expiring access, deletion lifecycle.
10. Operations: telemetry, audit, cost records, alerting, backups, restore tests, scheduled reports.

## Ten named agent roles

**Owner & Founder: Veer Singh.** The following are operator-facing role labels; the names do not imply that these people have logged in, accepted an appointment, or that autonomous AI agents are currently running.

| Agent | Responsibility | Required guardrail |
|---|---|---|
| BHOOPENDRA PATEL · AI Commander | Plan and coordinate all specialist roles | Cannot override Ashish's independent security veto |
| Ashish Awasthi · Security & QA | Security policy gate and quality-check coordination | Deny by default; QA checks remain deterministic unless a real agent is deployed |
| Payal Shrivas · Platform Intelligence | Detect platform and task capabilities | No universal-support claims |
| Kanishta Chaudhary · API Routing | Select eligible provider | No policy-evasion failover |
| Rishabh Shrivas · Media Extraction | Resolve supported public media | Respect platform/provider terms |
| Gopal Shukla · Media Processing | Convert and verify output | Validate MIME, signature, size, duration |
| Sachin Patel · Transcript AI | Captions, speech-to-text, translation | Respect rights and provider limits |
| Ankita Mishra · Creator Intelligence | Summaries and content packs | Label generated content accurately |
| Nitesh Kumar · Thumbnail & Visual AI | Thumbnail concepts and assets | Respect source-image rights |
| Vicky Shrivas · Secretary & Operations | Reports and recommendations | Read-only reporting by default |

Agents require real tools, scoped permissions, timeouts, task records, telemetry, and tests before being marked operational. Deterministic security controls remain ordinary code, not LLM decisions.

## Provider routing
- Capability registry per platform, operation, format, region, and access mode.
- Health and quota checks before dispatch.
- Bounded retries with exponential backoff and jitter.
- Circuit breaker and cooldown for failing providers.
- Failover only to another provider eligible for the same permitted operation.
- Idempotency keys and output verification prevent duplicate or false success.
- Never cache user-specific signed media URLs or job results in shared edge cache.

## Security baseline
- SSRF: block loopback, private, link-local, multicast, reserved, and cloud metadata destinations; re-check DNS and redirects at connection time.
- Authentication: secure sessions/service identity and role-based permissions; Origin/Referer are not authentication.
- Secrets: server-side only, scoped, rotated, never committed to the repository or browser bundle.
- Upload/output validation: MIME plus file signature, limits, scanning where appropriate.
- Abuse controls: atomic/distributed quotas, concurrency caps, request budgets.
- Governance: audit events, retention policy, deletion workflow, incident response.
- No unverified zero-log, encryption, or compliance claims.

## Proposed Cloudflare data services
- D1: users, jobs, agents, providers, policies, audit and cost metadata.
- Queues: asynchronous task dispatch, retries, dead-letter handling.
- R2: private temporary media and generated assets with lifecycle deletion.
- Durable Objects: coordination, leases, and atomic distributed controls where required.
- KV: non-critical cache/config only; not the sole exact rate-limit counter.
- Cron Triggers: scheduled cleanup, health checks, and hourly reports.
- Dedicated worker compute: media extraction and FFmpeg workloads.

## API surface
- `GET /api/v1/health` — public, non-sensitive health summary.
- `GET /api/v1/agents`, `GET /api/v1/platforms` — internal token required.
- `POST /api/v1/orchestrator/plan` — internal token required; returns a plan only.
- `POST /api/v1/jobs`, `GET /api/v1/jobs/:id`, `POST /api/v1/jobs/:id/cancel` — internal token required; D1 binding required; persists jobs, reads task state, and cancels queued jobs before execution.
- `POST /api/v1/providers/route` — internal token required; selects only healthy providers with reviewed terms and exact verified capability; no provider call is made.
- `POST /api/v1/providers/route` — internal token required; selects only healthy providers with reviewed terms and exact verified capability; no provider call is made.
- `GET /api/v1/ops/summary` — internal token required; D1 binding required; read-only aggregate counts.
- /api/v1/media/*
- /api/v1/platforms/*
- /api/v1/providers/*
- /api/v1/agents/*
- /api/v1/creator/*
- /api/v1/admin/*
- /api/v1/reports/*

All routes remain internal/admin-only initially. Future developer credentials, quotas, docs, and billing are disabled until explicitly approved.

## Data model candidates
media_jobs, media_results, agent_tasks, agent_activity_logs, platform_registry, platform_capabilities, provider_registry, provider_health_logs, security_events, audit_logs, usage_analytics, cost_records, storage_retention_records, api_sessions, service_credentials, hourly_reports, system_settings.

## Release gates
- Authentication and RBAC verified.
- SSRF and redirect tests pass.
- Security Guardian deny path cannot be bypassed.
- Provider capability evidence and terms reviewed.
- Provider outage/429/5xx and retry tests pass.
- Duplicate submission, cancellation, lease expiry, and dead-letter tests pass.
- Real output bytes verified before success state.
- Storage expiry/deletion and backup restore tested.
- Cost limits, alerts, audit and rollback tested.
- Mobile, keyboard, accessibility, SEO and privacy copy reviewed.
- No public developer access until separately approved.

## Current implementation status
Implemented in the repository: static responsive frontend; Worker health, agent/platform catalog, URL syntax inspection, internal orchestrator plan endpoint; deterministic initial policy gate; D1 migrations for media jobs, agent tasks, audit logs, platform/provider registries and operational records; internal job create/status and operations summary routes; initial unit tests; GitHub Actions test workflow.

Important limitations: `publicMedia: true` is only a request declaration, not proof of rights or platform permission. A provider adapter must independently establish eligibility before any extraction. The current URL check does not resolve DNS, follow redirects, or make outbound requests, so it is not a complete SSRF defense. D1 is not bound until a real database is created and its ID is configured. Job records are persisted as queued/planned only; no agent executor, queue consumer, media provider, FFmpeg worker, storage integration, public developer access, or production deployment is active. Tests have been added; CI results must be checked before calling them passed.

This document describes both the target architecture and the explicitly limited repository implementation; it is not evidence that unimplemented services are deployed.


## Verified implementation notes

- The platform registry currently recognizes 21 domain families. Every catalogued platform remains `adapter-not-connected` until an approved adapter is implemented and verified.
- The Security Guardian is a separate deterministic policy module called before planning. It is not an LLM agent and cannot be overridden by the orchestrator.
- Provider routing reads provider-specific capability evidence and returns eligible choices only; it does not invoke the selected adapter.
- The hourly Secretary handler stores aggregate operational reports in D1 when configured; the latest report has an internal read endpoint.
- The Worker reads JSON request bodies with streaming byte limits, and CORS permits only the exact configured frontend origin.
- Automated CI currently covers policy, API, job, provider-routing, scheduling, migration, and frontend/PWA checks.
