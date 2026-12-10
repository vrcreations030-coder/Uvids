# Uvids PRO — Internal API Contract (v1)

All routes except health are internal/admin-only. Send `Authorization: Bearer <token>`. The token is the Worker secret `ADMIN_API_TOKEN`; never expose it in frontend code, local storage, or public build variables.

## Health

`GET /api/v1/health`

Public and non-sensitive. Returns service identity, whether D1 is configured, and explicit flags for media execution and public developer API availability. A healthy Worker response does not mean media providers or agents are operational.

## Internal catalog and operations

- `GET /api/v1/agents` — role catalog; current agent statuses remain `planned`.
- `GET /api/v1/platforms` — recognized platform domains; recognition does not mean a download adapter is connected.
- `GET /api/v1/ops/summary` — aggregate job, task, provider, platform, and recent security-event counts; requires D1.
- `GET /api/v1/reports/hourly/latest` — latest stored deterministic Secretary report; requires D1 and returns 404 until the first scheduled report exists.

## Plan a task

`POST /api/v1/orchestrator/plan`

Example:

```json
{
  "task": "inspect",
  "publicMedia": true,
  "description": "Inspect a public URL I am allowed to use"
}
```

This returns a plan only. It does not execute agents or contact providers. `publicMedia: true` is a user declaration, not proof of rights or platform eligibility. Processing tasks (`download`, `transcribe`, `creator_pack`) also require `rightsConfirmed: true`; this is an attestation, not automated rights verification. Provider terms and capability checks remain mandatory.

The independent Security Guardian reviews the request before the orchestrator creates a plan. A veto returns no tasks.

## Create a durable job

`POST /api/v1/jobs` requires the D1 `DB` binding.

Example:

```json
{
  "task": "creator_pack",
  "publicMedia": true,
  "rightsConfirmed": true,
  "description": "Create a creator pack from media I have permission to use"
}
```

Optional `Idempotency-Key` header: 8–128 characters from `A-Z a-z 0-9 . _ : -`. Repeating a key returns the existing job rather than creating a duplicate.

The endpoint stores the job as `queued` and its agent tasks as `planned`. It does not start execution.

## Read and cancel a job

- `GET /api/v1/jobs/:id` — returns the job and ordered agent task states.
- `POST /api/v1/jobs/:id/cancel` — cancels a queued job before execution; planned/queued agent tasks become skipped. Running or completed jobs are not cancellable through this route.

## Provider eligibility routing

`POST /api/v1/providers/route` requires D1.

Example:

```json
{
  "platformId": "youtube",
  "operation": "inspect",
  "accessMode": "official_api",
  "format": "metadata"
}
```

The router returns only providers whose capability row is explicitly marked `eligible` with verification evidence, whose provider status is `healthy`, and whose terms have a review timestamp. Failover candidates must match the exact same platform, operation, access mode, and format. No provider is called by this endpoint; it only selects a route. An empty result means no eligible provider exists.

## Hourly operations report

A Worker Cron Trigger is configured for the top of every hour. When D1 is bound, the scheduled handler stores an aggregate snapshot in `hourly_reports` and writes an audit event. It does not send email, WhatsApp, Telegram, or AI-generated commentary. Without D1, it safely no-ops.

## Configuration

1. Create a D1 database in the intended Cloudflare account.
2. Set the real D1 database ID in `worker/wrangler.toml` under the `DB` binding.
3. Apply migrations from the `worker` directory with Wrangler.
4. Configure `ADMIN_API_TOKEN` as a Worker secret and `APP_ORIGIN` as the exact frontend origin.
5. Keep public developer access disabled.

Do not commit tokens or provider credentials. No provider adapter, queue consumer, media worker, extraction path, or D1 binding is active in this milestone.

## Media engine connectivity

`GET /api/v1/engine/health` is internal-only. It checks the server-configured `MEDIA_ENGINE_URL` over HTTPS and reports whether the isolated media engine advertises execution readiness. The endpoint never accepts a caller-supplied upstream URL. Configure `MEDIA_ENGINE_URL` as a Worker variable; keep `MEDIA_ENGINE_TOKEN` as a Worker secret for the future task bridge. This health route does not start a download and does not prove that any platform operation is permitted.

## Capability-gated metadata inspection

`POST /api/v1/media/engine/inspect` is internal-only and requires D1, `MEDIA_ENGINE_URL`, and `MEDIA_ENGINE_TOKEN`.

Example request:

```json
{
  "url": "https://public.example/video",
  "publicMedia": true
}
```

The Worker validates HTTPS URL syntax and catalogued platform, then requires an exact verified provider capability for `inspect / public_page / metadata`, a healthy provider, and reviewed provider terms. Only the `uvids-isolated-engine` adapter is currently dispatched. If no eligible row exists, the request is denied. This endpoint fetches metadata only; it does not download media. Do not mark a capability eligible until platform/provider terms and the exact operation have been reviewed.

## Admin capability registration

`POST /api/v1/admin/provider-capabilities` is internal-only and requires D1. It accepts one exact platform/operation/format at a time, public-page access only, an HTTPS evidence URL, and explicit administrator attestations that platform/provider terms and the exact technical capability have been reviewed. It writes both platform and provider capability records as eligible and places the engine provider in `configured` state. This is a human attestation, not independent legal or technical verification. Do not attest unless the evidence has actually been reviewed.

`GET /api/v1/engine/health` checks the configured engine over HTTPS. If the engine reports ready and a reviewed provider record exists, it records provider health and marks the provider healthy; otherwise it records a degraded state. This endpoint is internal-only.
