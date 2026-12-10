# Uvids PRO — Internal API Contract (v1)

All routes except the health endpoint are internal/admin-only. Send the bearer token in the `Authorization: Bearer <token>` header. Never expose `ADMIN_API_TOKEN` in frontend code.

## Health

`GET /api/v1/health`

Public and non-sensitive. Reports service identity, whether D1 is configured, and explicit flags for media execution and public developer API availability. A healthy Worker response does not mean media providers or agents are operational.

## Internal catalog

- `GET /api/v1/agents` — role catalog; current statuses remain `planned`.
- `GET /api/v1/platforms` — recognized platform domains and adapter connection status.
- `GET /api/v1/ops/summary` — aggregate counts; requires D1.

## Plan a task

`POST /api/v1/orchestrator/plan`

Example request:

```json
{
  "task": "inspect",
  "publicMedia": true,
  "description": "Inspect a public URL that I am allowed to use"
}
```

This returns a plan only. It does not execute agents or contact providers. `publicMedia: true` is a user declaration, not proof of rights or platform eligibility. Processing tasks (`download`, `transcribe`, `creator_pack`) also require `rightsConfirmed: true`; this is an attestation, not automated rights verification. Every task that processes media (download, transcribe, creator pack) also requires `rightsConfirmed: true`; provider terms and capability checks remain mandatory.

## Create a durable job

`POST /api/v1/jobs` requires the D1 `DB` binding.

Example request:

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

## Configuration

1. Create a D1 database in the intended Cloudflare account.
2. Set the real D1 database ID in `worker/wrangler.toml` under the `DB` binding.
3. Apply migrations from the `worker` directory with Wrangler.
4. Configure `ADMIN_API_TOKEN` as a Worker secret and `APP_ORIGIN` as the exact frontend origin.
5. Keep public developer access disabled.

Do not commit tokens or provider credentials. No provider adapter, queue consumer, media worker, or extraction path is active in this milestone.


## Provider routing

`POST /api/v1/providers/route` accepts `platformId`, `operation`, `accessMode`, and optional `format`. It queries provider-specific capability evidence and returns only healthy providers with reviewed terms and verified matching capabilities. Failover candidates must match the exact same platform, operation, access mode, and requested format. The route does not execute or contact a provider.

## Provider routing

`POST /api/v1/providers/route` accepts `platformId`, `operation`, `accessMode`, and optional `format`. It queries provider-specific capability evidence and returns only healthy providers with reviewed terms and verified matching capabilities. Failover candidates must match the exact same platform, operation, access mode, and requested format. The route does not execute or contact a provider.

## Hourly operations report

A Worker Cron Trigger is configured for the top of every hour. When D1 is bound, the scheduled handler stores an aggregate snapshot in `hourly_reports` and writes an audit event. It does not send email, WhatsApp, Telegram, or AI-generated commentary. Without D1, it safely no-ops.

## Provider eligibility routing

`POST /api/v1/providers/route` is internal-only and requires D1.

Example request:

```json
{
  "platformId": "youtube",
  "operation": "inspect",
  "accessMode": "official_api",
  "format": "metadata"
}
```

The router returns only providers whose capability row is explicitly marked `eligible` with verification evidence, whose provider status is `healthy`, and whose terms have a review timestamp. Failover candidates are restricted to the exact same platform, operation, access mode, and format. No provider is called by this endpoint; it only selects a route. An empty result means no eligible provider exists.
